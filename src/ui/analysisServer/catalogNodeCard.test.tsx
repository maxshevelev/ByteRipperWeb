import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type {
  CatalogBoard,
  CatalogFirmware,
  CatalogModule,
} from "@/core/codeAnalysis/catalogClient";
import { DescriptionTexts } from "@/core/codeAnalysis/descriptionTexts";
import { ReviewProgress } from "@/core/codeAnalysis/models";
import { loadCatalogue } from "@/core/localization/bundledCatalogues";
import { forgetCatalogues, installCatalogue } from "@/core/localization/localization";
import type { AnalysisServerCard } from "@/ui/analysisServer/analysisServerController";
import { CatalogNodeCard } from "@/ui/analysisServer/CatalogNodeCard";
import {
  type CatalogNodeKind,
  CatalogTreeNode,
  catalogCard,
  foundIn,
} from "@/ui/analysisServer/catalogTree";

const HEX = "ab".repeat(32);
const counts = { mechanical: 3, partial: 2, complete: 1 };
const firmware = (given: Partial<CatalogFirmware> = {}): CatalogFirmware => ({
  id: "fw",
  profile: "uefi",
  version: "V1",
  counts,
  ...given,
});
const board = (given: Partial<CatalogBoard> = {}): CatalogTreeNode =>
  new CatalogTreeNode({
    kind: "board",
    board: { id: "b", board: "NM-D711", title: "NM-D711 (82JU)", firmware: [firmware()], ...given },
  });
const module = (given: Partial<CatalogModule> = {}): CatalogTreeNode =>
  new CatalogTreeNode({
    kind: "module",
    module: { module: HEX, name: "PchInit", readiness: ReviewProgress.partial, ...given },
  });
const fields = (kind: CatalogNodeKind | CatalogTreeNode, parent?: CatalogTreeNode) =>
  catalogCard(
    kind instanceof CatalogTreeNode ? kind : new CatalogTreeNode(kind),
    parent
  )?.fields.map(({ label, value }) => [label, value]);
const LEVELS = "1 fully reviewed\n2 partly reviewed\n3 with Ghidra's analysis only";

const draw = (card?: AnalysisServerCard, onOpenCode?: (module: string) => void) =>
  renderToStaticMarkup(<CatalogNodeCard card={card} onOpenCode={onOpenCode} />);

afterEach(() => forgetCatalogues());

/** @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testACardShowsItsModulesCodeBeingLoaded */
it("shows a bar while its module's code loads, on that card only", () => {
  const card: AnalysisServerCard = {
    node: module(),
    parent: undefined,
    read: { opens: "ready" },
  };
  const drawn = (openingModule: string | undefined, shownAfter = 0) =>
    renderToStaticMarkup(
      <CatalogNodeCard
        card={card}
        openingModule={openingModule}
        openingShownAfter={shownAfter}
        onOpenCode={() => undefined}
      />
    );
  expect(drawn(undefined)).not.toContain('role="progressbar"');
  expect(drawn(undefined)).not.toContain("disabled");
  expect(drawn(HEX)).toContain('role="progressbar"');
  // One load at a time.
  expect(drawn(HEX)).toContain("disabled");
  expect(drawn("cd".repeat(32))).not.toContain('role="progressbar"');
  // Not before a moment has passed.
  expect(drawn(HEX, 0.3)).not.toContain('role="progressbar"');
});

/** @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.card */
describe("what a node's card says", () => {
  it("of a board: its model and devices where they are known, and its firmware", () => {
    expect(fields(board())).toEqual([
      ["Board", "NM-D711"],
      ["Firmware", "V1"],
    ]);
    const devices = [
      { id: "d1", vendor: "Lenovo", model: "82JU" },
      { id: "d1", vendor: "Lenovo", model: "82JU" },
      { id: "d2", model: "82JW" },
      { id: "d3" },
    ];
    const known = board({
      model: "82JU",
      devices,
      firmware: [firmware(), firmware({ profile: "ec" })],
    });
    expect(fields(known)).toEqual([
      ["Board", "NM-D711"],
      ["Model", "82JU"],
      ["Devices", "Lenovo 82JU\n82JW"],
      ["Firmware", "V1\nEC V1"],
    ]);
  });

  it("ends a long list after ten lines with how many more", () => {
    const list = (count: number) =>
      fields(
        board({
          firmware: Array.from({ length: count }, (_, at) => firmware({ version: `V${at}` })),
        })
      )
        ?.at(-1)?.[1]
        ?.split("\n");
    expect(list(10)?.length).toBe(10);
    expect(list(10)?.at(-1)).toBe("V9");
    expect(list(11)?.slice(9)).toEqual(["V9", "and 1 more"]);
  });

  it("of a firmware: its board, version, kind, an EC's chip, and how far it is reviewed", () => {
    expect(fields({ kind: "firmware", firmware: firmware() }, board())).toEqual([
      ["Board", "NM-D711 (82JU)"],
      ["Version", "V1"],
      ["Kind", "UEFI firmware"],
      ["Modules", LEVELS],
    ]);
    const ec = firmware({ profile: "ec", version: undefined });
    expect(fields({ kind: "firmware", firmware: ec })).toEqual([
      ["Version", "Not known"],
      ["Kind", "EC firmware"],
      ["EC chip", "Not known"],
      ["Modules", LEVELS],
    ]);
  });

  it("of Unknown: its counts, and what it is", () => {
    const content = catalogCard(new CatalogTreeNode({ kind: "unknown", counts }), undefined);
    expect(content?.fields).toEqual([{ label: "Modules", value: LEVELS }]);
    expect(content?.sentence).toContain("does not yet tie to a board");
    expect(content?.isModule).toBeUndefined();
  });

  it("of a module: its readiness, kind, revision and digest", () => {
    expect(fields(module())).toEqual([
      ["Review", "The review is not finished"],
      ["Kind", "UEFI module"],
      ["SHA-256", HEX],
    ]);
    expect(fields(module({ kind: "EC", revision: 4 }))?.slice(1, 3)).toEqual([
      ["Kind", "EC image"],
      ["Revision", "4"],
    ]);
    expect(catalogCard(module({ name: "" }), undefined)?.title).toBe(HEX);
  });

  it("and nothing of a branch being read", () => {
    const reading = new CatalogTreeNode({ kind: "placeholder", failure: undefined });
    expect(catalogCard(reading, undefined)).toBeUndefined();
    expect(draw({ node: reading, parent: undefined })).toContain("Choose a board");
  });

  // @upstream ByteRipperApp/AnalysisServer/AnalysisServerViewController.swift#CatalogTreeNode.foundIn
  it("lists each firmware a module stands in, or that no board has it yet", () => {
    const roots = [
      board({ firmware: [firmware({ id: "a" }), firmware({ id: "c", version: "V3" })] }),
      board({ title: "Second", firmware: [firmware({ id: "a" })] }),
      new CatalogTreeNode({ kind: "unknown", counts }),
    ];
    expect(foundIn(new Set(["a"]), roots)).toBe("NM-D711 (82JU) · V1\nSecond · V1");
    expect(foundIn(new Set(["gone"]), roots)).toBe("No board yet");
  });
});

