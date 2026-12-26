import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * The code-analysis client as the desktop shell's main process runs it
 * (`src/core/codeAnalysis/codeAnalysisShell.ts`): one CommonJS file,
 * `desktop/agent/code-analysis-host.cjs`, that `desktop/codeAnalysis.cjs` requires. One client for
 * the whole app, apart from every window (Design/CODE_ANALYSIS_CLIENT.md). Built beside the agent
 * service's file, after it: the folder is not emptied, or the agent's would go.
 *
 * One file, the language catalogues inlined in it: the reasons the client gives are said in the
 * page's language (`codeAnalysisShell.ts`, "language"), and the shell packs this one file alone.
 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    ssr: "src/core/codeAnalysis/codeAnalysisShell.ts",
    outDir: "desktop/agent",
    emptyOutDir: false,
    target: "node22",
    minify: false,
    rollupOptions: {
      output: {
        format: "cjs",
        entryFileNames: "code-analysis-host.cjs",
        inlineDynamicImports: true,
      },
    },
  },
});
