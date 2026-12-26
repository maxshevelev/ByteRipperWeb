import type { CodeModel } from "@/core/codeAnalysis/codeModel";
import { signatureTokens } from "@/core/codeAnalysis/codeSyntax";
import { L } from "@/core/localization/localization";
import { CodeNavigatorMark } from "@/ui/code/CodeNavigatorTable";
import { Segments } from "@/ui/code/CodeSegments";
import type { NavigatorMarkSpec } from "@/ui/code/codeNavigatorMarks";
import { lineSegments } from "@/ui/code/codeText";
import {
  ToolPanelPopover,
  ToolPanelPopoverAction,
  ToolPanelPopoverProse,
  ToolPanelPopoverScrolling,
} from "@/ui/toolPanel/ToolPanelPopover";

/**
 * What a called function is, in a popover off the call: its name, its signature, how far its
 * review has got, the review's description of it and a way there. The reader asks this without
 * leaving the function they read; ⌘-click still goes there at once.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.init
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.function
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.loadView
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.show
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.close
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.goChosen
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.descriptionText
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.mark
 * @upstream-differs a React component over the shared `ToolPanelPopover`, rendered by the pane
 * while it is open
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.usagesChosen
 */
// help: panel.code.function-popover
export function CodeFunctionPopover({
  model,
  index,
  mark,
  markDetail,
  anchor,
  onGo,
  onShowUsages,
  onClose,
  keepsOn,
}: {
  readonly model: CodeModel;
  /** The function called. */
  readonly index: number;
  /** The function's mark, as the list draws it: how far its review has got. */
  readonly mark: NavigatorMarkSpec;
  /** What the pointer over the mark says: the level and what is missing (`reviewDetail`). */
  readonly markDetail: string;
  /** The call it was opened on. */
  readonly anchor: HTMLElement | null;
  readonly onGo: () => void;
  readonly onShowUsages: () => void;
  readonly onClose: () => void;
  /** A press outside that leaves it open: the double click's second. */
  readonly keepsOn?: ((event: Event) => boolean) | undefined;
}) {
  const fn = model.functions[index];
  if (fn === undefined) return null;
  const said = functionPlate(fn.c);
  const signature = fn.signature;
  return (
    <ToolPanelPopover
      anchor={anchor}
      title={fn.name}
      titleMark={
        // The pointer over the mark says the level and what is missing.
        <span
          className="code-function-popover-mark"
          role="img"
          aria-label={markDetail}
          title={markDetail}
        >
          <CodeNavigatorMark mark={mark} />
        </span>
      }
      onClose={onClose}
      keepsOn={keepsOn}
    >
      {signature === undefined ? null : (
        // The signature, coloured as the code is.
        <div className="code-function-signature">
          <Segments
            segments={lineSegments(
              signature,
              0,
              signature.length,
              signatureTokens(model, index),
              [],
              true
            )}
            onPress={() => {}}
          />
        </div>
      )}
      {/* A long plate scrolls inside the popover, which stays on the screen. */}
      <ToolPanelPopoverScrolling>
        <ToolPanelPopoverProse
          text={said ?? L("The review has not described this function yet.")}
          said={said !== undefined}
        />
      </ToolPanelPopoverScrolling>
      <div className="tool-panel-popover-action-row code-popover-foot">
        <ToolPanelPopoverAction
          title={L("Go to Function")}
          tooltip={L("Go to Function")}
          onClick={() => {
            onClose();
            onGo();
          }}
        />
        {/* help: panel.code.usages */}
        <button
          type="button"
          className="code-popover-link"
          title={L("Lists where this is defined, read, written or used, in the Search tab")}
          onClick={() => {
            onClose();
            onShowUsages();
          }}
        >
          {L("Show Usages")}
        </button>
      </div>
    </ToolPanelPopover>
  );
}

/**
 * The first paragraph of what the review wrote over the function: the comments the C opens with,
 * before its signature. It says what the function is for; the rest of the plate is read at the
 * function. A decompiler's warning there is not the review's.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeFunctionPopover.swift#CodeFunctionPopover.plate
 */
export function functionPlate(c: string | undefined): string | undefined {
  if (c === undefined) return undefined;
  let rest = c;
  for (;;) {
    rest = rest.replace(/^\s+/u, "");
    if (!rest.startsWith("/*")) return undefined;
    const end = rest.indexOf("*/");
    if (end < 0) return undefined;
    const inner = rest.slice(2, end);
    rest = rest.slice(end + 2);
    const lines = inner.split("\n").map((line) => line.replace(/^[ \t]+|[ \t]+$/g, ""));
    let first = 0;
    while (first < lines.length && lines[first] === "") first += 1;
    const paragraph: string[] = [];
    for (let at = first; at < lines.length && lines[at] !== ""; at++) {
      paragraph.push(lines[at] ?? "");
    }
    const text = paragraph.join(" ");
    if (text !== "" && !text.startsWith("WARNING:")) return text;
  }
}
