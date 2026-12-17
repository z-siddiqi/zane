import { DurableObject } from "cloudflare:workers";

import { EVENTS } from "../../../../shared/api";
import { checkCredential } from "../credentials";
import { sendPush, type PushPayload, type VapidKeys } from "../push";
import type { Env, Role } from "../types";
import { asRecord, parseJsonMessage } from "../../../../shared/json";
import { parseRoutedRpcId, routeClientRpcId, type RpcId } from "./rpc-route";

const RECHECK_INTERVAL = 24 * 60 * 60 * 1000;

interface AnchorMeta {
  /** The Mac's credential id, as Settings lists it. */
  id: string;
  hostname: string;
  platform: string;
  connectedAt: string;
}

interface SocketAttachment {
  role: Role;
  userId: string;
  /** The browser session or Mac this socket belongs to. */
  credentialId: string;
  connectionId: string;
  threads: string[];
  anchor?: AnchorMeta;
}

export class OrbitRelay extends DurableObject<Env> {
  #clients = new Map<WebSocket, Set<string>>();
  #anchors = new Map<WebSocket, Set<string>>();
  #clientConnections = new Map<string, WebSocket>();
  #anchorMeta = new Map<WebSocket, AnchorMeta>();
  #threadClients = new Map<string, Set<WebSocket>>();
  #threadAnchors = new Map<string, Set<WebSocket>>();
  #userId: string | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered at the edge, so heartbeats don't wake a hibernated relay.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
    this.#rebuildFromAttachments();
  }

  /** Only reached through the gateway, which has checked the upgrade and set these headers. */
  async fetch(request: Request): Promise<Response> {
    const role = request.headers.get("x-orbit-role") as Role;
    const userId = request.headers.get("x-orbit-user-id")!;
    const credentialId = request.headers.get("x-orbit-credential-id")!;

    // A page or Mac that reconnects replaces its old socket. Tabs share a session, so pages have their own ids.
    const clientId = role === "client" ? new URL(request.url).searchParams.get("clientId") : null;
    const tags = clientId ? [credentialId, `client:${clientId}`] : [credentialId];
    if (role === "anchor" || clientId) {
      for (const old of this.ctx.getWebSockets(tags.at(-1))) this.#drop(old, 1012, "superseded");
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    const attachment: SocketAttachment = {
      role,
      userId,
      credentialId,
      connectionId: crypto.randomUUID(),
      threads: [],
    };
    server.serializeAttachment(attachment);
    this.ctx.acceptWebSocket(server, tags);
    this.#register(server, attachment);

    // Checked again now the socket is registered: a revocation either finds it here or shows up in the check.
    if (!(await this.#recheck(server, attachment))) return new Response("Unauthorised", { status: 401 });
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Closes a revoked session's or Mac's sockets. Called once its row is gone, so it can't reconnect. */
  dropCredential(credentialId: string): void {
    for (const socket of this.ctx.getWebSockets(credentialId)) this.#drop(socket, 1008, "Signed out");
  }

  /** Runs when the next credential expires, and at least daily while anything is connected. */
  async alarm(): Promise<void> {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = this.#attachment(socket);
      if (attachment) await this.#recheck(socket, attachment);
    }
  }

  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const attachment = this.#attachment(socket);
    // Dropped, but this message was already on its way.
    if (!attachment) return;
    this.#userId = attachment.userId;

    const message = parseJsonMessage(typeof data === "string" ? data : new TextDecoder().decode(data));
    if (!message) return;
    if (await this.#handleControl(socket, attachment, message)) return;

    if (attachment.role === "client") this.#routeClient(attachment, message);
    else this.#routeAnchor(socket, data, message);
  }

  webSocketClose(socket: WebSocket, code: number, reason: string, wasClean: boolean): void {
    const attachment = this.#attachment(socket);
    if (attachment) this.#remove(socket, attachment.role);
    console.log(JSON.stringify({ message: "orbit socket closed", role: attachment?.role, code, reason, wasClean }));
  }

  webSocketError(socket: WebSocket, error: unknown): void {
    const attachment = this.#attachment(socket);
    if (attachment) this.#remove(socket, attachment.role);
    console.error(JSON.stringify({ message: "orbit socket error", role: attachment?.role, error: String(error) }));
  }

  async #handleControl(
    socket: WebSocket,
    attachment: SocketAttachment,
    message: Record<string, unknown>,
  ): Promise<boolean> {
    if (message.type === "orbit.subscribe" && typeof message.threadId === "string") {
      this.#subscribe(socket, attachment.role, message.threadId);
      return true;
    }
    if (message.type === "orbit.unsubscribe" && typeof message.threadId === "string") {
      this.#unsubscribe(socket, attachment.role, message.threadId);
      return true;
    }
    if (message.type === "orbit.list-anchors" && attachment.role === "client") {
      this.#send(socket, JSON.stringify({ type: "orbit.anchors", anchors: [...this.#anchorMeta.values()] }));
      return true;
    }
    if (message.type === "orbit.push-subscribe" && attachment.role === "client") {
      await this.#savePushSubscription(attachment.credentialId, message);
      return true;
    }
    if (message.type === "orbit.push-unsubscribe" && attachment.role === "client") {
      await this.#removePushSubscription(attachment.credentialId, message);
      return true;
    }
    if (attachment.role !== "anchor" || message.type !== "anchor.hello") return false;

    const meta: AnchorMeta = {
      id: attachment.credentialId,
      hostname: typeof message.hostname === "string" ? message.hostname : "unknown",
      platform: typeof message.platform === "string" ? message.platform : "unknown",
      connectedAt: typeof message.ts === "string" ? message.ts : new Date().toISOString(),
    };
    this.#anchorMeta.set(socket, meta);
    this.#writeAttachment(socket, { anchor: meta });
    this.#broadcastClients(JSON.stringify({ type: "orbit.anchor-connected", anchor: meta }));
    return true;
  }

  #routeClient(attachment: SocketAttachment, message: Record<string, unknown>): void {
    const anchor = this.#selectAnchor(extractTaskId(message));
    if (!anchor) {
      if (isRpcId(message.id)) {
        const client = this.#clientConnections.get(attachment.connectionId);
        if (client) this.#send(client, JSON.stringify({
          id: message.id,
          error: { code: -32001, message: "No Anchor is connected" },
        }));
      }
      return;
    }
    const outgoing = isRpcId(message.id)
      ? { ...message, id: routeClientRpcId(attachment.connectionId, message.id) }
      : message;
    this.#send(anchor, JSON.stringify(outgoing));
  }

  #routeAnchor(socket: WebSocket, data: string | ArrayBuffer, message: Record<string, unknown>): void {
    if (!this.#anchorMeta.has(socket)) return;
    const routed = parseRoutedRpcId(message.id);
    if (!message.method && routed) {
      const client = this.#clientConnections.get(routed.ownerId);
      if (client) this.#send(client, JSON.stringify({ ...message, id: routed.originalId }));
      return;
    }
    const method = typeof message.method === "string" ? message.method : null;
    if (method === EVENTS.taskWaiting) this.ctx.waitUntil(this.#pushTask("waiting", asRecord(message.params) ?? {}));
    if (method === EVENTS.notify) this.ctx.waitUntil(this.#pushTask("notify", asRecord(message.params) ?? {}));
    // A task's updates go to the phones that have it open; everything else is for every phone.
    const taskId = method === EVENTS.taskUpdated ? extractTaskId(message) : null;
    if (taskId) this.#sendMany(this.#threadClients.get(taskId), data);
    else this.#broadcastClients(data);
  }

  #register(socket: WebSocket, attachment: SocketAttachment): void {
    this.#userId ??= attachment.userId;
    const sockets = attachment.role === "client" ? this.#clients : this.#anchors;
    sockets.set(socket, new Set(attachment.threads));
    if (attachment.role === "client") {
      this.#clientConnections.set(attachment.connectionId, socket);
    } else if (attachment.anchor) {
      this.#anchorMeta.set(socket, attachment.anchor);
    }
    for (const threadId of attachment.threads) {
      this.#threadIndex(attachment.role, threadId).add(socket);
    }
  }

  #rebuildFromAttachments(): void {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = this.#attachment(socket);
      if (attachment) this.#register(socket, attachment);
    }
  }

  #attachment(socket: WebSocket): SocketAttachment | null {
    return socket.deserializeAttachment() as SocketAttachment | null;
  }

  #writeAttachment(socket: WebSocket, update: Partial<SocketAttachment>): void {
    const current = this.#attachment(socket);
    if (!current) return;
    socket.serializeAttachment({ ...current, ...update });
  }

  #subscribe(socket: WebSocket, role: Role, threadId: string): void {
    const threads = (role === "client" ? this.#clients : this.#anchors).get(socket);
    if (!threads) return;
    threads.add(threadId);
    this.#threadIndex(role, threadId).add(socket);
    this.#writeAttachment(socket, { threads: [...threads] });
  }

  #unsubscribe(socket: WebSocket, role: Role, threadId: string): void {
    const threads = (role === "client" ? this.#clients : this.#anchors).get(socket);
    threads?.delete(threadId);
    const indexed = (role === "client" ? this.#threadClients : this.#threadAnchors).get(threadId);
    indexed?.delete(socket);
    if (indexed?.size === 0) (role === "client" ? this.#threadClients : this.#threadAnchors).delete(threadId);
    if (threads) this.#writeAttachment(socket, { threads: [...threads] });
  }

  #threadIndex(role: Role, threadId: string): Set<WebSocket> {
    const index = role === "client" ? this.#threadClients : this.#threadAnchors;
    let sockets = index.get(threadId);
    if (!sockets) {
      sockets = new Set();
      index.set(threadId, sockets);
    }
    return sockets;
  }

  /** Closes a socket unless its credential still counts, and sets the alarm for the next check. */
  async #recheck(socket: WebSocket, { role, credentialId }: SocketAttachment): Promise<boolean> {
    const expiresAt = await checkCredential(this.env.DB, role, credentialId).catch((error) => {
      console.error(JSON.stringify({ message: "credential check failed", error: String(error) }));
      return null;
    });
    if (!expiresAt) {
      this.#drop(socket, 1008, "Signed out");
      return false;
    }
    const next = Math.min(expiresAt, Date.now() + RECHECK_INTERVAL);
    const alarm = await this.ctx.storage.getAlarm();
    if (!alarm || alarm > next) await this.ctx.storage.setAlarm(next);
    return true;
  }

  /** Closes a socket and stops relaying for it at once, without waiting for the other end to close. */
  #drop(socket: WebSocket, code: number, reason: string): void {
    const attachment = this.#attachment(socket);
    if (!attachment) return;
    this.#remove(socket, attachment.role);
    socket.serializeAttachment(null);
    socket.close(code, reason);
  }

  #remove(socket: WebSocket, role: Role): void {
    const sockets = role === "client" ? this.#clients : this.#anchors;
    for (const threadId of sockets.get(socket) ?? []) {
      const index = role === "client" ? this.#threadClients : this.#threadAnchors;
      index.get(threadId)?.delete(socket);
      if (index.get(threadId)?.size === 0) index.delete(threadId);
    }
    sockets.delete(socket);
    const attachment = this.#attachment(socket);
    if (role === "client") {
      if (attachment && this.#clientConnections.get(attachment.connectionId) === socket) {
        this.#clientConnections.delete(attachment.connectionId);
      }
      return;
    }
    const meta = this.#anchorMeta.get(socket);
    this.#anchorMeta.delete(socket);
    if (meta) {
      this.#broadcastClients(JSON.stringify({ type: "orbit.anchor-disconnected", anchorId: meta.id }));
    }
  }

  #selectAnchor(threadId: string | null): WebSocket | null {
    if (threadId) {
      const owner = [...(this.#threadAnchors.get(threadId) ?? [])].at(-1);
      if (owner) return owner;
    }
    return [...this.#anchorMeta.keys()].at(-1) ?? null;
  }

  #send(socket: WebSocket, data: string | ArrayBuffer | ArrayBufferView): void {
    try {
      socket.send(data);
    } catch (error) {
      console.error(JSON.stringify({ message: "orbit relay failed", error: String(error) }));
    }
  }

  #sendMany(sockets: Iterable<WebSocket> | undefined, data: string | ArrayBuffer | ArrayBufferView): void {
    for (const socket of sockets ?? []) this.#send(socket, data);
  }

  #broadcastClients(data: string | ArrayBuffer | ArrayBufferView): void {
    this.#sendMany(this.#clients.keys(), data);
  }

  /** Tells the user's devices about a task: it's waiting on them, or its agent has news. */
  #pushTask(type: "waiting" | "notify", params: Record<string, unknown>): Promise<void> {
    const taskId = typeof params.taskId === "string" ? params.taskId : "";
    return this.#push({
      type,
      title: typeof params.title === "string" && params.title ? params.title : type === "waiting" ? "Waiting on you" : "Zane",
      body: typeof params.text === "string" && params.text ? params.text : type === "waiting" ? "A task needs your answer" : "",
      threadId: taskId,
      actionUrl: taskId ? `/thread/${taskId}` : "/app",
    });
  }

  async #push(payload: PushPayload): Promise<void> {
    const publicKey = this.env.VAPID_PUBLIC_KEY?.trim();
    const privateKey = this.env.VAPID_PRIVATE_KEY?.trim();
    const subject = this.env.VAPID_SUBJECT?.trim();
    if (!this.#userId || !publicKey || !privateKey || !subject) return;
    const vapid: VapidKeys = { publicKey, privateKey, subject };
    const { results } = await this.env.DB.prepare(
      'SELECT endpoint, p256dh, auth FROM push_subscription JOIN "session" ON "session".id = sessionId WHERE userId = ? AND expiresAt > ?',
    ).bind(this.#userId, new Date().toISOString()).all<{ endpoint: string; p256dh: string; auth: string }>();
    for (const subscription of results) {
      try {
        if (await sendPush(subscription, payload, vapid)) {
          await this.env.DB.prepare("DELETE FROM push_subscription WHERE endpoint = ?")
            .bind(subscription.endpoint).run();
        }
      } catch (error) {
        console.error(JSON.stringify({ message: "push failed", error: String(error) }));
      }
    }
  }

  /** Ties the subscription to the session, so revoking one deletes the other. */
  async #savePushSubscription(sessionId: string, message: Record<string, unknown>): Promise<void> {
    if (typeof message.endpoint !== "string" || typeof message.p256dh !== "string" || typeof message.auth !== "string") return;
    await this.env.DB.prepare(
      `INSERT INTO push_subscription (endpoint, sessionId, p256dh, auth) VALUES (?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         sessionId = excluded.sessionId, p256dh = excluded.p256dh, auth = excluded.auth
       WHERE (SELECT userId FROM session WHERE id = push_subscription.sessionId)
           = (SELECT userId FROM session WHERE id = excluded.sessionId)`,
    ).bind(message.endpoint, sessionId, message.p256dh, message.auth).run();
  }

  async #removePushSubscription(sessionId: string, message: Record<string, unknown>): Promise<void> {
    if (typeof message.endpoint !== "string") return;
    await this.env.DB.prepare("DELETE FROM push_subscription WHERE endpoint = ? AND sessionId = ?")
      .bind(message.endpoint, sessionId).run();
  }
}

/** The task a Zane message is about. */
function extractTaskId(message: Record<string, unknown>): string | null {
  const taskId = asRecord(message.params)?.taskId;
  return typeof taskId === "string" && taskId ? taskId : null;
}

function isRpcId(value: unknown): value is RpcId {
  return typeof value === "string" || typeof value === "number";
}
