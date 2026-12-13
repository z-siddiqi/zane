import { navigate } from "../router";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

class PwaStore {
  #deferredPrompt = $state<BeforeInstallPromptEvent | null>(null);
  isStandalone = $state(false);

  constructor() {
    if (typeof window === "undefined") return;

    const events = new AbortController();
    const { signal } = events;
    import.meta.hot?.dispose(() => events.abort());
    this.isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      ("standalone" in navigator &&
        (navigator as Record<string, unknown>).standalone === true);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js");

      navigator.serviceWorker.addEventListener("message", (event) => {
        if (event.data?.type === "navigate" && event.data?.url) {
          navigate(event.data.url);
        }
      }, { signal });
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      this.#deferredPrompt = e as BeforeInstallPromptEvent;
    }, { signal });

    window.addEventListener("appinstalled", () => {
      this.#deferredPrompt = null;
      this.isStandalone = true;
    }, { signal });
  }

  get canInstall(): boolean {
    return this.#deferredPrompt !== null;
  }

  async install() {
    if (!this.#deferredPrompt) return;
    await this.#deferredPrompt.prompt();
    await this.#deferredPrompt.userChoice;
    this.#deferredPrompt = null;
  }
}

export const pwa = new PwaStore();
