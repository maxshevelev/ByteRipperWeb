import { type DiffEdit, netDiffEdit } from "@/core/diff/diffEngine";
import type { EditableDocument } from "@/core/document/editableDocument";
import {
  caretAt,
  selection as makeSelection,
  type Selection,
} from "@/core/document/selectionModel";
import type { ShiftingEdit } from "@/core/text/shiftWarning";

/**
 * Typing into a dump.
 *
 * Ported from the editing half of upstream's `PaneViewModel`, and kept out of
 * the React component on purpose: it is a state machine with eight fields and
 * a dozen rules, every one of which is testable without a DOM.
 *
 * The rules it exists to hold:
 *
 * - **A byte is two nibbles and one undo step.** Typing `A` then `5` writes
 *   `0xA5` and undoes in one press, through an edit group.
 * - **A run of typing is one gesture.** Consecutive bytes share a series id, so
 *   a fast repeat of undo rolls the run back in one step while a deliberate one
 *   goes byte by byte. A pause longer than {@link SERIES_BREAK_MS}, a change of
 *   column, or a caret move starts a fresh series.
 * - **Typing into a selection consumes it**, byte by byte, and the shrinking
 *   remainder stays visible.
 * - **Insert mode never consumes a selection.** It drops it instead: a
 *   highlight left standing would name bytes that have since shifted right.
 * - **A selection has a fixed end and a moving one.** The anchor is the byte
 *   the caret was on when the selection started; extending moves the caret's
 *   end and leaves the anchor alone, so Shift+Right walks the right edge out
 *   and Shift+Left afterwards walks it back rather than re-anchoring.
 * - **The caret collapses to the moving edge.** An arrow with no Shift while a
 *   selection stands puts the caret on the byte the selection is *growing
 *   from* — its last byte when it was extended forward, its first when
 *   backward — and the move is that collapse, not a step.
 *
 * **Every edit is asynchronous here, and that is the divergence.** Upstream's
 * document writes synchronously, so a keystroke is finished before the next one
 * arrives. A `Blob` read is a promise, so two fast keystrokes can overlap — and
 * a mid-byte nibble that read its "old" byte before the previous keystroke
 * finished writing would compose the wrong value. Every operation goes through
 * one queue, in the order the keys were pressed.
 */

/**
 * Which column the typing is going into.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#HexInputRegion
 * @upstream-differs upstream's second case is `ascii`; here it is `text`, which
 * is the name the column header above it carries ("Decoded text")
 *
 * Neither edition writes the region out: upstream shows it only by where the
 * caret's bar sits, and the web does the same (see HexPane's readout row).
 */
export type InputRegion = "hex" | "text";

/**
 * How long a pause breaks a typing run, in milliseconds. Upstream's 0.7 s:
 * long enough that a slow typist's run stays one gesture, short enough that
 * coming back to the keyboard starts a new one.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.seriesBreakThreshold
 */
export const SERIES_BREAK_MS = 700;

/**
 * A repeat undo within this long of the last one takes back the rest of the
 * typing series in one step: the first press takes one byte, the quick second
 * the whole run behind it.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.fastUndoWindow
 */
export const FAST_UNDO_MS = 500;

export interface TypingControllerOptions {
  /**
   * For tests; defaults to the wall clock.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.clock
   */
  readonly now?: () => number;
  /** Announces what changed, so a comparison can update without re-scanning. */
  readonly onEdit?: (edit: DiffEdit) => void;
  /**
   * Asks the pane to bring an offset into view — centred when it landed off
   * screen if `centre` is so, and brought just inside the edge otherwise.
   * Typing into a selection made elsewhere writes at its start, which may be
   * nowhere near what is on screen — without this the first byte is typed
   * blind.
   */
  readonly onReveal?: (offset: number, centre: boolean) => void;
  /**
   * Asked once, before the first edit that shifts the file's offsets. Answering
   * no swallows the keystroke. Absent means no confirmation is wanted.
   *
   * The edit is handed over because the warning names it — which command is
   * shifting, where, and by how many bytes (§7.2), in the three sentences
   * upstream asks them with. This is the only place that knows.
   *
   * May answer asynchronously, because a real dialog does. That is safe here
   * and nowhere else: every edit already goes through one queue, so the
   * keystrokes behind this one wait rather than racing past it.
   */
  readonly confirmInsertShift?: (edit: ShiftingEdit) => boolean | Promise<boolean>;
}

/**
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexEditor
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexEditorDeleteForward
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexEditorDeleteBackward
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexEditorSelectAll
 * @upstream-differs typing lives in the document's TypingController, which the pane drives
 */
export class TypingController {
  /**
   * Where to scroll when typing starts at an offset that may be off screen.
   *
   * Settable rather than constructor-injected because the controller belongs to
   * the document — it holds a half-typed nibble and an open undo group, neither
   * of which should survive a component remounting — while the scrolling
   * belongs to whichever pane is showing that document.
   */
  revealHandler: ((offset: number, centre: boolean) => void) | undefined;

