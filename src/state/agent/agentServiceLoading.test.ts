import { describe, expect, it, vi } from "vitest";

/**
 * What the agent service is built from loads no view, and does not load the service (G150): the
 * code tools reach the Code panel's pane through its wiring, which draws nothing, so loading the
 * service loads no React component of the Code panel; and no module the service is built from
 * loads it again, so any of them can be the first a page or a test loads. Read off the sources' static imports — type-only ones left out, as
 * the compiler leaves them out — rather than by loading the service, which takes long.
 *
 * @web-only the module graph of this edition
 */

/** Every source of the app, by its path from the root: `/src/…`. */
const SOURCES = import.meta.glob<string>(["/src/**/*.ts", "/src/**/*.tsx", "!/src/**/*.test.*"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** `path` with its `.` and `..` steps taken. */
function normalized(path: string): string {
  const steps: string[] = [];
  for (const step of path.split("/")) {
    if (step === "..") steps.pop();
    else if (step !== ".") steps.push(step);
  }
  return steps.join("/");
}

/** The source `specifier` names from `from`, or undefined for a package's. */
function resolve(specifier: string, from: string): string | undefined {
  const base = specifier.startsWith("@/")
    ? `/src/${specifier.slice(2)}`
    : specifier.startsWith(".")
      ? normalized(`${from.slice(0, from.lastIndexOf("/"))}/${specifier}`)
      : undefined;
  if (base === undefined) return undefined;
  return ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]
    .map((ending) => base + ending)
    .find((path) => /\.tsx?$/u.test(path) && SOURCES[path] !== undefined);
}

/** The sources `path` loads when it loads: its imports and re-exports that are not type-only. */
function loads(path: string): string[] {
  const text = SOURCES[path] ?? "";
  const found: string[] = [];
  for (const match of text.matchAll(
    /^\s*(?:import|export)\s+(type\s+)?([^;]*?)\s+from\s+"([^"]+)"/gmsu
  )) {
    if (match[1] !== undefined) continue;
    const names = (match[2] ?? "").trim();
    if (names.startsWith("{")) {
      const each = names
        .slice(1, -1)
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);
      if (each.length > 0 && each.every((name) => name.startsWith("type "))) continue;
    }
    const target = resolve(match[3] ?? "", path);
    if (target !== undefined) found.push(target);
  }
  for (const match of text.matchAll(/^\s*import\s+"([^"]+)"/gmu)) {
    const target = resolve(match[1] ?? "", path);
    if (target !== undefined) found.push(target);
  }
  return found;
}

/** Every source loading `start` loads, each with the one that loaded it. */
function reached(start: string): Map<string, string | undefined> {
  const by = new Map<string, string | undefined>([[start, undefined]]);
  const queue = [start];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const target of loads(next)) {
      if (by.has(target)) continue;
      by.set(target, next);
      queue.push(target);
    }
  }
  return by;
}

const SERVICE = "/src/state/agent/agentService.ts";
const VIEW = "/src/ui/code/CodeScreenView.tsx";
const WIRING = "/src/ui/code/codeScreenWiring.ts";

describe("loading the agent service", () => {
  it("loads no view of the Code panel", () => {
    expect(SOURCES[SERVICE]).toBeDefined();
    const by = reached(SERVICE);
    // The chain that would load it, named if there is one.
    const chain: string[] = [];
    for (let at: string | undefined = VIEW; at !== undefined && by.has(VIEW); at = by.get(at)) {
      chain.unshift(at);
    }
    expect(chain).toEqual([]);
    // The wiring the code tools reach the pane through is loaded, and is no way back.
    expect(by.has(WIRING)).toBe(true);
    expect(loads(WIRING)).not.toContain(SERVICE);
  });

  it("is loaded by none of the modules it is built from", () => {
    const by = reached(SERVICE);
    // Each way back, as the chain from the service to the module loading it again.
    const back: string[][] = [];
    for (const path of by.keys()) {
      if (path === SERVICE || !loads(path).includes(SERVICE)) continue;
      const chain: string[] = [];
      for (let at: string | undefined = path; at !== undefined; at = by.get(at)) chain.unshift(at);
      back.push(chain);
    }
    expect(back).toEqual([]);
  });
});

/** How long loading one of them, and all it loads, may take on a loaded machine. */
const LOADING_MS = 60_000;

describe("a module the agent service is built from, loaded first", () => {
  // The four that once failed: each loaded the service before its own class was defined.
  it.each([
    ["the annotation tools", () => import("@/state/agent/agentAnnotationTools")],
    ["the find tools", () => import("@/state/agent/agentFindTools")],
    ["the module tools", () => import("@/state/agent/agentModuleTools")],
    ["the note form", () => import("@/ui/notes/NoteFormDialog")],
  ])(
    "%s loads",
    async (_name, load) => {
      vi.resetModules();
      await expect(load()).resolves.toBeDefined();
    },
    LOADING_MS
  );
});

describe("the windows' annotations, once the service is loaded", () => {
  it(
    "find a place and show it through the page's one service",
    async () => {
      vi.resetModules();
      const { agentService } = await import("@/state/agent/agentService");
      const { annotationIsOpen, showAnnotation } = await import("@/state/agent/annotationWindows");
      const placeOf = vi.spyOn(agentService.annotationTools, "placeOf").mockReturnValue(undefined);
      const show = vi.spyOn(agentService.annotationTools, "show").mockResolvedValue(undefined);
      const annotation = { file: { kind: "elsewhere", window: "w" } } as unknown as Parameters<
        typeof annotationIsOpen
      >[0];
      expect(annotationIsOpen(annotation)).toBe(false);
      expect(placeOf).toHaveBeenCalledWith(annotation);
      showAnnotation("a1");
      expect(show).toHaveBeenCalledWith("a1", true);
    },
    LOADING_MS
  );
});

describe("the Code panel's Add Annotation…", () => {
  const location = {};
  it(
    "puts the note on the code through the page's one service, once it is loaded",
    async () => {
      vi.resetModules();
      const { agentService } = await import("@/state/agent/agentService");
      const { annotateCode } = await import("@/ui/code/codeScreenWiring");
      const { noteFormStore } = await import("@/state/noteFormStore");
      const add = vi.spyOn(agentService.annotationTools, "addCodeNote").mockResolvedValue("n1");
      annotateCode("a", location, "entry");
      noteFormStore.getSnapshot()?.done("Mine", "a note");
      expect(add).toHaveBeenCalledWith("Mine", "a note", location, "a", "entry");
    },
    LOADING_MS
  );

  it(
    "adds nothing, and says nothing, where there is no service",
    async () => {
      vi.resetModules();
      const { annotateCode } = await import("@/ui/code/codeScreenWiring");
      const { noteFormStore } = await import("@/state/noteFormStore");
      const { workspaceStore } = await import("@/state/workspaceStore");
      annotateCode("a", location, "entry");
      noteFormStore.getSnapshot()?.done("Mine", "");
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(workspaceStore.getSnapshot().alert).toBeUndefined();
    },
    LOADING_MS
  );
});
