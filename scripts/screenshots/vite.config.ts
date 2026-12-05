// Dev server for README screenshots: local mode (no auth), pointed at the demo anchor.
// Usage: bunx --bun vite --config scripts/screenshots/vite.config.ts --port 5198
import { defineConfig, mergeConfig } from "vite";
import base from "../../vite.config";

// Local mode: without AUTH_URL the base config adds no Orbit proxy and needs no sign-in.
delete process.env.AUTH_URL;

const DEMO_ANCHOR_URL = `ws://localhost:${process.env.DEMO_PORT ?? 8799}/ws`;

export default defineConfig((env) =>
  mergeConfig(base(env), {
    plugins: [
      {
        name: "demo-anchor-url",
        transformIndexHtml: () => [
          {
            tag: "script",
            injectTo: "head-prepend",
            children: `localStorage.setItem("zane_config", ${JSON.stringify(JSON.stringify({ url: DEMO_ANCHOR_URL }))});`,
          },
        ],
      },
    ],
  })
);
