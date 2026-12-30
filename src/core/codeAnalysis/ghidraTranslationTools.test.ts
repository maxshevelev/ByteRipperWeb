import { describe, expect, it } from "vitest";
import { AgentArguments } from "@/core/agent/agentArguments";
import { AgentToolError, CancelSource } from "@/core/agent/agentTool";
import { type Json, utf8Length } from "@/core/agent/json";
import { type GhidraBackend, GhidraRemote } from "@/core/codeAnalysis/ghidraBackend";
import type { TranslationRequest } from "@/core/codeAnalysis/ghidraRequests";
import { encodedGhidraValue, GhidraTools, type GhidraValue } from "@/core/codeAnalysis/ghidraTools";
import type { StoreTransport } from "@/core/codeAnalysis/remoteStore";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * The four tools of the translated descriptions: what each sends, what it refuses before anything
 * is sent, and how a long text is cut to the answer. The store, its states and its checks are the
 * server's, and so are the rest of upstream's tests.
 */

const MODULE = "ab".repeat(32);
const DIGEST = "0".repeat(64);

type Values = { [key: string]: Json };

/** The tools over a server that answers `answer`, every body sent kept. */
function server(answer: (body: { [key: string]: unknown }) => unknown = () => ({})) {
  const sent: string[] = [];
  const transport: StoreTransport = async (request) => {
    const body = request.body === undefined ? "" : decodeUtf8(request.body);
    expect(`${request.method} ${request.url}`).toBe(
      "POST https://analysis.example/ghidra/v1/translations"
    );
    sent.push(body);
    return {
      status: 200,
      bytes: async () => encodeUtf8(JSON.stringify(answer(JSON.parse(body)))),
      chunks: async function* () {},
      redirect: undefined,
    };
  };
  const backend: GhidraBackend = new GhidraRemote("https://analysis.example", "secret", transport);
  const run = async (name: string, values: Values, bound = 24 << 10) => {
    const tool = GhidraTools.tools(backend).find((one) => one.name === name);
    if (tool === undefined) throw new Error(`no ${name}`);
    const answered = await tool.run({
      tool: name,
      arguments: new AgentArguments({ language: "ru", ...values }, bound),
      progress: () => undefined,
      signal: new CancelSource().signal,
    });
    const text = answered.kind === "text" ? answered.text : JSON.stringify(answered);
    return { text, value: JSON.parse(text) as Values };
  };
  return { sent, run };
}

const sections = (value: Values) => value.sections as Values[];