  private readonly doc: EditableDocument;
  private readonly now: () => number;
  private readonly options: TypingControllerOptions;

  /** 0 means the next digit is the high nibble, 1 the low one. */
  private nibbleIndex: 0 | 1 = 0;
  private insertMode = false;
  private region: InputRegion = "hex";

  /** The selection being consumed by overwrite typing, while one is. */
  private consuming: Selection | undefined;

  /**
   * The fixed end of an extended selection: the byte the caret was on when the
   * Shift+arrow (or the shift-click, or the drag) started. Kept while the
   * selection is extended, and dropped by any move that does not extend,
   * because the next extension starts a new selection rather than continuing
   * this one.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.selectionAnchor
   */
  private selectionAnchor: number | undefined;

  /**
   * The byte an insert-mode high nibble just created and whose low nibble is
   * still to come — the only state in which a `nibbleIndex` of 1 means "half a
   * byte" rather than "inside a byte".
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.pendingInsertOffset
   */
  private pendingInsertOffset: number | undefined;

  private groupOpen = false;
  private seriesOpen = false;
  private seriesCounter = 0;
  private lastTypedAt = Number.NEGATIVE_INFINITY;
  /**
   * When the last undo ran, for the fast-undo window; nothing until the first,
   * and nothing again after a redo.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.lastUndoTime
   */
  private lastUndoAt: number | undefined;
  private lastRegion: InputRegion | undefined;
  /**
   * Whether this file has been warned about shifting edits already. The
   * controller belongs to the document, so a new file starts unanswered, as
   * upstream's per-open reset leaves it.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hasWarnedInsertShift
   */
  private warnedAboutShift = false;

  /** Edits run in the order the keys were pressed — see the class comment. */
  private queue: Promise<void> = Promise.resolve();

  constructor(doc: EditableDocument, options: TypingControllerOptions = {}) {
    this.doc = doc;
    this.now = options.now ?? (() => Date.now());
    this.options = options;
  }

  // MARK: - Mode

  /**
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.isInsertMode
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexInsertMode
   */
  get isInsertMode(): boolean {
    return this.insertMode;
  }

  /** `INS` or `OVR`, as the pane's status shows it. */
  get modeLabel(): "INS" | "OVR" {
    return this.insertMode ? "INS" : "OVR";
  }

  /**
   * Which nibble the next hex digit fills — the caret's position inside a byte.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.nibble
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexCaretNibble
   */
  get nibble(): 0 | 1 {
    return this.nibbleIndex;
  }

  /**
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.inputRegion
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexInputRegion
   */
  get inputRegion(): InputRegion {
    return this.region;
  }

  /**
   * Whether the caret sits on a byte whose high nibble was just inserted in
   * insert mode and whose low nibble is still pending — a genuine half-typed
   * byte, as opposed to a mid-byte caret a click placed. The view draws the dim
   * `_` placeholder in the low-nibble slot only in this state (§7): a click
   * merely places the caret, it does not blank the byte.
   *
   * The comparison is what makes it a question rather than a flag: an offset
   * recorded earlier says nothing once the caret has moved off it, and moving
   * back onto it is a different gesture.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexHasPendingInsert
   * @upstream ByteRipperApp/Hex/HexView.swift#HexViewDataSource.hexHasPendingInsert
   */
  get hasPendingInsert(): boolean {
    return this.pendingInsertOffset === this.doc.selection.start;
  }

  setInsertMode(on: boolean): Promise<void> {
    if (this.insertMode === on) return Promise.resolve();
    this.insertMode = on;
    // A half-typed byte belongs to the mode it was started in.
    return this.breakRun();
  }

  /** @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.toggleInsertMode */
  toggleInsertMode(): Promise<void> {
    return this.setInsertMode(!this.insertMode);
  }

  /**
   * Moves the input to the other column. Breaks the run: the hex and text
   * columns are different gestures even when they land on the same byte.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.setInputRegion
   */
  setInputRegion(region: InputRegion): Promise<void> {
    if (this.region === region) return Promise.resolve();
    this.region = region;
    return this.breakRun();
  }

  /**
   * Ends the current run without flushing a half-typed byte's group — what a
   * caret move does. The next typed byte starts a fresh series.
   *
   * Moving off a half-typed byte detaches it: the inserted byte stays — now as
   * a committed undo step of its own, because the group closes above — and
   * Backspace no longer rolls it back from the new position. Undo does.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.breakTypingSeries
   */
  breakRun(): Promise<void> {
    return this.run(async () => {
      await this.endRun();
      this.dropHalfTypedByte();
    });
  }

