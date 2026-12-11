import { requestAppServer } from "../app-server";
import type { JsonObject } from "../types";
import { getParamString } from "../utils";

/** OpenAI's curated plugins: tools that sign in through the user's ChatGPT account. */
const MARKETPLACE = "openai-curated-remote";
const SUGGESTED = ["gmail"];
const SEARCH_LIMIT = 20;

interface PluginInterface {
  displayName?: string;
  shortDescription?: string;
  logoUrl?: string | null;
}

interface PluginSummary {
  name: string;
  remotePluginId?: string;
  installed: boolean;
  installPolicy: string;
  interface?: PluginInterface;
}

interface PluginDetail {
  summary: PluginSummary;
  apps: { id: string; installUrl: string | null }[];
}

/** A ChatGPT plugin or a Mac MCP server, as the Tools screen shows it. */
interface Tool {
  name: string;
  displayName: string;
  description: string;
  logoUrl: string | null;
  installed: boolean;
  /** Installed and every app it brings is signed in. */
  ready: boolean;
  /** ChatGPT's connect page for the first app that still needs signing in. */
  signInUrl: string | null;
  /** The Codex apps this plugin brings; agents are scoped by these. */
  appIds: string[];
  /** Set for an MCP server in the Mac's Codex config; agents are scoped by it. */
  mcpServer: string | null;
  /** The command that signs a Mac MCP server in, while it needs one. */
  signInCommand: string | null;
}

interface McpServerStatus {
  name: string;
  pluginId: string | null;
  serverInfo: { title?: string | null } | null;
  tools: Record<string, unknown>;
  toolsError: string | null;
  authStatus: "unknown" | "unsupported" | "notLoggedIn" | "bearerToken" | "oAuth";
}

/** Codex's own server for ChatGPT apps; those are listed as plugins instead. */
const APPS_SERVER = "codex_apps";

function toTool(summary: PluginSummary, apps: PluginDetail["apps"] = [], callable = new Set<string>()): Tool {
  const waiting = apps.find((app) => !callable.has(app.id));
  return {
    name: summary.name,
    displayName: summary.interface?.displayName ?? summary.name,
    description: summary.interface?.shortDescription ?? "",
    logoUrl: summary.interface?.logoUrl ?? null,
    installed: summary.installed,
    ready: summary.installed && !waiting,
    signInUrl: summary.installed ? (waiting?.installUrl ?? null) : null,
    appIds: apps.map((app) => app.id),
    mcpServer: null,
    signInCommand: null,
  };
}

function macTool(server: McpServerStatus): Tool {
  const count = Object.keys(server.tools ?? {}).length;
  const signIn = server.authStatus === "notLoggedIn" ? `codex mcp login ${server.name}` : null;
  const title = server.serverInfo?.title?.replace(/\s*MCP server$/i, "")
    || server.name.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    name: `mac:${server.name}`,
    displayName: title,
    description: signIn ? `Sign in: ${signIn}` : server.toolsError ? "Couldn't start" : `${count} tool${count === 1 ? "" : "s"}`,
    logoUrl: null,
    installed: true,
    ready: !signIn && !server.toolsError && count > 0,
    signInUrl: null,
    appIds: [],
    mcpServer: server.name,
    signInCommand: signIn,
  };
}

/** MCP servers from the Mac's Codex config (not ones a plugin brings). */
async function macServers(): Promise<McpServerStatus[]> {
  const servers: McpServerStatus[] = [];
  let cursor: string | null = null;
  do {
    const page: { data: McpServerStatus[]; nextCursor: string | null } =
      await requestAppServer("mcpServerStatus/list", cursor ? { cursor } : {});
    servers.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return servers.filter((server) => server.name !== APPS_SERVER && !server.pluginId);
}

// The full catalogue is ~16k plugins and ~50 MB, so it stays here and only search results leave the Mac.
let catalogue: Promise<PluginSummary[]> | null = null;

/**
 * Asks a separate, short-lived Codex for the plugin list: the ~50 MB reply stalls
 * the shared app-server for seconds, which would hold up every running task.
 */
async function fetchPluginList(): Promise<{ marketplaces: { name: string; plugins: PluginSummary[] }[] }> {
  const proc = Bun.spawn({ cmd: ["codex", "app-server"], stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const response = async (id: number) => {
    for (;;) {
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        const message = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
        if (message.id !== id) continue;
        if (message.error) throw new Error(message.error.message ?? "Codex request failed");
        return message.result;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error("Codex exited");
      buffer += decoder.decode(value, { stream: true });
    }
  };
  const send = (message: object) => proc.stdin.write(`${JSON.stringify(message)}\n`);
  try {
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "zane-anchor-catalogue", version: "dev" }, capabilities: { experimentalApi: true } } });
    await response(1);
    send({ method: "initialized" });
    send({ id: 2, method: "plugin/list", params: {} });
    return (await response(2)) as { marketplaces: { name: string; plugins: PluginSummary[] }[] };
  } finally {
    proc.kill();
  }
}

