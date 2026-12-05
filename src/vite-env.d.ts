/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** False only when the dev server runs without Orbit (local mode). */
  readonly ZANE_HAS_ORBIT: boolean;
  readonly VAPID_PUBLIC_KEY: string;
}
