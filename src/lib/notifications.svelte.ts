import { base64urlToBytes, bytesToBase64url } from "../../shared/base64url";
import { auth } from "./auth.svelte";
import { socket } from "./socket.svelte";

const STORAGE_KEY = "zane_notifications_prefs";
const VAPID_PUBLIC_KEY = (import.meta.env.VAPID_PUBLIC_KEY as string) || "";

class NotificationsStore {
  pushSubscribed = $state(false);
  #pushSubscription: PushSubscription | null = null;

  constructor() {
    const unsubscribe = socket.onConnect(() => this.#sendSubscription());
    import.meta.hot?.dispose(unsubscribe);
    this.#loadPrefs();

    if (this.pushSubscribed) {
      this.#checkExistingPushSubscription();
    }
  }

  get pushAvailable(): boolean {
    return !!(!auth.isLocalMode && VAPID_PUBLIC_KEY && "serviceWorker" in navigator && "PushManager" in window);
  }

  async subscribePush() {
    if (!this.pushAvailable) return;
    const owner = auth.user?.id;

    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64urlToBytes(VAPID_PUBLIC_KEY).buffer,
      });

      if (!owner || owner !== auth.user?.id) {
        await sub.unsubscribe();
        return;
      }
      this.#pushSubscription = sub;
      this.pushSubscribed = true;
      this.#savePrefs();
      this.#sendSubscription();
    } catch (err) {
      console.warn("Push subscription failed:", err);
    }
  }

  async unsubscribePush(): Promise<void> {
    const sub = this.#pushSubscription;
    this.#pushSubscription = null;
    this.pushSubscribed = false;
    this.#savePrefs();
    if (!sub) return;
    socket.send({ type: "orbit.push-unsubscribe", endpoint: sub.endpoint });
    await sub.unsubscribe().catch((err) => console.warn("Push unsubscribe failed", err));
  }

  sendTestPush() {
    if (socket.isHealthy) {
      socket.send({ type: "orbit.push-test" });
    }
  }

  async #checkExistingPushSubscription(): Promise<void> {
    if (!("serviceWorker" in navigator)) return;

    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!this.pushSubscribed) return;
      if (sub) {
        this.#pushSubscription = sub;
        this.#sendSubscription();
      } else {
        this.pushSubscribed = false;
        this.#savePrefs();
      }
    } catch {
      this.pushSubscribed = false;
    }
  }

  #sendSubscription() {
    const sub = this.#pushSubscription;
    if (auth.isLocalMode || !this.pushSubscribed || !sub) return;

    const key = sub.getKey("p256dh");
    const secret = sub.getKey("auth");
    if (!key || !secret) return;

    socket.send({
      type: "orbit.push-subscribe",
      endpoint: sub.endpoint,
      p256dh: bytesToBase64url(new Uint8Array(key)),
      auth: bytesToBase64url(new Uint8Array(secret)),
    });
  }

  #loadPrefs() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) this.pushSubscribed = JSON.parse(saved)?.pushEnabled === true;
    } catch {
      // ignore
    }
  }

  #savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ pushEnabled: this.pushSubscribed }));
    } catch {
      // ignore
    }
  }
}

export const notifications = new NotificationsStore();
