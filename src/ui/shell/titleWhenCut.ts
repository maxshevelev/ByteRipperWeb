/**
 * A name's tooltip only while its element cuts it short: one that repeats a name shown whole says
 * nothing. A callback ref; the width is measured as the pointer comes, since it follows the window's.
 *
 * @web-only a browser's `title` has no rule for this; AppKit shows a truncated cell's expansion
 *   tooltip only when the text does not fit
 */
export function titleWhenCut(
  full: string
): (element: HTMLElement | null) => (() => void) | undefined {
  return (element) => {
    if (element === null) return undefined;
    const measure = () => {
      element.title = element.scrollWidth > element.clientWidth ? full : "";
    };
    element.addEventListener("mouseenter", measure);
    return () => element.removeEventListener("mouseenter", measure);
  };
}