/** @upstream ByteRipperApp/AnalysisServer/CatalogNodeCard.swift#CatalogNodeCard */
describe("the card as it is drawn", () => {
  const read = {
    opens: "ready",
    description: DescriptionTexts.make("# What it is\n\nSee [`Init`](0x220)."),
  } as const;
  const button = (html: string) => html.match(/<button[^>]*>Open with Code<\/button>/)?.[0];

  it("says what to do with nothing chosen", () => {
    const html = draw();
    expect(html).toContain(
      ">Choose a board, a firmware or a module to see what it is. Double-click a module to open its code.<"
    );
    expect(html).not.toContain("<button");
  });

  it("draws a branch's mark, name and fields, with no button and no description", () => {
    const html = draw({ node: board(), parent: undefined });
    expect(html).toContain('class="code-mark"');
    expect(html).toContain('<span class="catalog-card-name">NM-D711 (82JU)</span>');
    expect(html).toContain("<dt>Firmware</dt>");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("code-description");
  });

  it("draws a module's readiness, where it is listed last, and its description", () => {
    const listed = { ids: new Set(["fw"]), roots: [board()] };
    const html = draw({ node: module(), parent: undefined, listed, read });
    expect(html).toContain('aria-label="The review is not finished"');
    expect(html.indexOf("SHA-256")).toBeLessThan(html.indexOf("<dt>Listed under</dt>"));
    expect(html).toContain("NM-D711 (82JU) · V1");
    expect(html).toContain('data-kind="heading"');
    expect(html).toContain("What it is");
    // With no code beside it, a link into the code is plain text; no close button.
    expect(html).toContain(">Init<");
    expect(html).not.toContain("code-description-link");
    expect(html).not.toContain("code-description-close");
  });

  it("stands empty until the description is read, then says there is none", () => {
    const none = "No description of this module yet.";
    expect(draw({ node: module(), parent: undefined })).not.toContain(none);
    expect(draw({ node: module(), parent: undefined, read: { opens: "ready" } })).toContain(none);
  });

  it("offers the code only where it opens, and says why it does not", () => {
    const card = (opens?: "ready" | "noAnalysis" | "noBytes") => ({
      node: module(),
      parent: undefined,
      read: opens === undefined ? undefined : { opens },
    });
    const open = () => undefined;
    expect(button(draw(card("ready"), open))).not.toContain("disabled");
    expect(button(draw(card(), open))).toContain("disabled");
    const lost = draw(card("noBytes"), open);
    expect(button(lost)).toContain("disabled");
    expect(lost).toContain("The analysis server keeps no bytes of this module.");
    const absent = draw(card("noAnalysis"), open);
    expect(button(absent)).toContain("disabled");
    expect(absent).toContain("The store holds no analysis of this module.");
    // Nothing opens a module from the tab yet.
    expect(button(draw(card("ready")))).toContain("disabled");
  });

  // @upstream ByteRipperTests/AnalysisServerTreeTests.swift#AnalysisServerTreeTests.testNothingOffersTheCodeWhereTheServerGivesOutNoModules
  it("has no button, and no word on why, where the server gives out no modules", () => {
    const at = (card?: AnalysisServerCard) =>
      renderToStaticMarkup(
        <CatalogNodeCard card={card} offersCode={false} onOpenCode={() => undefined} />
      );
    for (const opens of ["ready", "noBytes"] as const) {
      const html = at({ node: module(), parent: undefined, read: { ...read, opens } });
      expect(button(html)).toBeUndefined();
      expect(html).not.toContain("keeps no bytes");
      expect(html).toContain("What it is");
    }
    expect(at()).toContain(">Choose a board, a firmware or a module to see what it is.<");
  });

  it("is worded in the reader's language", async () => {
    installCatalogue(await loadCatalogue("ru"));
    const html = draw({ node: module(), parent: undefined, read: { opens: "noBytes" } });
    expect(html).toContain("<dt>Разбор</dt>");
    expect(html).toContain(">Открыть с кодом<");
    expect(html).not.toMatch(/<dt>[A-Z][a-z]/);
  });
});
