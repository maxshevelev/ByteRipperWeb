import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import { GuidName, GuidRegistry } from "@/core/codeAnalysis/guidRegistry";
import { type ModuleInterface, ModuleInterfaces } from "@/core/codeAnalysis/moduleInterfaces";
import { type HelpLink, termId, termLink } from "@/core/help/helpIds";
import { L } from "@/core/localization/localization";
import type { DependencyOutline, DependencyOutlineCondition } from "@/tools/dependencyOutline";

/**
 * Text a navigator row writes, in parts that each have a tone; the view gives a tone its font and
 * colour, so the words and the order are decided apart from the drawing and read in a test.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeStyledText
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeStyledText.parts
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeStyledText.init
 */
export type CodeStyledText = readonly CodeStyledPart[];

/** @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeStyledText.Tone */
export type CodeTone =
  /** The row's own words, in the label colour. */
  | "plain"
  /** What frames them: a label before a value, a format's word, a note. */
  | "quiet"
  /** A place the row opens. */
  | "link"
  /** A GUID or another value read character by character. */
  | "mono";

export interface CodeStyledPart {
  readonly text: string;
  readonly tone: CodeTone;
}

export const CodeStyledText = {
  /** @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeStyledText.init */
  of(text: string, tone: CodeTone): CodeStyledText {
    return [{ text, tone }];
  },

  /**
   * A label in the quiet tone, then its value.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeStyledText.labelled
   */
  labelled(label: string, value: string, tone: CodeTone): CodeStyledText {
    return [
      { text: `${label} `, tone: "quiet" },
      { text: value, tone },
    ];
  },

  /** @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeStyledText.string */
  string(text: CodeStyledText): string {
    return text.map((part) => part.text).join("");
  },
};

/**
 * One of the review's lists, or the dependency expression: a row of the first level.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.Group
 */
export interface InterfacesGroup {
  readonly title: string;
  /** The heading's sign: what the list does. */
  readonly symbol: "flowchart" | "installs" | "locates" | "notifies";
  readonly help: HelpLink;
  /** Nothing while the review has not answered the list. */
  readonly entries?: readonly InterfacesEntry[] | undefined;
  /** The dependency expression's conditions, in place of interfaces. */
  readonly conditions?: readonly InterfacesCondition[] | undefined;
}

/**
 * One interface of a list.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.Entry
 */
export interface InterfacesEntry {
  readonly interface: ModuleInterface;
  /** Grey after the name: reinstalls, handed over, required, optional. */
  readonly marks: readonly string[];
  readonly details: readonly InterfacesDetail[];
}

/**
 * A condition of the dependency expression — an interface by its name and GUID — or a group of
 * them, with its conditions a level under it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.Condition
 */
export interface InterfacesCondition {
  readonly text: CodeStyledText;
  readonly children: readonly InterfacesCondition[];
  /** The GUID of a condition that names an interface. */
  readonly guid?: string | undefined;
  /** What an interface's row opens to. */
  readonly details: readonly InterfacesDetail[];
}

/**
 * What the review says of an interface. A row with an address opens the code there.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.Detail
 */
export interface InterfacesDetail {
  readonly text: CodeStyledText;
  readonly address?: CodeAddress | undefined;
}

/** Names the code an address is in — the function, and the offset into it — or nothing. */
export type InterfacePlace = (address: CodeAddress) => string | undefined;

/**
 * What the Interfaces tab lists, apart from how it is drawn: the review's three lists — what the
 * module installs, locates and is notified of — with what the review says of each interface, and
 * the dependency expression its firmware file starts it on.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline
 */
