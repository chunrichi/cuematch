import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(rootDir, "public");

const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data: https: http://127.0.0.1:* http://localhost:*",
  "worker-src 'self' blob:",
  "form-action 'none'",
].join("; ");

export default defineConfig({
  plugins: [
    react(),
    {
      name: "cuematch-ort-assets",
      configureServer(server) {
        // Vite's import analysis appends ?import to dynamic wasm glue imports.
        // Serve the self-hosted ONNX Runtime files raw so model inference never
        // reaches for a CDN in development either.
        server.middlewares.use((req, res, next) => {
          const raw = req.url || "";
          if (!raw.startsWith("/ort/")) return next();
          const pathname = decodeURIComponent(raw.split("?")[0]);
          const file = path.join(publicDir, pathname);
          if (!file.startsWith(path.join(publicDir, "ort"))) {
            res.statusCode = 403;
            res.end("forbidden");
            return;
          }
          fs.readFile(file, (error, data) => {
            if (error) return next();
            const ext = path.extname(file);
            res.setHeader("Content-Type", ext === ".wasm" ? "application/wasm" : ext === ".mjs" ? "text/javascript" : "application/octet-stream");
            res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
            res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
            res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            res.end(data);
          });
        });
      },
    },
    {
      name: "cuematch-production-csp",
      transformIndexHtml(html, ctx) {
        if (ctx.server) return html;
        return html.replace("<head>", '<head>\n    <meta http-equiv="Content-Security-Policy" content="' + CSP.replace(/"/g, "&quot;") + '" />');
      },
    },
  ],
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  preview: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  optimizeDeps: {
    exclude: ["onnxruntime-web", "@huggingface/transformers"],
  },
  worker: { format: "es" },
});
