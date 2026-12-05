import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/types";

const STORE_KEY = "__zane_auth_store__";
const LOCAL_MODE_KEY = "zane_local_mode";
const HAS_ORBIT = import.meta.env.ZANE_HAS_ORBIT;
const LOCAL_USER: AuthUser = { id: "local", name: "local" };

type AuthStatus = "loading" | "signed_out" | "signed_in";

interface AuthUser {
  id: string;
  name: string;
}

/** Orbit's auth API, on the same origin. The session itself is an HttpOnly cookie. */
async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    `/auth${path}`,
    body === undefined
      ? undefined
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
  );
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.message ?? data?.error_description ?? `Request failed (${response.status}).`);
  }
  return data as T;
}

class AuthStore {
  status = $state<AuthStatus>("loading");
  user = $state<AuthUser | null>(null);
  busy = $state(false);
  error = $state<string | null>(null);
  isLocalMode = $state(!HAS_ORBIT || globalThis.localStorage?.getItem(LOCAL_MODE_KEY) === "1");
  /** True when an Orbit server exists, so local mode is a choice. */
  readonly canToggleLocalMode = HAS_ORBIT;

  constructor() {
    void this.initialize();
  }

  async initialize() {
    this.error = null;
    if (this.isLocalMode) return this.#setUser(LOCAL_USER);

    this.status = "loading";
    try {
      const data = await api<{ user: AuthUser } | null>("/get-session");
      this.#setUser(data?.user ?? null);
    } catch {
      this.error = "Orbit unavailable.";
      this.#setUser(null);
    }
  }

  signIn() {
    return this.#attempt(async () => {
      const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>("/passkey/generate-authenticate-options");
      const response = await startAuthentication({ optionsJSON });
      const data = await api<{ user: AuthUser }>("/passkey/verify-authentication", { response });
      this.#setUser(data.user);
    });
  }

  /** Signing up is registering a passkey under a new name. */
  register(name: string) {
    return this.#attempt(async () => {
      const query = new URLSearchParams({ context: name });
      const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>(
        `/passkey/generate-register-options?${query}`
      );
      const response = await startRegistration({ optionsJSON });
      const data = await api<{ user: AuthUser }>("/passkey/verify-registration", { response, createSession: true });
      this.#setUser(data.user);
    });
  }

  /** Approves a device login (Anchor) for the signed-in user. Returns false and sets `error` on failure. */
  approveDevice(userCode: string) {
    return this.#attempt(async () => {
      // Checking the code first claims it for this session; only this session can approve it.
      await api(`/device?${new URLSearchParams({ user_code: userCode })}`);
      await api("/device/approve", { userCode });
    });
  }

  async signOut() {
    await api("/sign-out", {}).catch(() => {});
    this.error = null;
    this.#setUser(null);
  }

  /** Local mode, for trusted networks: talks to Anchor directly, with no sign-in. */
  enableLocalMode() {
    localStorage.setItem(LOCAL_MODE_KEY, "1");
    this.isLocalMode = true;
    this.#setUser(LOCAL_USER);
  }

  disableLocalMode() {
    localStorage.removeItem(LOCAL_MODE_KEY);
    this.isLocalMode = false;
    void this.initialize();
  }

  #setUser(user: AuthUser | null) {
    this.user = user;
    this.status = user ? "signed_in" : "signed_out";
  }

  async #attempt(action: () => Promise<void>): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    this.error = null;
    try {
      await action();
      return true;
    } catch (err) {
      this.error = err instanceof Error ? err.message : "Something went wrong.";
      return false;
    } finally {
      this.busy = false;
    }
  }
}

function getStore(): AuthStore {
  const global = globalThis as Record<string, unknown>;
  global[STORE_KEY] ??= new AuthStore();
  return global[STORE_KEY] as AuthStore;
}

export const auth = getStore();
