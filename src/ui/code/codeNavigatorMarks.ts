import type { CodeNodeKind, CodeNodeLevel } from "@/core/codeAnalysis/codeNodes";
import { characters } from "@/core/codeAnalysis/swiftStrings";
import { L } from "@/core/localization/localization";
import { type FunctionGroup, LibrarySection } from "@/ui/code/codeReaderState";

/**
 * The navigator's marks, drawn as Xcode draws a symbol's kind: a glyph in white on a small
 * coloured square with rounded corners. A function's mark says how far its review has got
 * wherever the list shows one, in the colour of its level's heading, so the levels read apart
 * before their names. Purple is not a level's: the app gives it to bookmarks.
 *
 * What a mark is lives here, pure; `CodeNavigatorMark` draws it.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon
 */

/**
 * The symbols a square or a bare mark holds: SF Symbols upstream, drawn after them here.
 *
 * @upstream-differs a browser has no SF Symbols: each is an inline drawing after the symbol
 */
export type NavigatorSymbol =
  | "checkmark"
  | "circle.lefthalf.filled"
  | "gearshape"
  | "building.columns.fill"
  | "minus"
  | "circle.dashed"
  | "questionmark"
  | "folder.fill"
  | "questionmark.folder.fill"
  | "square.and.arrow.up"
  | "magnifyingglass"
  | "bell"
  | "flowchart"
  | "bolt"
  | "arrow.left.arrow.right"
  | "memorychip"
  | "point.3.connected.trianglepath.dotted"
  | "cable.connector"
  | "internaldrive"
  | "book";

/**
 * What the square holds.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.Glyph
 */
export type NavigatorGlyph =
  /** A white letter on the filled square. */
  | { readonly kind: "letter"; readonly text: string }
  /** The letter in the colour, in the square's outline. */
  | { readonly kind: "framedLetter"; readonly text: string }
  /** A white symbol on the filled square. */
  | { readonly kind: "symbol"; readonly symbol: NavigatorSymbol }
  /** A symbol in the colour, the whole square's size, with no square. */
  | { readonly kind: "bareSymbol"; readonly symbol: NavigatorSymbol }
  /** A short name in a frame as wide as the name: a library function's kind. */
  | { readonly kind: "badge"; readonly text: string };

/** A colour of the marks: a theme variable, so a mark follows the theme. */
export type NavigatorColor =
  | "function"
  | "orange"
  | "red"
  | "gray"
  | "blue"
  | "green"
  | "purple"
  | "indigo"
  | "teal"
  | "brown"
  | "ecRam"
  | "solderMask"
  | "type"
  | "register"
  | "global"
  | "number"
  | "text";

/** A mark: its glyph, in its colour. */
export interface NavigatorMarkSpec {
  readonly glyph: NavigatorGlyph;
  readonly color: NavigatorColor;
}

const letter = (text: string, color: NavigatorColor): NavigatorMarkSpec => ({
  glyph: { kind: "letter", text },
  color,
});
const framed = (text: string, color: NavigatorColor): NavigatorMarkSpec => ({
  glyph: { kind: "framedLetter", text },
  color,
});
const symbol = (name: NavigatorSymbol, color: NavigatorColor): NavigatorMarkSpec => ({
  glyph: { kind: "symbol", symbol: name },
  color,
});
const bare = (name: NavigatorSymbol, color: NavigatorColor): NavigatorMarkSpec => ({
  glyph: { kind: "bareSymbol", symbol: name },
  color,
});

export const CodeNavigatorIcon = {
  /**
   * A function's mark: a fully reviewed one, and any without a level of its own.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.function
   */
  function: letter("f", "function"),
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.partialFunction */
  partialFunction: framed("f", "orange"),
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.decompiledFunction */
  decompiledFunction: framed("f", "red"),
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.bodylessFunction */
  bodylessFunction: framed("f", "gray"),

  /**
   * A library routine: the badge of whose library it is, in the library heading's blue.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.library
   */
  library(name: string): NavigatorMarkSpec {
    return { glyph: { kind: "badge", text: name }, color: "blue" };
  },

  /**
   * A node of the module's other code: its kind's sign in the colour the C gives that kind,
   * filled when the review is full; partial in orange and decompiler only in red, framed; a
   * library type on the library heading's blue.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.node
   */
  node(kind: CodeNodeKind, level: CodeNodeLevel): NavigatorMarkSpec {
    const sign =
      kind === "type" ? "T" : kind === "peripheral" ? "I/O" : kind === "variable" ? "V" : "C";
    switch (level) {
      case "full":
        return letter(sign, CodeNavigatorIcon.nodeColor(kind));
      case "partial":
        return framed(sign, "orange");
      case "decompiled":
        return framed(sign, "red");
      case "library":
        return letter(sign, "blue");
    }
  },

  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.nodeColor */
  nodeColor(kind: CodeNodeKind): NavigatorColor {
    switch (kind) {
      case "type":
        return "type";
      case "peripheral":
        return "register";
      case "variable":
        return "global";
      case "constant":
        return "number";
    }
  },

  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.ppi */
  ppi: letter("G", "function"),
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.protocolInterface */
  protocolInterface: letter("G", "indigo"),
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.dependency */
  dependency: letter("G", "purple"),

  /**
   * A heading of the Interfaces tab: its sign, on a square in a colour of its own.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.interfaceGroup
   */
  interfaceGroup(heading: "flowchart" | "installs" | "locates" | "notifies"): NavigatorMarkSpec {
    switch (heading) {
      case "installs":
        return symbol("square.and.arrow.up", "green");
      case "locates":
        return symbol("magnifyingglass", "blue");
      case "notifies":
        return symbol("bell", "orange");
      case "flowchart":
        return symbol("flowchart", "purple");
    }
  },

  /**
   * A review group's mark: the function names' colour for full, orange for partial, red for
   * nothing done yet, blue for a library routine, grey where there is no level to have.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.group
   */
  group(group: FunctionGroup): NavigatorMarkSpec {
    switch (group) {
      case "full":
        return symbol("checkmark", "function");
      case "partial":
        return symbol("circle.lefthalf.filled", "orange");
      case "decompiled":
        return symbol("gearshape", "red");
      case "library":
        return symbol("building.columns.fill", "blue");
      case "noBody":
        return symbol("minus", "gray");
      case "stub":
        return symbol("circle.dashed", "gray");
      case "unknown":
        return symbol("questionmark", "gray");
    }
  },

  /**
   * A group the review made: a folder with no square, in teal.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.reviewGroup
   */
  reviewGroup: bare("folder.fill", "teal"),
  /** @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorIcons.swift#CodeNavigatorIcon.other */
  other: bare("questionmark.folder.fill", "gray"),
};