export const CodeInterfacesOutline = {
  /**
   * The line over the tree.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.summary
   */
  summary(interfaces: ModuleInterfaces | undefined): string {
    if (interfaces === undefined || !ModuleInterfaces.isComplete(interfaces)) {
      return L("The review has not recorded them all yet");
    }
    const count = [interfaces.installs, interfaces.locates, interfaces.notifies].reduce(
      (sum, list) => sum + (list?.length ?? 0),
      0
    );
    if (count === 0) return L("The module uses no PPI or protocol");
    return count === 1 ? L("1 interface") : L("%1$@ interfaces", String(count));
  },

  /**
   * The tab's groups. `place` names the code an address is in — the function, and the offset
   * into it — or nothing where the artifact has no instruction there.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.groups
   */
  groups(
    interfaces: ModuleInterfaces | undefined,
    place: InterfacePlace,
    dependencies?: DependencyOutline,
    registry: GuidRegistry = GuidRegistry.make()
  ): InterfacesGroup[] {
    const entries = (
      list: readonly ModuleInterface[] | undefined,
      marks: (entry: ModuleInterface) => string[]
    ): InterfacesEntry[] | undefined =>
      list?.map((entry) => ({
        interface: entry,
        marks: marks(entry),
        details: CodeInterfacesOutline.details(entry, place),
      }));
    // The condition the dispatcher starts the module on, from its firmware file: the PPIs or
    // protocols it waits for, by name.
    const depex: InterfacesGroup[] =
      dependencies === undefined
        ? []
        : [
            {
              title: L("Dependency expression"),
              symbol: "flowchart",
              help: termLink(termId("depex")),
              conditions: CodeInterfacesOutline.conditions(dependencies, (guid) =>
                CodeInterfacesOutline.dependencyDetails(guid, registry, interfaces, place)
              ),
            },
          ];
    return [
      ...depex,
      {
        title: L("Installs"),
        symbol: "installs",
        help: termLink(termId("module-installs")),
        entries: entries(interfaces?.installs, (entry) =>
          entry.method === "reinstall"
            ? [L("reinstalls")]
            : entry.method === "handoff"
              ? [L("handed over")]
              : []
        ),
      },
      {
        title: L("Locates"),
        symbol: "locates",
        help: termLink(termId("module-locates")),
        entries: entries(interfaces?.locates, (entry) => [
          entry.required === true ? L("required") : L("optional"),
        ]),
      },
      {
        title: L("Notified of"),
        symbol: "notifies",
        help: termLink(termId("module-notified-of")),
        entries: entries(interfaces?.notifies, () => []),
      },
    ];
  },

  /**
   * The rows of a dependency expression: what must all hold, one row each — the interface's name
   * and its GUID — and a choice as a row of its own with its alternatives under it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.conditions
   */
  conditions(
    outline: DependencyOutline,
    details: (guid: string) => InterfacesDetail[] = () => []
  ): InterfacesCondition[] {
    // NOT and the opcodes are the format's words, as ASM and C are.
    const named = (guid: string, name: string | undefined, negated: boolean): CodeStyledText => [
      ...(negated ? [{ text: "NOT ", tone: "quiet" as const }] : []),
      { text: name ?? guid, tone: "plain" },
    ];
    const row = (
      text: CodeStyledText,
      children: InterfacesCondition[] = []
    ): InterfacesCondition => ({
      text,
      children,
      details: [],
    });
    const item = (condition: DependencyOutlineCondition): InterfacesCondition => {
      switch (condition.kind) {
        case "interface":
          return {
            text: named(condition.guid, condition.name, false),
            children: [],
            guid: condition.guid,
            details: details(condition.guid),
          };
        case "not":
          if (condition.operand.kind === "interface") {
            const operand = condition.operand;
            return {
              text: named(operand.guid, operand.name, true),
              children: [],
              guid: operand.guid,
              details: details(operand.guid),
            };
          }
          return row(CodeStyledText.of("NOT", "quiet"), [item(condition.operand)]);
        case "anyOf":
          return row(CodeStyledText.of(L("One of"), "quiet"), condition.list.map(item));
        case "allOf":
          return row(CodeStyledText.of(L("All of"), "quiet"), condition.list.map(item));
        case "always":
          return row(CodeStyledText.of(L("TRUE: the module waits for nothing"), "plain"));
        case "never":
          return row(CodeStyledText.of(L("FALSE: the module is never started"), "plain"));
      }
    };
    const rows: InterfacesCondition[] = [];
    if (outline.prefix !== undefined) rows.push(row(CodeStyledText.of(outline.prefix, "plain")));
    if (outline.unreadable === true) {
      rows.push(row(CodeStyledText.of(L("The expression in the file cannot be read."), "quiet")));
    }
    return [...rows, ...outline.conditions.map(item)];
  },

  /**
   * The rows under a condition of the dependency expression: what the GUID is, as the GUID
   * registry holds it, and each place this module's review recorded it — installed, located or
   * waited for — with its purpose and the code. One the module never touches is said so: only the
   * dispatcher reads it.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.dependencyDetails
   */
  dependencyDetails(
    guid: string,
    registry: GuidRegistry,
    interfaces: ModuleInterfaces | undefined,
    place: InterfacePlace
  ): InterfacesDetail[] {
    const entry = GuidRegistry.entry(registry, guid);
    const kind =
      entry?.kind === "ppi" ? "PPI" : entry?.kind === "protocol" ? L("Protocol") : "GUID";
    const rows: InterfacesDetail[] = [{ text: CodeStyledText.labelled(kind, guid, "mono") }];
    if (entry?.note !== undefined && entry.note !== "") {
      rows.push({ text: CodeStyledText.of(entry.note, "plain") });
    }
    const source = entry?.source;
    if (source !== undefined) {
      if (source.kind === "edk2") {
        // `MdePkg/MdePkg.dec:512`: the file says where; the line is the registry's.
        const file = source.file?.replace(/:\d+$/u, "");
        if (file !== undefined) {
          rows.push({ text: CodeStyledText.labelled(L("Declared in:"), file, "plain") });
        }
      } else {
        rows.push({ text: CodeStyledText.of(L("Named by a module review"), "quiet") });
      }
    }
    const lists: [string, readonly ModuleInterface[] | undefined][] = [
      [L("Installs:"), interfaces?.installs],
      [L("Locates:"), interfaces?.locates],
      [L("Notified of:"), interfaces?.notifies],
    ];
    const canonical = (text: string) => GuidName.canonicalGUID(text) ?? text.toUpperCase();
    const wanted = canonical(guid);
    let used = false;
    for (const [label, list] of lists) {
      for (const recorded of list ?? []) {
        if (canonical(recorded.guid) !== wanted) continue;
        used = true;
        rows.push({ text: CodeStyledText.labelled(label, recorded.purpose, "plain") });
        rows.push(placeRow(recorded.address, L("At:"), place));
      }
    }
    if (!used) {
      const complete = interfaces !== undefined && ModuleInterfaces.isComplete(interfaces);
      rows.push({
        text: CodeStyledText.of(
          complete
            ? L("The module's code does not use it: only the dispatcher checks it.")
            : L("The review has not recorded whether the module's code uses it."),
          "quiet"
        ),
      });
    }
    return rows;
  },

  /**
   * The rows under an interface: why, when, what it is, and where.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.details
   */
  details(entry: ModuleInterface, place: InterfacePlace): InterfacesDetail[] {
    const rows: InterfacesDetail[] = [{ text: CodeStyledText.of(entry.purpose, "plain") }];
    const when = entry.condition === "always" ? L("always") : entry.condition;
    rows.push({ text: CodeStyledText.labelled(L("When:"), when, "plain") });
    const kind = entry.kind === "ppi" ? "PPI" : L("Protocol");
    rows.push({ text: CodeStyledText.labelled(kind, entry.guid, "mono") });
    rows.push(placeRow(entry.address, L("At:"), place));
    if (entry.callback !== undefined) rows.push(placeRow(entry.callback, L("Callback:"), place));
    return rows;
  },
};

/**
 * A row naming an address: the place in the code as a link that opens it, or the address as the
 * review wrote it where the code has no instruction there.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeInterfacesOutline.swift#CodeInterfacesOutline.place
 */
function placeRow(written: string, label: string, place: InterfacePlace): InterfacesDetail {
  const address = CodeAddress.fromHex(written);
  const name = address === undefined ? undefined : place(address);
  if (address === undefined || name === undefined) {
    return { text: CodeStyledText.labelled(label, written, "plain") };
  }
  return { text: CodeStyledText.labelled(label, name, "link"), address };
}
