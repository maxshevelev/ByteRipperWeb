/**
 * Whether a press landed on text this application lets the reader select — a
 * value a detail shows, an ME summary's, a dialog's preview.
 *
 * Asked of the computed style rather than listed, so `user-select` in `app.css`
 * stays the only place that says where selecting text is the point. A place to
 * type is not one of them: a field brings its own editing behaviour — its own
 * menu, its own selection — and a rule written for a value would take both.
 */
export function selectableText(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest("input, textarea, select, [contenteditable]") !== null) return false;
  const style = window.getComputedStyle(target);
  // Both names are read: WebKit is not known to carry the unprefixed one on the
  // computed style in every version this runs in.
  return style.userSelect === "text" || style.webkitUserSelect === "text";
}

/**
 * Keeps the keyboard where it was when a click lands on something that has
 * nowhere to type.
 *
 * A toolbar button, a pane header, a divider: pressing one moves the focus to
 * it, and from there every shortcut the pane owns — undo, select all, step
 * through differences — stops working, with nothing on screen to say why. The
 * fix is the one toolbars have always used: refuse the focus on mousedown.
 * The click still fires, and Tab still reaches the button, so nothing is lost
 * but the focus theft.
 *
 * Anything that can actually be typed into keeps its focus, and so does the
 * commands menu, which drives itself with the arrow keys.
 *
 * So does text the reader is meant to be able to select. Cancelling the
 * default cancels the whole gesture, not just the focus: a press on a detail
 * value was left dragging out nothing at all, in every Chromium and WebKit
 * build checked — `selectstart` never fired and the clipboard got an empty
 * string, while `user-select` still computed to `text` and a script-made
 * selection still copied, which is what kept it hidden. So a selectable
 * surface is let through, and pays the price upstream pays for the same
 * arrangement: it takes the keyboard, and the dump has it back on the next
 * click in the dump.
 *
 * What counts as selectable is asked of the computed style rather than
 * listed here, so the one place that says where selecting text is the point
 * — `user-select` in `app.css` — stays the only place that says it.
 *
 * @web-only AppKit gives the first responder to a view that accepts it, and a press on anything
 * else leaves it where it was; a page focuses whatever it can on a press, so this says which
 * presses keep the keyboard and which surface takes it
 */
export function keepKeyboardOnPress(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest("input, textarea, select, [contenteditable], .menu-popup") !== null) {
    return;
  }
  // The dump itself takes the keyboard on a click — that is how a pane is
  // chosen, and its own handler asks for the focus.
  if (target.closest(".hex-scroller") !== null) return;
  if (selectableText(target)) return;
  // A press on what is carried by dragging — a pane's header, a panel's pill — starts a drag
  // only while its default stands: a cancelled press is a cancelled drag, which is how a
  // pane's header came to carry nothing at all. So it is let through, and the focus it takes
  // is handed back to what had it once the press is over.
  if (target.closest('[draggable="true"]') !== null) {
    // A pane's own header makes that pane the active one: its dump takes the focus, not the
    // dump that had it, which would take the pane back from it.
    const pane = target.closest(".hex-pane");
    const own = pane?.querySelector<HTMLElement>(".hex-scroller");
    const had = own ?? document.activeElement;
    setTimeout(() => {
      if (had instanceof HTMLElement && document.activeElement !== had) {
        had.focus({ preventScroll: true });
      }
    }, 0);
    return;
  }
  event.preventDefault();
  // A tree, a table or a list keeps the focus a click would have given it: its rows are
  // what the arrows move, and with the focus left where it was they went to the dump's
  // caret, or scrolled the list under the pointer — a tool's tree, the code navigator's
  // lists, the ASM listing of a Code panel. So does the Annotations cards' list, whose
  // Delete, Select All and Undo are the cards' own.
  const list = target.closest('[role="tree"], [role="grid"], [role="listbox"], .notes-cards');
  if (list instanceof HTMLElement && list.tabIndex >= 0) list.focus({ preventScroll: true });
}

/** Puts the rule on the page; answers what takes it off. */
export function installPressFocus(): () => void {
  window.addEventListener("mousedown", keepKeyboardOnPress);
  return () => window.removeEventListener("mousedown", keepKeyboardOnPress);
}