  /**
   * A tool's write into the document, in its turn among the keystrokes: the half-typed byte before
   * it is a step of its own, and a write that lands leaves the pane as a fresh one is. `write`
   * answers why nothing was written, or nothing.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.applyToolWrites
   */
  async applyToolWrites(write: () => Promise<string | undefined>): Promise<string | undefined> {
    let problem: string | undefined;
    await this.run(async () => {
      await this.endRun();
      this.dropHalfTypedByte();
      problem = await write();
      if (problem === undefined) await this.resetEditingState();
    });
    return problem;
  }

  // MARK: - Caret and selection

  /**
   * The byte the caret logically occupies for reveal purposes: the *moving*
   * edge of the selection — its last byte when the selection was extended
   * forward, its first when it was extended backward. A bare caret is its own
   * edge. The pane keeps this byte on screen, so extending a selection follows
   * the edge being dragged rather than the fixed anchor.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexCaretRevealOffset
   */
  hexCaretRevealOffset(): number {
    const selection = this.doc.selection;
    // Typing over a selection consumes it from the start, one byte at a time,
    // so while that is running the byte worth keeping on screen is the one
    // about to be written — not the selection's far edge.
    if (this.consuming !== undefined) return this.consuming.start;
    if (selection.end <= selection.start) return selection.start;
    // Extended backward: the anchor is the selection's end and the first byte
    // is the one being dragged.
    if (this.selectionAnchor === selection.end) return selection.start;
    if (this.selectionAnchor === undefined) {
      // Installed wholesale rather than dragged out — a zone, a block, Select
      // All before its anchor is set: there is no moving edge, so the block's
      // start is the byte worth showing.
      return selection.start;
    }
    return selection.end - 1;
  }

  /**
   * Moves the caret to `offset`.
   *
   * `extendSelection` keeps the selection's fixed end where it is and moves the
   * other: the anchor is the selection's start when the move goes forward from
   * it and its end when the move goes backward. A move that does not extend
   * drops the anchor and leaves a bare caret.
   *
   * `centre` (default `true`) marks it a navigation command: the pane centres
   * the caret when it landed outside the viewport, and leaves the view put when
   * it is already on screen. Incremental callers — arrow keys, mouse, Home/End —
   * send `false` and get the minimum scroll that keeps the caret on screen.
   *
   * `scrolls: false` moves it without any scroll, for a caller that reveals it itself — a
   * difference step, whose reader's pane glides and whose other pane follows through the link.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.moveCaret
   */
  moveCaretTo(
    offset: number,
    extendSelection = false,
    centre = true,
    scrolls = true
  ): Promise<void> {
    return this.run(() => this.moveCaretInQueue(offset, extendSelection, centre, scrolls));
  }

  /**
   * Moves the caret by `delta` bytes — an arrow key's step.
   *
   * With a selection standing and no extension, the move is the collapse to its
   * active edge and nothing else: the caret lands on the byte the selection was
   * growing from, so the first arrow after a selection continues from where the
   * selection *ended* rather than stepping from the edge the arrow points at.
   *
   * `centre` (default `false`) is the callee's, not the step's: an arrow key
   * carries whether the caret was already off screen when it was pressed, so a
   * step that merely pushes the caret past an edge still follows it with the
   * minimum scroll while a press that finds it off screen brings it back to the
   * middle (§10.4).
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.moveCaret
   */
  moveCaretBy(delta: number, extendSelection = false, centre = false): Promise<void> {
    return this.run(() => this.stepCaretInQueue(delta, extendSelection, centre));
  }

  /**
   * A click in the dump: where in the file it landed, which nibble of the byte
   * the pointer was over, and which column it is now typing into.
   *
   * The nibble is set *after* the move, never before: moving the caret drops a
   * half-typed byte, and that drop is what zeroes the nibble — so a click's
   * nibble would be wiped by its own caret move if it were applied first. A
   * Shift-click extends the selection and leaves the nibble alone, exactly as
   * upstream: what is being extended is a selection, and the caret's nibble
   * within a byte is not what the gesture is about.
   *
   * The region is assigned rather than routed through `setInputRegion`, which
   * queues its work and would wait on the operation that is calling it. The
   * break that `setInputRegion` also does is not lost: the caret move above
   * already ended the run, which is the same reset a region switch wants —
   * a click is a gesture boundary whether or not the column changed.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.hexEditor(_:didClickAt:region:extendSelection:nibble:)
   */
  clickAt(
    offset: number,
    nibble: 0 | 1,
    region: InputRegion,
    extendSelection: boolean
  ): Promise<void> {
    return this.run(async () => {
      await this.moveCaretInQueue(offset, extendSelection, false);
      if (!extendSelection) this.nibbleIndex = nibble;
      this.region = region;
    });
  }

  /**
   * Selects the whole file, anchored at its start.
   *
   * Anchored at the start, so the selection reads as extended forward and its
   * active edge is the file's last byte — a following Shift+Left shortens it
   * from the end, the way a text editor's Select All behaves. Nothing is
   * revealed: everything is selected, so there is nothing to go and look at,
   * and dragging a large dump's viewport to its end would only cost the user
   * their place.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.selectAll
   */
  selectAll(): Promise<void> {
    return this.run(async () => {
      this.doc.setSelection(makeSelection(0, this.doc.size, this.doc.size));
      await this.resetEditingState();
      // Set after the reset, which clears the anchor.
      this.selectionAnchor = 0;
    });
  }

