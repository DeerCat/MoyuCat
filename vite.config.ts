import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

// Single source of truth: the panel shows the version Vite builds with, which
// is the same package.json version the release workflow validates against.
const { version } = JSON.parse(
  readFileSync(fileURLToPath(new URL("package.json", import.meta.url)), "utf8")
) as { version: string };

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  clearScreen: false,
  server: {
    // WebView2 resolves 127.0.0.1 over IPv4, while `localhost` may resolve to
    // IPv6 first on Windows. Bind explicitly so Tauri's readiness probe and
    // the embedded webview always reach the same listener.
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] }
  },
  build: {
    target: ["chrome109", "safari15"],
    assetsInlineLimit: 0,
    rollupOptions: {
      // panel.html is a second top-level page: the settings window loads it as
      // its own WebviewUrl::App entry.
      input: { main: page("index.html"), panel: page("panel.html") }
    }
  }
});
