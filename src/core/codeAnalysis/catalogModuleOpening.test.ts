import { describe, expect, it } from "vitest";
import { catalogModuleState, openCatalogModule } from "@/core/codeAnalysis/catalogModuleOpening";
import type { ContentStore } from "@/core/codeAnalysis/contentStore";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import type { AnalysisRecipe, ModuleIdentity } from "@/core/codeAnalysis/models";
import { digestOf, memoryStore, sortedJSON, writeAnalysis } from "@/core/codeAnalysis/storeTesting";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * What a module's card asks of the store: whether the code opens without a dump, and the module's
 * description.
 *
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.check
 * @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.description
 */
const MODULE: ModuleIdentity = {
  sha256: digestOf("the module's bytes"),
  size: 18,
  name: "PchInit",
  kind: "TE",
  language: "x86:LE:32:default",
  imageBase: "0x0",
};
const recipe = (version = 4): AnalysisRecipe => ({
  id: `code-v${version}-ghidra-12.1.2`,
  exporter: 4,
  ghidra: "12.1.2",
  script: "ExportCode.java",
});

async function publish(
  store: ContentStore,
  description: string | undefined,
  given: { version?: number; at?: string } = {}
) {
  return writeAnalysis(
    store,
    MODULE,
    recipe(given.version),
    sortedJSON({ script_version: 4, of: description ?? "" }),
    {
      analyzedAt: given.at ?? "2026-01-01T00:00:00Z",
      reading: {
        rev: 1,
        description:
          description === undefined ? undefined : await store.putObject(encodeUtf8(description)),
      },
    }
  );
}

/** The server, saying whether it keeps the module's bytes, or failing. */
const keeper = (kept: boolean | Error) => ({
  asked: 0,
  async hasObject() {
    this.asked += 1;
    if (kept instanceof Error) throw kept;
    return kept;
  },
});

describe("a module of the catalogue read to open with its code", () => {
  /** @upstream ByteRipperApp/AnalysisServer/CatalogModuleOpening.swift#CatalogModuleOpening.load */
  it("is its newest analysis, the code of that analysis and the module's bytes", async () => {
    const store = await memoryStore();
    await publish(store, "older");
    await publish(store, "newer", { version: 5, at: "2026-02-01T00:00:00Z" });
    await store.putObject(encodeUtf8("the module's bytes"));
    const read = await openCatalogModule(store, MODULE.sha256);
    if (!read.ok) throw new Error(read.failure);
    expect(read.manifest.recipe.id).toBe("code-v5-ghidra-12.1.2");
    expect(decodeUtf8(read.artifact)).toContain("newer");
    expect(decodeUtf8(read.bytes)).toBe("the module's bytes");
  });

  it("does not open without an analysis, without bytes, or with bytes not its own", async () => {
    expect(await openCatalogModule(undefined, MODULE.sha256)).toEqual({
      ok: false,
      failure: "noAnalysis",
    });
    const store = await memoryStore();
    expect(await openCatalogModule(store, MODULE.sha256)).toMatchObject({ failure: "noAnalysis" });
    await publish(store, undefined);
    expect(await openCatalogModule(store, MODULE.sha256)).toEqual({
      ok: false,
      failure: "noBytes",
    });
    store.object = async () => encodeUtf8("something else");
    expect(await openCatalogModule(store, MODULE.sha256)).toMatchObject({ failure: "noBytes" });
  });

  it("says what failed where its code does not read", async () => {
    const store = await memoryStore();
    await publish(store, undefined);
    await store.putObject(encodeUtf8("the module's bytes"));
    store.artifactDataToShow = async () => {
      throw new Error("a part of the code is gone");
    };
    const read = await openCatalogModule(store, MODULE.sha256);
    expect(read).toMatchObject({ ok: false, failure: "unreadable" });
    expect((read as { error?: unknown }).error).toBeInstanceOf(Error);
  });
});

describe("a module of the catalogue", () => {
  it("has no analysis to open where the store has none, or there is no store", async () => {
    const remote = keeper(true);
    for (const store of [undefined, await memoryStore()]) {
      expect(await catalogModuleState(store, MODULE.sha256, remote)).toEqual({
        opens: "noAnalysis",
      });
    }
    expect(remote.asked).toBe(0);
  });

  it("opens with its bytes here, or on the server, and not when neither has them", async () => {
    const store = await memoryStore();
    await publish(store, undefined);
    const opens = async (remote: ReturnType<typeof keeper> | undefined) =>
      (await catalogModuleState(store, MODULE.sha256, remote)).opens;
    expect(await opens(keeper(true))).toBe("ready");
    expect(await opens(keeper(false))).toBe("noBytes");
    // Nobody said the bytes are not there.
    expect(await opens(keeper(new Error("no answer")))).toBe("ready");
    expect(await opens(undefined)).toBe("ready");
    await store.putObject(encodeUtf8("the module's bytes"));
    const unasked = keeper(false);
    expect(await opens(unasked)).toBe("ready");
    expect(unasked.asked).toBe(0);
  });

  it("is described by its newest analysis, whether its code opens or not", async () => {
    const store = await memoryStore();
    await publish(store, "# Newer", { version: 5, at: "2026-02-01T00:00:00Z" });
    await publish(store, "# Older");
    expect(await catalogModuleState(store, MODULE.sha256, keeper(false))).toEqual({
      opens: "noBytes",
      description: DescriptionTexts.make("# Newer"),
    });
  });

  it("has no description where none was written, or it cannot be read", async () => {
    const store = await memoryStore();
    await publish(store, undefined);
    const read = () => catalogModuleState(store, MODULE.sha256, undefined);
    expect((await read()).description?.english).toBeUndefined();
    await publish(store, "# Lost", { version: 5, at: "2026-02-01T00:00:00Z" });
    await store.files.remove(store.objectURL(digestOf("# Lost")));
    expect(await read()).toEqual({
      opens: "ready",
      description: DescriptionTexts.make(undefined),
    });
  });
});