  /**
   * Installs a range wholesale — a zone from the minimap, a piece from the
   * segment form, a block from the dialog. No reveal: every caller is looking
   * at the range already, and each follows with its own scroll.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.setSelection
   */
  setSelection(start: number, end: number): Promise<void> {
    return this.run(async () => {
      this.doc.setSelection(makeSelection(start, end, this.doc.size));
      await this.resetEditingState();
    });
  }

  /**
   * Moves the caret, already inside the queue — so `moveCaretBy` and
   * `moveCaretTo` share one body rather than one queueing the other, which
   * would wait on the operation it was called from.
   */
  private async moveCaretInQueue(
    offset: number,
    extendSelection: boolean,
    centre: boolean,
    scrolls = true
  ): Promise<void> {
    // Caret movement ends the byte being typed: it breaks the typing series
    // *and* closes the nibble group, so a half-typed byte left behind is
    // recorded as its own undo step rather than glued to whatever is typed next
    // at a different offset.
    await this.endRun();
    const clamped = Math.min(Math.max(offset, 0), this.doc.size);
    const selection = this.doc.selection;
    if (extendSelection) {
      const anchor =
        this.selectionAnchor ?? (clamped >= selection.start ? selection.start : selection.end);
      this.selectionAnchor = anchor;
      this.doc.setSelection(makeSelection(anchor, clamped, this.doc.size));
    } else {
      this.selectionAnchor = undefined;
      this.doc.setSelection(caretAt(clamped, this.doc.size));
    }
    this.dropHalfTypedByte();
    if (scrolls) this.revealCaret(centre);
  }

  /** One step of a caret move, resolved where the caret actually is. */
  private async stepCaretInQueue(
    delta: number,
    extendSelection: boolean,
    centre: boolean
  ): Promise<void> {
    const selection = this.doc.selection;
    if (!extendSelection && selection.end > selection.start) {
      return this.moveCaretInQueue(this.hexCaretRevealOffset(), false, centre);
    }
    // The caret's live position is the selection's *moving* end, not its
    // normalized start: extending right keeps the left edge fixed while the end
    // moves, and extending left keeps the right edge fixed while the start
    // moves. Starting from `selection.start` in both directions froze a forward
    // extension at anchor + 1 — repeated Shift+Right went nowhere. A bare caret
    // has start == end, so either edge is fine.
    const current =
      extendSelection && this.selectionAnchor !== undefined && selection.end > selection.start
        ? this.selectionAnchor === selection.end
          ? selection.start
          : selection.end
        : selection.start;
    const target =
      delta >= 0 ? Math.min(this.doc.size, current + delta) : Math.max(0, current + delta);
    return this.moveCaretInQueue(target, extendSelection, centre);
  }

  /**
   * Asks the pane to bring the caret's own edge into view, `centre` selecting
   * how: centred when it landed outside the viewport, the minimum scroll that
   * keeps it on screen otherwise.
   */
  private revealCaret(centre: boolean): void {
    (this.options.onReveal ?? this.revealHandler)?.(this.hexCaretRevealOffset(), centre);
  }

  /** Closes the open undo group and the typing series. */
  private async endRun(): Promise<void> {
    await this.closeGroup();
    this.closeSeries();
  }

  /**
   * The half-typed byte a caret move drops. Moving off one detaches it: the
   * inserted byte stays — now as a committed undo step of its own, thanks to
   * the group closing above — and Backspace no longer rolls it back from the
   * new position. Undo does.
   */
  private dropHalfTypedByte(): void {
    this.nibbleIndex = 0;
    this.consuming = undefined;
    this.pendingInsertOffset = undefined;
  }

  /**
   * Back to the state a fresh pane is in: nothing half-typed, no nibble, the
   * hex column, no anchor. What installing a selection wholesale leaves behind.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.resetEditingState
   */
  private async resetEditingState(): Promise<void> {
    await this.endRun();
    this.dropHalfTypedByte();
    this.region = "hex";
    this.selectionAnchor = undefined;
  }

  /** Waits for every queued edit — for tests, and for saving. */
  settled(): Promise<void> {
    return this.queue;
  }

  // MARK: - Typing