describe("the tools of the translated descriptions", () => {
  it("sends what each call asks, and nothing it did not", async () => {
    const { sent, run } = server();
    await run("description_translations", {});
    await run("description_translations", {
      state: "stale",
      draft: "none",
      kind: "EC",
      after: "n",
    });
    await run("description_translation", { module: MODULE.toUpperCase(), place: "draft" });
    await run("description_translate", {
      module: MODULE,
      agent: "A",
      section: "Failures",
      text: "Т",
      source: DIGEST,
    });
    await run("description_translate", { module: MODULE, agent: "A", delete: true, base: DIGEST });
    await run("description_translation_confirm", {
      module: MODULE,
      agent: "B",
      action: "return",
      text: DIGEST,
      note: "n",
      dry_run: true,
    });
    expect(sent.map((body) => JSON.parse(body))).toEqual([
      { action: "list", language: "ru" },
      { action: "list", language: "ru", state: "stale", draft: "none", kind: "EC", after: "n" },
      { action: "read", language: "ru", module: MODULE, place: "draft", changes: false },
      {
        action: "write",
        language: "ru",
        module: MODULE,
        agent: "A",
        section: "Failures",
        body: "Т",
        source: DIGEST,
        dryRun: false,
      },
      {
        action: "delete",
        language: "ru",
        module: MODULE,
        agent: "A",
        base: DIGEST,
        dryRun: false,
      },
      {
        action: "return",
        language: "ru",
        module: MODULE,
        agent: "B",
        text: DIGEST,
        note: "n",
        dryRun: true,
      },
    ]);
  });

  it("asks for a shorter page while the list is over the bound", async () => {
    const { sent, run } = server((body) => ({
      modules: Array.from({ length: (body as unknown as TranslationRequest).limit ?? 50 }, () =>
        "m".repeat(200)
      ),
    }));
    const { value } = await run("description_translations", {}, 3_000);
    expect(value.modules).toHaveLength(12);
    expect(sent.map((body) => JSON.parse(body).limit)).toEqual([undefined, 25, 12]);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/TranslationToolsTests.swift#TranslationToolsTests.testAnArgumentThatDoesNotApplyIsRefused
  it("refuses an argument the call would not use", async () => {
    const { sent, run } = server();
    const decide = { module: MODULE, agent: "Reader", text: DIGEST };
    const calls: [string, Values][] = [
      [
        "description_translation_confirm",
        { ...decide, action: "confirm", english: DIGEST, note: "x" },
      ],
      [
        "description_translation_confirm",
        { ...decide, action: "return", english: DIGEST, note: "x" },
      ],
      ["description_translate", { module: MODULE, agent: "Reader", delete: true, source: DIGEST }],
    ];
    for (const [name, values] of calls) {
      await expect(run(name, values)).rejects.toThrow(/ takes no `/);
    }
    await expect(
      run("description_translation", { module: MODULE, after: "1:1:x" })
    ).rejects.toThrow("`after` goes with a `section`.");
    await expect(
      run("description_translate", { module: MODULE, agent: "A", text: "t", source: "short" })
    ).rejects.toThrow("`source` is a digest a read answered: 64 hex digits.");
    expect(sent).toEqual([]);
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/TranslationToolsTests.swift#TranslationToolsTests.testALongTextIsReadInParts
  // @upstream-differs over a server's answers written by hand; the English alone and with a
  // translation that ends sooner
  it.each([null, "Коротко.\nДва."])("reads a long text in parts (%j)", async (text) => {
    const line = (index: number) => `Line ${index} says something of the fan.`;
    let english = `${Array.from({ length: 400 }, (_, index) => line(index)).join("\n")}\n`;
    const { run } = server((body) => {
      const failures = { name: "Failures", english, text, source: DIGEST };
      const summary = { name: "summary", english: "# Fan", text: null, source: DIGEST };
      return { sections: body.section === undefined ? [summary, failures] : [failures] };
    });
    const whole = await run("description_translation", { module: MODULE }, 4_000);
    expect(whole.value.truncated).toBe(true);
    expect(sections(whole.value)[1]?.english).toBeUndefined();
    expect(sections(whole.value)[1]?.english_size).toBe(utf8Length(english));

    const asked = { module: MODULE, section: "Failures" };
    const parts: Json[] = [];
    const translated: Json[] = [];
    let after: Json | undefined;
    do {
      const part = await run(
        "description_translation",
        after === undefined ? asked : { ...asked, after },
        4_000
      );
      expect(utf8Length(encodedGhidraValue(part.value as GhidraValue))).toBeLessThanOrEqual(4_000);
      const row = sections(part.value)[0];
      parts.push(row?.english ?? null);
      if (typeof row?.text === "string") translated.push(row.text);
      after = part.value.next === null ? undefined : part.value.next;
    } while (after !== undefined && parts.length < 50);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join("\n")).toBe(english);
    expect(translated).toEqual(text === null ? [] : [text]);

    // Between two parts the text became shorter, and a made up part.
    const first = await run("description_translation", asked, 4_000);
    english = "Stops above 0x40.\n";
    for (const stale of [first.value.next as Json, "99999:0:000000000000", "x"]) {
      await expect(
        run("description_translation", { ...asked, after: stale })
      ).rejects.toBeInstanceOf(AgentToolError);
    }
  });

  // @upstream Packages/GhidraHost/Tests/GhidraHostTests/TranslationToolsTests.swift#TranslationToolsTests.testAWithdrawalNamesItsAccountAndManyNotesFit
  // @upstream-differs the reading's half only: the account and the withdrawal are the server's
  it("keeps the newest notes an answer has room for", async () => {
    const returned = Array.from({ length: 60 }, (_, index) => ({
      note: `${index} ${"я".repeat(1_900)}`,
    }));
    const { run } = server(() => ({ draft: { returned }, sections: [] }));
    const { value, text } = await run("description_translation", { module: MODULE });
    expect(utf8Length(text)).toBeLessThan(24 << 10);
    const draft = value.draft as Values;
    const kept = draft.returned as Values[];
    expect(kept.at(-1)?.note).toMatch(/^59 /);
    expect(draft.returned_left_out).toBe(60 - kept.length);
    // One note larger than its share is still given.
    const small = await run("description_translation", { module: MODULE }, 1_000);
    expect((small.value.draft as Values).returned).toHaveLength(1);
  });

  it("cuts the changed lines to a quarter, and gives them with the first part only", async () => {
    const english = "word\n".repeat(2_000);
    const changes = Array.from({ length: 500 }, (_, index) => `+ line ${index}`);
    const { run } = server(() => ({ sections: [{ english, text: null, changes }] }));
    const asked = { module: MODULE, section: "Failures", changes: true };
    const first = (await run("description_translation", asked, 4_000)).value;
    const shown = sections(first)[0]?.changes as string[];
    expect(shown.at(-1)).toBe(`… and ${500 - (shown.length - 1)} more lines`);
    const next = await run(
      "description_translation",
      { ...asked, after: first.next as Json },
      4_000
    );
    expect(sections(next.value)[0]).not.toHaveProperty("changes");
  });
});
