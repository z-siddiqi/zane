/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Orbit's base URL: "" when Orbit serves the app, its URL in dev, null in local mode. */
  readonly ZANE_ORBIT_URL: string | null;
  readonly VAPID_PUBLIC_KEY: string;
}
