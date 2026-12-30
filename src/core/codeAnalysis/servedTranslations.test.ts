import { describe, expect, it } from "vitest";
import { ContentStore } from "@/core/codeAnalysis/contentStore";
import { DescriptionSections } from "@/core/codeAnalysis/descriptionSections";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { SHA256Digest } from "@/core/codeAnalysis/models";
import { RemoteStore } from "@/core/codeAnalysis/remoteStore";
import type { ServedTranslations } from "@/core/codeAnalysis/servedTranslations";
import { MemoryStoreFiles } from "@/core/codeAnalysis/storeFiles";
import { StoreMirror } from "@/core/codeAnalysis/storeMirror";
import { StandInServer } from "@/core/codeAnalysis/storeTesting";
import { encodeUtf8 } from "@/core/text/utf";

/** The confirmed translations a copy of a served store has, on a stand-in server. */

const ENGLISH = "# Fan\n\nRuns the fan.\n";
const MODULE = SHA256Digest.of(encodeUtf8("module"));

/** A confirmed Russian text of `MODULE`, as the server gives it. */
function served(text: string, english = ENGLISH): ServedTranslations {
  const sections = new DescriptionSections(text);
  const sources = new DescriptionSections(english);
  return {
    module: MODULE,
    languages: new Map([
      [
        "ru",
        {
          textDigest: sections.digest,
          confirmedAt: "2026-12-30T12:00:00Z",
          sections: new Map(
            sections.sections.map((each) => [
              each.name,
              {
                source: sources.section(each.name)?.digest ?? SHA256Digest.of(""),
                text: each.text,
              },
            ])
          ),
        },
      ],
    ]),
  };
}

async function setUp(translations?: ServedTranslations[]) {
  const server = await StandInServer.make();
  server.translations = translations;
  const files = new MemoryStoreFiles();
  const remote = new RemoteStore("http://stub.invalid", "secret", server.transport);
  const mirror = new StoreMirror(remote, files, "/mirrors");
  const asked = () => server.requests.filter((one) => one.url.includes("/translations/")).length;
  return { server, files, mirror, asked };
}

/** The Russian text of a store's copy; undefined when the module has none. */
async function shown(store: ContentStore, asking = true): Promise<string | undefined> {
  const texts = DescriptionTexts.make("# Fan", await store.confirmedTranslations(MODULE, asking));
  return texts.translations.ru === undefined ? undefined : DescriptionTexts.markdown(texts, "ru");
}