  /**
   * One hex digit, 0–15.
   *
   * In overwrite mode the high nibble rewrites the byte's top half in place and
   * the low one its bottom half, then the caret advances. In insert mode the
   * *first* digit inserts a new byte with the high nibble set and the low one
   * empty — the tail shifts right — and the *second* fills that byte's low
   * nibble in place. Either way the pair is one undo step.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.typeHexNibble
   */
  typeHexDigit(digit: number): Promise<void> {
    if (!Number.isInteger(digit) || digit < 0 || digit > 15) return Promise.resolve();
    return this.run(async () => {
      // The warning names the caret's offset, as upstream's does — and it is
      // read before the region changes, because that is where the byte lands.
      if (!(await this.allowShift(insertAt(this.typingOffset())))) return;
      this.region = "hex";

      if (this.insertMode) {
        await (this.nibbleIndex === 0 ? this.insertHighNibble(digit) : this.fillLowNibble(digit));
        return;
      }

      if (this.nibbleIndex === 0) {
        this.prepareForTyping();
        this.ensureSeries("hex");
        const at = this.typingOffset();
        const old = (await this.byteAt(at)) ?? 0;
        await this.openGroup();
        await this.doc.overwrite(at, new Uint8Array([((digit << 4) | (old & 0x0f)) & 0xff]));
        this.nibbleIndex = 1;
        this.lastTypedAt = this.now();
        this.options.onEdit?.({ kind: "overwrite", start: at, end: at + 1 });
      } else {
        const at = this.typingOffset();
        const old = (await this.byteAt(at)) ?? 0;
        await this.doc.overwrite(at, new Uint8Array([((old & 0xf0) | digit) & 0xff]));
        this.nibbleIndex = 0;
        await this.closeGroup();
        this.advanceAfterByte();
        this.lastTypedAt = this.now();
        this.options.onEdit?.({ kind: "overwrite", start: at, end: at + 1 });
      }
    });
  }

  /**
   * One byte from the decoded-text column.
   *
   * The caller has already put the character through the decoding table, so
   * whatever arrives here is representable. A whole byte, so one undo step.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.typeASCII
   */
  typeByte(byte: number): Promise<void> {
    return this.run(async () => {
      if (!(await this.allowShift(insertAt(this.typingOffset())))) return;
      this.region = "text";
      await this.closeGroup();

      if (this.insertMode) {
        this.dropSelectionForInsert();
        this.ensureSeries("text");
        const at = this.typingOffset();
        await this.doc.insert(at, new Uint8Array([byte & 0xff]));
        this.nibbleIndex = 0;
        this.advanceAfterByte();
        this.lastTypedAt = this.now();
        this.options.onEdit?.({ kind: "insert", at, length: 1 });
        return;
      }

      this.prepareForTyping();
      this.ensureSeries("text");
      const at = this.typingOffset();
      await this.doc.overwrite(at, new Uint8Array([byte & 0xff]));
      this.nibbleIndex = 0;
      this.advanceAfterByte();
      this.lastTypedAt = this.now();
      this.options.onEdit?.({ kind: "overwrite", start: at, end: at + 1 });
    });
  }

  // MARK: - Undo and redo

  /**
   * Undo, through the same queue as typing.
   *
   * Through the queue because an undo racing a keystroke would apply to a
   * document the keystroke had not finished changing. And here rather than on
   * the document because *this* is where the comparison is told what moved: an
   * undo changes bytes exactly as an edit does, and a comparison that only
   * heard about the forward direction would drift the moment anyone pressed
   * Cmd+Z.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.undo
   */
  undo(batch = false): Promise<void> {
    return this.run(async () => {
      await this.closeGroup();
      this.closeSeries();
      this.nibbleIndex = 0;
      this.consuming = undefined;

      // The fast-undo window: a repeat press within FAST_UNDO_MS of the last
      // asks the history for the rest of the series in one step — whether that
      // happens is the history's to decide, by what the last undo took.
      const now = this.now();
      const fast = batch || (this.lastUndoAt !== undefined && now - this.lastUndoAt < FAST_UNDO_MS);
      this.lastUndoAt = now;

      const applied = await this.doc.undo(fast);
      if (applied === undefined) return;
      const edit = netDiffEdit(applied);
      if (edit !== undefined) this.options.onEdit?.(edit);
    });
  }

  /** @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.redo */
  redo(): Promise<void> {
    return this.run(async () => {
      await this.closeGroup();
      this.closeSeries();
      this.nibbleIndex = 0;
      this.consuming = undefined;
      // A redo followed quickly by an undo is not a repeat undo.
      this.lastUndoAt = undefined;

      const applied = await this.doc.redo();
      if (applied === undefined) return;
      const edit = netDiffEdit(applied);
      if (edit !== undefined) this.options.onEdit?.(edit);
    });
  }

  // MARK: - Whole-range operations

