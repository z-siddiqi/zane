import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// The app always talks to its own origin: Orbit serves it in production, and in dev, setting
// AUTH_URL (e.g. a local `wrangler dev`) proxies /auth and /ws there so the session cookie works.
// Without AUTH_URL the dev server runs local mode, talking to Anchor directly.
export default defineConfig(({ command }) => {
  const orbitUrl = process.env.AUTH_URL?.replace(/\/$/, "");
  const proxy = { target: orbitUrl, changeOrigin: true };
  return {
    plugins: [svelte()],
    define: {
      "import.meta.env.ZANE_HAS_ORBIT": JSON.stringify(command === "build" || Boolean(orbitUrl)),
      "import.meta.env.VAPID_PUBLIC_KEY": JSON.stringify(process.env.VAPID_PUBLIC_KEY ?? ""),
    },
    server: orbitUrl ? { proxy: { "/auth": proxy, "/ws": { ...proxy, ws: true } } } : undefined,
  };
});
