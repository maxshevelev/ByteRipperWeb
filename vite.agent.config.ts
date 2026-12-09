import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * The agent service as the desktop shell's main process runs it (`src/core/agent/agentHost.ts`):
 * one CommonJS file, `desktop/agent/agent-host.cjs`, that `desktop/agent.cjs` requires. The
 * service is the app's and not a page's (the owner's decision, 2026-12-09), and its code is the same
 * TypeScript a page that is the whole app runs.
 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    ssr: "src/core/agent/agentHost.ts",
    outDir: "desktop/agent",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: { output: { format: "cjs", entryFileNames: "agent-host.cjs" } },
  },
});
