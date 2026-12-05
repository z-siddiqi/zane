import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// Production builds are served by Orbit, so the app uses its own origin (""). In dev, AUTH_URL
// points the app at an Orbit; leaving it unset runs local mode (null).
export default defineConfig(({ command }) => {
  const orbitUrl = command === "build" ? "" : (process.env.AUTH_URL?.replace(/\/$/, "") ?? null);
  return {
    plugins: [svelte()],
    define: {
      "import.meta.env.ZANE_ORBIT_URL": JSON.stringify(orbitUrl),
      "import.meta.env.VAPID_PUBLIC_KEY": JSON.stringify(process.env.VAPID_PUBLIC_KEY ?? ""),
    },
  };
});