  /**
   * Pastes bytes at the caret, or over the selection.
   *
   * In overwrite mode they replace what is there and the file keeps its length;
   * in insert mode they go in and the tail shifts. Either way it is one undo
   * step, because it was one gesture.
   *
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.paste
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.pasteWrite
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.pasteInsert
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.pasteWrite
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.pasteInsert
   */
  pasteBytes(bytes: Uint8Array, insert?: boolean): Promise<void> {
    if (bytes.length === 0) return Promise.resolve();
    return this.run(async () => {
      // `insert` names the command — Paste Insert inserts, Paste overwrites — and with
      // none the mode decides, so a paste into an insert-mode pane is upstream's Paste Insert.
      // Either way the warning counts the bytes going in.
      const inserting = insert ?? this.insertMode;
      const edit = { kind: "paste", at: this.doc.selection.start, count: bytes.length } as const;
      if (inserting && !(await this.confirmShiftOnce(edit))) return;
      await this.closeGroup();
      this.closeSeries();
      this.nibbleIndex = 0;
      this.consuming = undefined;

      const selection = this.doc.selection;
      const at = selection.start;

      if (inserting) {
        // A selection in insert mode is replaced: pasting over a highlighted
        // span is what the highlight is for, and leaving it would be the only
        // operation in the app that ignored it.
        if (selection.end > selection.start) {
          this.doc.beginEditGroup();
          await this.doc.delete(selection.start, selection.end);
          await this.doc.insert(at, bytes);
          await this.doc.endEditGroup();
        } else {
          await this.doc.insert(at, bytes);
        }
        this.options.onEdit?.({ kind: "insert", at, length: bytes.length });
      } else {
        // Paste writes the clipboard's bytes from the selection's start, over whatever is there,
        // and never shifts the file: a selection says where, not how much. A paste running past
        // the end grows the file, as typing there does.
        // @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.pasteWrite
        await this.doc.overwrite(at, bytes);
        this.options.onEdit?.({ kind: "overwrite", start: at, end: at + bytes.length });
      }

      this.doc.setSelection(caretAt(at + bytes.length, this.doc.size));
      this.doc.noteSelectionAfterEdit();
    });
  }

  /**
   * Fills the selection by repeating a pattern across it — the Fill dialog.
   *
   * The caret is left at the range's start rather than its end: a fill is an
   * act on a region, and coming back to the start is how you look at what you
   * just did.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.fillSelection
   */
  fillSelection(pattern: Uint8Array): Promise<void> {
    if (pattern.length === 0) return Promise.resolve();
    return this.run(async () => {
      await this.closeGroup();
      this.closeSeries();
      this.nibbleIndex = 0;
      this.consuming = undefined;

      const { start, end } = this.doc.selection;
      const range =
        end > start ? { start, end } : { start, end: Math.min(start + 1, this.doc.size) };
      if (range.end <= range.start) return;

      await this.doc.fill(pattern, range.start, range.end, range.start);
      this.doc.setSelection(makeSelection(range.start, range.end, this.doc.size));
      this.doc.noteSelectionAfterEdit();
      this.options.onEdit?.({ kind: "overwrite", start: range.start, end: range.end });
    });
  }

  /**
   * Removes the selection and shifts the tail left, whatever the mode.
   *
   * Distinct from Delete, which only removes bytes in insert mode: this is the
   * explicit command, so it does what it says and asks first.
   *
   * With no selection it does nothing, unless `atCaret` names the byte to take
   * instead: Edit ▸ Delete Bytes… takes the byte at the caret, as upstream's does,
   * and a PC keyboard's Backspace under a profile that gives Del to Delete Bytes
   * takes the byte before it.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.deleteBytes
   * @upstream ByteRipperApp/Window/SurfaceCommands.swift#SurfaceCommands.deleteSelectionOrCaret
   */
  deleteBytes(atCaret?: "forward" | "backward"): Promise<void> {
    return this.run(async () => {
      const range =
        this.doc.selection.end > this.doc.selection.start || atCaret === undefined
          ? this.doc.selection
          : this.deletionRange(atCaret === "forward");
      if (range === undefined) return;
      const { start, end } = range;
      if (end <= start) return;
      // Upstream asks this one whatever the mode — a delete moves the tail left
      // in both — and its warning counts the bytes leaving.
      if (!(await this.confirmShiftOnce({ kind: "delete", at: start, count: end - start }))) {
        return;
      }

      await this.closeGroup();
      this.closeSeries();
      this.nibbleIndex = 0;
      this.consuming = undefined;

      await this.doc.delete(start, end);
      this.doc.setSelection(caretAt(start, this.doc.size));
      this.doc.noteSelectionAfterEdit();
      this.options.onEdit?.({ kind: "delete", start, end });
    });
  }

  // MARK: - Delete and backspace

  /**
   * Delete. In overwrite mode it fills the selection — or the byte at the caret
   * — with `0x00`, because a file has no gaps. In insert mode it removes those
   * bytes and shifts the tail left.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.deleteForward
   */
  deleteForward(): Promise<void> {
    return this.deleting(true);
  }

  /**
   * Backspace: the same, one byte earlier when there is no selection.
   *
   * With one exception, and it comes first because it is not a delete at all: a
   * half-typed insert-mode byte is rolled back rather than removed from a file
   * that never should have grown.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.deleteBackward
   */
  deleteBackward(): Promise<void> {
    // Insert mode, caret on a half-typed byte (high nibble just inserted, low
    // nibble still pending): Backspace rolls the first nibble back. It is not
    // put through the confirmation the rest of the mode goes through — this
    // takes back the user's own keystroke, and shifts nothing that was not just
    // shifted by it.
    if (this.insertMode && this.nibbleIndex === 1 && this.hasPendingInsert) {
      return this.rollbackPendingInsert();
    }
    return this.deleting(false);
  }

