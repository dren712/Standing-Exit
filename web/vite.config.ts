import type { ServerResponse } from "node:http";
import { defineConfig } from "vite";

export default defineConfig({
  server: {
    proxy: {
      "/fork-api": {
        target: "http://127.0.0.1:8787",
        rewrite: (path) => path.replace(/^\/fork-api/, ""),
        // No bridge running: answer "not ok" instead of a 500, so the page shows its offline state quietly.
        configure: (proxy) => {
          proxy.on("error", (_err, _req, res) => {
            const out = res as ServerResponse;
            if (!out.writeHead || out.headersSent) return;
            out.writeHead(200, { "content-type": "application/json" });
            out.end(JSON.stringify({ ok: false, offline: true }));
          });
        },
      },
    },
  },
});