function loadCatalogue(): Promise<PluginSummary[]> {
  catalogue ??= fetchPluginList()
    .then(({ marketplaces }) =>
      marketplaces
        .filter((m) => m.name === MARKETPLACE)
        .flatMap((m) => m.plugins)
        .map(({ name, installed, installPolicy, interface: info }) => ({
          name,
          installed,
          installPolicy,
          interface: { displayName: info?.displayName, shortDescription: info?.shortDescription, logoUrl: info?.logoUrl },
        })))
    .catch((err) => {
      catalogue = null;
      throw err;
    });
  return catalogue;
}

const readPlugin = (name: string) =>
  requestAppServer<{ plugin: PluginDetail }>("plugin/read", { pluginName: name, remoteMarketplaceName: MARKETPLACE })
    .then(({ plugin }) => plugin);

function fail(id: number | string, err: unknown, fallback: string): JsonObject {
  return { id, error: { code: -1, message: err instanceof Error ? err.message : fallback } };
}

/** ChatGPT tools the user added (signed in or not), suggestions not yet added, the Mac's MCP servers, and every installed app id. */
export async function listTools(): Promise<{ tools: Tool[]; appIds: string[] }> {
  const [{ marketplaces }, { apps }, servers] = await Promise.all([
    requestAppServer<{ marketplaces: { plugins: PluginSummary[] }[] }>("plugin/installed"),
    requestAppServer<{ apps: { id: string; callable: boolean }[] }>("app/installed"),
    macServers().catch(() => []),
  ]);
  // Plugins Codex installs for everyone (templates, pages…) aren't the user's tools.
  const added = marketplaces.flatMap((m) => m.plugins)
    .filter((p) => p.installed && p.installPolicy !== "INSTALLED_BY_DEFAULT")
    .map((p) => p.name);
  const names = [...new Set([...added, ...SUGGESTED])];
  const callable = new Set(apps.filter((app) => app.callable).map((app) => app.id));
  const details = await Promise.all(names.map((name) => readPlugin(name).catch(() => null)));
  const tools = details
    .filter((detail): detail is PluginDetail => detail !== null)
    // plugin/read can report a just-installed plugin as not installed; plugin/installed is right.
    .map((detail) => toTool({ ...detail.summary, installed: added.includes(detail.summary.name) }, detail.apps, callable));
  // Apps only show as installed once signed in, so add each tool's own too.
  const appIds = [...new Set([...apps.map((app) => app.id), ...tools.flatMap((tool) => tool.appIds)])];
  return { tools: [...tools, ...servers.map(macTool)], appIds };
}

export async function handleToolsList(id: number | string): Promise<JsonObject> {
  // Warm the catalogue now, so the first search doesn't wait for it.
  void loadCatalogue().catch(() => {});
  try {
    return { id, result: (await listTools()) as unknown as JsonObject };
  } catch (err) {
    return fail(id, err, "Couldn't list tools");
  }
}

export async function handleToolsSearch(id: number | string, params: JsonObject | null): Promise<JsonObject> {
  try {
    const query = getParamString(params, "query").toLowerCase();
    const matches = (await loadCatalogue())
      .filter((p) => !p.installed && (p.interface?.displayName ?? p.name).toLowerCase().includes(query))
      .sort((a, b) =>
        Number(!(a.interface?.displayName ?? "").toLowerCase().startsWith(query))
        - Number(!(b.interface?.displayName ?? "").toLowerCase().startsWith(query)))
      .slice(0, SEARCH_LIMIT)
      .map((p) => toTool(p));
    return { id, result: { tools: matches } as unknown as JsonObject };
  } catch (err) {
    return fail(id, err, "Couldn't search tools");
  }
}

/** Installs a plugin and returns where to sign in, if anywhere. */
export async function handleToolsInstall(id: number | string, params: JsonObject | null): Promise<JsonObject> {
  try {
    const name = getParamString(params, "name");
    // ChatGPT installs remote plugins by their remote id; the short name 404s.
    const { summary } = await readPlugin(name);
    const result = await requestAppServer<{ appsNeedingAuth: { installUrl: string | null }[] }>("plugin/install", {
      pluginName: summary.remotePluginId ?? name,
      remoteMarketplaceName: MARKETPLACE,
      installAttemptId: crypto.randomUUID(),
    });
    // Search hides installed plugins, so mark it in the cached catalogue too.
    void catalogue?.then((plugins) => {
      const plugin = plugins.find((p) => p.name === name);
      if (plugin) plugin.installed = true;
    });
    return { id, result: { signInUrl: result.appsNeedingAuth.find((app) => app.installUrl)?.installUrl ?? null } };
  } catch (err) {
    return fail(id, err, "Couldn't add the tool");
  }
}