  private deleting(forward: boolean): Promise<void> {
    return this.run(async () => {
      // The warning names the range the delete will use, so the range is read
      // first: it is a read of the selection, and closing the group below does
      // not move the caret. Nothing to remove is nothing to warn about — but
      // what an open group left standing still has to be closed, so that case
      // closes it and stops, exactly as it did when the warning came first.
      const range = this.deletionRange(forward);
      if (range === undefined) {
        await this.closeGroup();
        this.closeSeries();
        return;
      }
      if (
        !(await this.allowShift({
          kind: "delete",
          at: range.start,
          count: range.end - range.start,
        }))
      ) {
        return;
      }
      await this.closeGroup();
      this.closeSeries();

      if (this.insertMode) {
        await this.doc.delete(range.start, range.end);
        this.doc.setSelection(caretAt(range.start, this.doc.size));
        this.pendingInsertOffset = undefined;
        this.options.onEdit?.({ kind: "delete", start: range.start, end: range.end });
      } else {
        await this.doc.fillZero(range.start, range.end, range.start);
        this.doc.setSelection(caretAt(range.start, this.doc.size));
        this.options.onEdit?.({ kind: "overwrite", start: range.start, end: range.end });
      }
      this.doc.noteSelectionAfterEdit();
      this.nibbleIndex = 0;
      this.consuming = undefined;
    });
  }

  /**
   * Rolls back a half-typed insert-mode byte — Backspace on the pending first
   * nibble. The high-nibble insert is reverted (the byte disappears and the
   * tail shifts left) and the open edit group is cancelled, so nothing lands on
   * the undo stack: as if the first nibble had never been entered, which is
   * what the user asked for and not something they should have to undo twice.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.rollbackPendingInsert
   */
  private rollbackPendingInsert(): Promise<void> {
    return this.run(async () => {
      const offset = this.doc.selection.start;
      const cancelled = await this.doc.cancelEditGroup();
      // The document has closed the group; this has to agree, or the next
      // `openGroup` skips `beginEditGroup` (it still thinks a group is open)
      // and the following `closeGroup` takes the document's group depth below
      // zero — after which no byte's two nibbles ever coalesce again.
      this.groupOpen = false;
      this.pendingInsertOffset = undefined;
      this.nibbleIndex = 0;
      // Another window's tool closed the group before its own step: the byte is a step already,
      // Undo's to take back, as one left by a caret move is.
      if (!cancelled) return;
      this.options.onEdit?.({ kind: "delete", start: offset, end: offset + 1 });
    });
  }

  /** What Delete or Backspace acts on: the selection, or one byte. */
  private deletionRange(forward: boolean): { start: number; end: number } | undefined {
    const selection = this.doc.selection;
    if (selection.end > selection.start) return { start: selection.start, end: selection.end };

    const caret = selection.start;
    if (forward) {
      return caret < this.doc.size ? { start: caret, end: caret + 1 } : undefined;
    }
    return caret > 0 ? { start: caret - 1, end: caret } : undefined;
  }

  // MARK: - Internals

