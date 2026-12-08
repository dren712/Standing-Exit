import type { IncomingMessage, ServerResponse } from "node:http";
import { defineConfig } from "vite";
import { listMarkets } from "./api/world-markets";

/** Serves web/api/world-markets.ts in `vite` and `vite preview`, as Vercel does in production. */
const worldMarkets = (req: IncomingMessage, res: ServerResponse): void => {
  void req;
  void listMarkets()
    .catch(() => [])
    .then((markets) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ markets }));
    });
};

export default defineConfig({
  plugins: [
    {
      name: "world-markets-api",
      configureServer(server) {
        server.middlewares.use("/api/world-markets", worldMarkets);
      },
      configurePreviewServer(server) {
        server.middlewares.use("/api/world-markets", worldMarkets);
      },
    },
  ],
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