/**
 * What a row of the Analysis Server tab's catalogue carries, so that its list and the navigator's
 * are marked as one.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorLook.swift#CodeNavigatorLook
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorLook.swift#CodeNavigatorLook.Mark
 * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorLook.swift#CodeNavigatorLook.parts
 * @upstream-differs the marks alone: the list, its font and its rows are `CodeNavigatorTable`'s
 */
export const CodeNavigatorLook = {
  /**
   * A board: the chip on it, on the dark green of a board's solder mask.
   *
   * @upstream Packages/CodeView/Sources/CodeView/CodeNavigatorLook.swift#CodeNavigatorLook.solderMask
   */
  board: symbol("memorychip", "solderMask"),
  /**
   * A firmware names its profile as a library's badge names the library: the frame says what kind
   * of image the version is of.
   */
  firmware: (isEC: boolean): NavigatorMarkSpec => ({
    glyph: { kind: "badge", text: isEC ? "EC" : "UEFI" },
    color: isEC ? "brown" : "blue",
  }),
  /** What is not tied to a board yet: the navigator's "no group". */
  unknown: CodeNavigatorIcon.other,
};

/**
 * A group's heading.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.title
 */
export function groupTitle(group: FunctionGroup): string {
  switch (group) {
    case "full":
      return L("Fully reviewed");
    case "partial":
      return L("Partly reviewed");
    case "decompiled":
      return L("Decompiler only");
    case "library":
      return L("Shared Libraries");
    case "noBody":
      return L("No body");
    case "stub":
      return L("Stubs");
    case "unknown":
      return L("Review level not recorded");
  }
}

/**
 * A function's mark by its review: full, and every level without a mark of its own, the filled
 * `f`; partial, the `f` in a frame; decompiler only, the same framed `f` in red; no body, the framed
 * `f` in grey; a library function, which the library registry holds, the plain `f` as well.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.functionMark
 */
export function functionMark(group: FunctionGroup, _library?: LibrarySection): NavigatorMarkSpec {
  switch (group) {
    case "partial":
      return CodeNavigatorIcon.partialFunction;
    case "decompiled":
      return CodeNavigatorIcon.decompiledFunction;
    case "noBody":
    case "stub":
      return CodeNavigatorIcon.bodylessFunction;
    default:
      return CodeNavigatorIcon.function;
  }
}

/**
 * The short name on a library's badge.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.badge
 */
export function libraryBadge(section: LibrarySection): string {
  switch (section) {
    case LibrarySection.edk2:
      return L("EDK2");
    case LibrarySection.amd:
      return L("AMD");
    case LibrarySection.intel:
      return L("Intel");
    case LibrarySection.ite:
      return L("ITE");
    case LibrarySection.toolchain:
      return L("RT");
    case LibrarySection.unrecorded:
      return L("LIB");
    default:
      return boardName(section) ?? vendorName(section);
  }
}

/**
 * The board a `board:` library is named by; undefined for any other.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.boardName
 */
export function boardName(section: LibrarySection): string | undefined {
  return section.startsWith("board:") ? section.slice("board:".length) : undefined;
}

/**
 * A vendor as it writes its own name: `insyde` is Insyde, `ami` AMI.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodePaneView.swift#CodePaneView.vendorName
 */
export function vendorName(name: string): string {
  const spelled: Record<string, string> = {
    ami: "AMI",
    hp: "HP",
    msi: "MSI",
    ene: "ENE",
    asus: "ASUS",
  };
  if (Object.hasOwn(spelled, name)) return spelled[name] ?? name;
  const first = characters(name)[0] ?? "";
  return first.toUpperCase() + name.slice(first.length);
}