  /** One queue, so keystrokes land in the order they were pressed. */
  private run(operation: () => Promise<void>): Promise<void> {
    const next = this.queue.then(operation, operation);
    // A failed edit must not poison the queue for every keystroke after it.
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * The one-time warning before an edit that shifts every offset after it.
   * Answering no swallows the keystroke.
   *
   * Only insert mode asks here: overwrite mode writes in place and moves
   * nothing, so its edits are handed the answer upstream hands them. The
   * commands that shift whatever the mode ask {@link confirmShiftOnce} directly.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.confirmFirstInsertModeEdit
   */
  private async allowShift(edit: ShiftingEdit): Promise<boolean> {
    if (!this.insertMode) return true;
    return await this.confirmShiftOnce(edit);
  }

  /**
   * The warning itself, for the commands that shift whatever the mode.
   *
   * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.confirmFirstInsertModeEdit
   * @upstream-differs one answer per open file covers every shifting edit, where upstream asks only the
   * insert-mode one once and puts a fresh Paste Insert / Delete Bytes alert in front of every
   * later one; the dialog's "Do not ask again" and Settings ▸ Editing are the way out of both, and
   * a second dialog about a second range is what teaches people to dismiss it unread
   */
  private async confirmShiftOnce(edit: ShiftingEdit): Promise<boolean> {
    if (this.warnedAboutShift) return true;
    const confirm = this.options.confirmInsertShift;
    if (confirm === undefined) return true;
    if (!(await confirm(edit))) return false;
    this.warnedAboutShift = true;
    return true;
  }

  /** High nibble in insert mode: a new byte, low half empty, tail shifted. */
  private async insertHighNibble(digit: number): Promise<void> {
    this.dropSelectionForInsert();
    this.ensureSeries("hex");
    const at = this.typingOffset();
    await this.openGroup();
    await this.doc.insert(at, new Uint8Array([(digit << 4) & 0xff]));
    // `insert` leaves the caret on the new byte, so the next digit fills it.
    this.nibbleIndex = 1;
    this.pendingInsertOffset = at;
    this.lastTypedAt = this.now();
    this.options.onEdit?.({ kind: "insert", at, length: 1 });
  }

  /**
   * Low nibble in insert mode: an overwrite of the byte just inserted.
   */
  private async fillLowNibble(digit: number): Promise<void> {
    const at = this.typingOffset();
    const old = (await this.byteAt(at)) ?? 0;
    await this.doc.overwrite(at, new Uint8Array([((old & 0xf0) | digit) & 0xff]));
    this.nibbleIndex = 0;
    this.pendingInsertOffset = undefined;
    await this.closeGroup();
    this.advanceAfterByte();
    this.lastTypedAt = this.now();
    this.options.onEdit?.({ kind: "overwrite", start: at, end: at + 1 });
  }

  /**
   * Starts consuming a selection, if one is standing and typing has not already
   * begun to eat it.
   */
  private prepareForTyping(): void {
    if (this.consuming !== undefined) return;
    const selection = this.doc.selection;
    if (selection.end <= selection.start) return;

    this.consuming = selection;
    this.nibbleIndex = 0;
    // Centred when it is off screen, left alone when it is already visible: the
    // bytes land at the selection's start, which after Select All or any
    // selection scrolled away from can be nowhere near what the view is showing.
    (this.options.onReveal ?? this.revealHandler)?.(selection.start, true);
  }

  /**
   * Collapses a selection before an insert-mode byte lands.
   *
   * Insert mode does not consume a selection the way overwrite typing does, and
   * one left standing would go on highlighting a span whose bytes have since
   * shifted right — naming bytes the user never selected.
   */
  private dropSelectionForInsert(): void {
    this.consuming = undefined;
    const selection = this.doc.selection;
    if (selection.end <= selection.start) return;
    this.doc.setSelection(caretAt(selection.start, this.doc.size));
  }

  /** Where the next byte lands: the selection being eaten, or the caret. */
  private typingOffset(): number {
    return this.consuming?.start ?? this.doc.selection.start;
  }

  private async byteAt(offset: number): Promise<number | undefined> {
    if (offset >= this.doc.size) return undefined;
    return (await this.doc.read(offset, 1))[0];
  }

  private async openGroup(): Promise<void> {
    if (this.groupOpen) return;
    this.doc.beginEditGroup();
    this.groupOpen = true;
    await Promise.resolve();
  }

  private async closeGroup(): Promise<void> {
    if (!this.groupOpen) return;
    this.groupOpen = false;
    await this.doc.endEditGroup();
  }

  /**
   * Opens or continues the series the next byte belongs to. A pause, or a
   * change of column, starts a new one.
   */
  private ensureSeries(region: InputRegion): void {
    const now = this.now();
    if (
      !this.seriesOpen ||
      now - this.lastTypedAt > SERIES_BREAK_MS ||
      this.lastRegion !== region
    ) {
      this.doc.endSeries();
      this.seriesCounter++;
      this.doc.beginSeries(this.seriesCounter);
      this.seriesOpen = true;
    }
    this.lastRegion = region;
    this.lastTypedAt = now;
  }

  private closeSeries(): void {
    if (!this.seriesOpen) return;
    this.doc.endSeries();
    this.seriesOpen = false;
    this.lastRegion = undefined;
  }

  /** After a complete byte: through a consuming selection, or past the caret. */
  private advanceAfterByte(): void {
    const consuming = this.consuming;
    if (consuming !== undefined) {
      const next = consuming.start + 1;
      if (next < consuming.end) {
        this.consuming = makeSelection(next, consuming.end, this.doc.size);
        this.doc.setSelection(this.consuming);
      } else {
        this.consuming = undefined;
        this.doc.setSelection(caretAt(next, this.doc.size));
      }
    } else {
      this.doc.setSelection(caretAt(this.doc.selection.start + 1, this.doc.size));
    }
    this.doc.noteSelectionAfterEdit();
  }
}

/**
 * What an insert-mode keystroke asks about: one byte going in at the caret,
 * which is the offset upstream's sentence for it names. Whether the byte is a
 * hex digit's high nibble or a character from the decoded column makes no
 * difference to the warning — both are the same edit, one byte wide.
 *
 * @upstream ByteRipperApp/Pane/PaneViewModel.swift#PaneViewModel.confirmFirstInsertModeEdit
 */
function insertAt(at: number): ShiftingEdit {
  return { kind: "insert", at, count: 1 };
}