describe("the sections of a description", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleTranslationsTests.swift#ModuleTranslationsTests.testATextIsCutAsTheOwnerCutsIt
  it("is cut as the owner cuts it", () => {
    const cut = new DescriptionSections(
      "# A \r\n\r\nOne.\t\r\n\r\n##  Terms \r\n\r\n```\n## not a heading\n```\n\n\n## Failures\n\n"
    );
    // A heading with nothing under it is no section.
    expect(cut.sections.map((each) => each.name)).toEqual(["summary", "Terms"]);
    expect(cut.section("summary")?.text).toBe("# A\n\nOne.\n");
    expect(cut.section("Terms")?.text).toBe("```\n## not a heading\n```\n");
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleTranslationsTests.swift#ModuleTranslationsTests.testAHeadingOutsideTheFixedOnesIsNamed
  it("refuses a heading outside the fixed ones", () => {
    for (const text of [
      "## Review status\n\nx",
      "## summary\n\nx",
      "## Terms\n\nx\n\n## Terms\n\ny",
      "## Terms\n\nx\n\n# B\n\ny",
    ]) {
      expect(() => new DescriptionSections(text)).toThrow();
    }
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/ModuleTranslationsTests.swift#ModuleTranslationsTests.testTheDigestDoesNotFollowTheOrderOfTheSections
  it("has a digest that does not follow the sections' order", () => {
    const digest = (text: string) => new DescriptionSections(text).digest.hex;
    expect(digest("a\n\n## Terms\n\nx\n\n## Failures\n\ny")).toBe(
      digest("a\n\n## Failures\n\ny\n\n## Terms\n\nx")
    );
    expect(digest("## Terms\n\nx")).not.toBe(digest("## Failures\n\nx"));
  });
});

describe("a copy's translations", () => {
  // @upstream Packages/CASService/Tests/CASServiceTests/CASServiceTests.swift#CASServiceTests.testAMirrorFollowsTheTranslations
  it("has the list at once, a text when shown, and drops one withdrawn", async () => {
    const { server, files, mirror, asked } = await setUp([served("# Fan\n\nКрутит вентилятор.\n")]);
    const copy = await mirror.connect();
    // Known of, and never opened here: without asking it is not there.
    await expect(copy.confirmedTranslations(MODULE, false)).rejects.toThrow();
    expect(asked()).toBe(0);
    const text = "# Fan\n\nКрутит вентилятор.\n";
    expect(await shown(copy)).toBe(text);
    // Kept for when the server is away.
    expect(await shown(copy, false)).toBe(text);
    expect(asked()).toBe(1);

    server.translations = [];
    server.seq = 1;
    server.changes = {
      store: server.storeID,
      epoch: server.epoch,
      seq: 1,
      modules: [],
      resync: false,
      translations: true,
    };
    await mirror.follow(0);
    expect(mirror.translationsMayHaveChanged).toBe(true);
    expect(await shown(copy)).toBeUndefined();
    expect((await files.list(copy.translationCopiesURL)).map(String)).toEqual(["list.json"]);
    await mirror.follow(0);
    expect(mirror.translationsMayHaveChanged).toBe(false);
  });

  // @upstream Packages/CASService/Tests/CASServiceTests/CASServiceTests.swift#CASServiceTests.testAMirrorReadsTheTranslationsAgainAfterAnOlderServer
  it("reads them again after an older server", async () => {
    const { server, mirror } = await setUp();
    for (const has of [true, false, true]) {
      server.translations = has ? [served("# Fan\n\nКрутит.\n")] : undefined;
      const copy = await mirror.connect();
      expect((await copy.confirmedTranslations(MODULE)).has("ru")).toBe(has);
    }
  });

  // An answer that was on its way while its translation was taken from the readers, or another
  // confirmed, is not shown; one newer than the list is.
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/StoredTranslationsTests.swift#StoredTranslationsTests.testALateAnswerIsNotShown
  it("does not show a late answer", async () => {
    const [before, after] = [served("# Fan\n\nСтарый.\n"), served("# Fan\n\nНовый.\n")];
    const none: ServedTranslations = { module: MODULE, languages: new Map() };
    const files = new MemoryStoreFiles();
    for (const [index, now] of [none, after, before].entries()) {
      const copy = await ContentStore.open(files, `/late${index}`, { create: true });
      await copy.mirrorTranslations({ modules: [before] });
      let asked = 0;
      copy.partSource = {
        root: async () => undefined,
        files: async () => new Map(),
        translations: async () => {
          if (asked++ > 0) return now;
          await copy.mirrorTranslations({ modules: now === none ? [] : [now] });
          return before;
        },
      };
      expect((await copy.confirmedTranslations(MODULE)).get("ru")?.textDigest.hex).toBe(
        now.languages.get("ru")?.textDigest.hex
      );
    }
    // The list is the one behind.
    const copy = await ContentStore.open(files, "/behind", { create: true });
    await copy.mirrorTranslations({ modules: [before] });
    copy.partSource = {
      root: async () => undefined,
      files: async () => new Map(),
      translations: async () => after,
    };
    expect(await copy.confirmedTranslations(MODULE)).toEqual(after.languages);
  });

  // @web-only what upstream's `confirmedTranslations` refuses, tried on it
  it("refuses a text that is not the one its digest names, and shows the English", async () => {
    const { server, mirror } = await setUp([served("# Fan\n\nКрутит.\n")]);
    const copy = await mirror.connect();
    const description = await copy.putObject(encodeUtf8(ENGLISH));
    const other = served("# Fan\n\nДругое.\n").languages.get("ru");
    const mine = served("# Fan\n\nКрутит.\n").languages.get("ru");
    if (other === undefined || mine === undefined) throw new Error("no text");
    server.translations = [
      { module: MODULE, languages: new Map([["ru", { ...other, textDigest: mine.textDigest }]]) },
    ];
    await expect(copy.confirmedTranslations(MODULE)).rejects.toThrow();
    expect(await copy.descriptionTexts(MODULE, description, true)).toEqual(
      DescriptionTexts.make(ENGLISH)
    );
    // The whole one is shown, and named older than the English once that moves.
    server.translations = [served("# Fan\n\nКрутит.\n")];
    const read = await copy.descriptionTexts(MODULE, description, true);
    expect(read.translations.ru?.isStale).toBe(false);
    const moved = await copy.putObject(encodeUtf8("# Fan\n\nRuns two fans.\n"));
    const later = await copy.descriptionTexts(MODULE, moved, false);
    expect(later.translations.ru?.isStale).toBe(true);
  });
});
