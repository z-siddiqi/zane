import { startRegistration } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/types";

import { api, auth, confirmPasskey } from "./auth.svelte";
import { deviceLabel } from "./labels";

interface Passkey {
  id: string;
  name?: string;
  aaguid?: string;
  createdAt: string;
}

interface BrowserSession {
  id: string;
  userAgent: string;
  lastSeenAt: string;
  current: boolean;
}

interface Mac {
  id: string;
  name: string;
  lastSeenAt: string | null;
}

/** Who can get into the account: its passkeys, signed-in browsers and connected Macs. */
class AccessStore {
  passkeys = $state<Passkey[]>([]);
  sessions = $state<BrowserSession[]>([]);
  macs = $state<Mac[]>([]);
  loaded = $state(false);
  busy = $state(false);
  error = $state<string | null>(null);
  /** An existing passkey has confirmed adding another. Creating it takes a second tap, which Safari needs per prompt. */
  canAddPasskey = $state(false);

  async load() {
    try {
      [this.passkeys, this.sessions, this.macs] = await Promise.all([
        api<Passkey[]>("/passkey/list-user-passkeys"),
        api<BrowserSession[]>("/session/list"),
        api<Mac[]>("/mac/list"),
      ]);
      this.loaded = true;
    } catch (err) {
      this.error = err instanceof Error ? err.message : "Couldn't load who has access.";
    }
  }

  clear() {
    this.passkeys = [];
    this.sessions = [];
    this.macs = [];
    this.loaded = false;
    this.error = null;
    this.canAddPasskey = false;
  }

  confirmAddPasskey() {
    return this.#change(async () => {
      await confirmPasskey();
      this.canAddPasskey = true;
    });
  }

  addPasskey() {
    return this.#change(async () => {
      this.canAddPasskey = false;
      const query = new URLSearchParams({ name: auth.user?.name ?? "" });
      const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>(`/passkey/generate-register-options?${query}`);
      const response = await startRegistration({ optionsJSON });
      await api("/passkey/verify-registration", { response, name: deviceLabel(navigator.userAgent) });
    });
  }

  removePasskey(id: string) {
    return this.#change(async () => {
      await confirmPasskey();
      await api("/passkey/remove", { id });
    });
  }

  revoke(kind: "session" | "mac", id: string) {
    return this.#change(() => api(`/${kind}/revoke`, { id }));
  }

  async #change(action: () => Promise<unknown>) {
    if (this.busy) return;
    this.busy = true;
    this.error = null;
    try {
      await action();
      await this.load();
    } catch (err) {
      this.error = err instanceof Error ? err.message : "Something went wrong.";
    } finally {
      this.busy = false;
    }
  }
}

export const access = new AccessStore();
