/**
 * The two signs of taking something out of a panel — as text, and as a
 * picture — drawn once.
 *
 * Each is worn twice: on the button that does the copy, and on the plate over
 * the window that confirms it. One drawing for both is what keeps the plate
 * recognisably about the control that was clicked; two copies of the paths
 * would come to differ.
 *
 * Shapes only, in a 16-unit box: the `<svg>` around them sets the size, the
 * stroke and the colour, which differ between a button and a plate.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolViewController.swift#MEAToolViewController.copySummaryGlyph
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolViewController.swift#MEAToolViewController.copyScreenshotGlyph
 * @upstream-differs drawn shapes, where upstream names the SF Symbols `doc.on.doc` and `camera`
 */

/** `doc.on.doc`: a page over a page. */
export function CopyDocumentShapes() {
  return (
    <>
      <rect x="5.5" y="5.5" width="8" height="9" rx="1.5" />
      <path d="M3.5 10.5h-.5a1.5 1.5 0 0 1-1.5-1.5V3a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 9.5 3v.5" />
    </>
  );
}

/**
 * `eraser`: what Clear ME's confirmation wears. Taken off the system symbol's own outline, its
 * line and its place in the box included, so the plate has upstream's picture.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolViewController.swift#MEAToolViewController.cleanGlyph
 */
export function EraserShapes() {
  return (
    <>
      <path
        strokeWidth="1.27"
        d="M8.94 1.22A1.17 1.17 0 0 1 10.59 1.22L14.81 5.44A1.17 1.17 0 0 1 14.81 7.09L7.27 14.63A1.80 1.80 0 0 1 4.73 14.63L1.41 11.31A1.80 1.80 0 0 1 1.41 8.76z"
      />
      <path strokeWidth="1.08" strokeLinecap="butt" d="M2.65 7.52L8.52 13.38" />
    </>
  );
}

/**
 * `lock.open`: what Unlock FD's confirmation wears.
 *
 * @upstream Modules/MEATool/Sources/MEAToolUI/MEAToolViewController.swift#MEAToolViewController.unlockGlyph
 */
export function OpenLockShapes() {
  return (
    <>
      <rect x="1.8" y="7.2" width="8.8" height="7" rx="1.3" />
      <path d="M8.2 7.2V4.6a2.8 2.8 0 0 1 5.6 0v1.5" />
    </>
  );
}

/** `camera`. */
export function CameraShapes() {
  return (
    <>
      <path d="M1.5 5.5A1.5 1.5 0 0 1 3 4h1.8l1.2-1.8h4l1.2 1.8H13a1.5 1.5 0 0 1 1.5 1.5v6.5A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12z" />
      <circle cx="8" cy="8.5" r="2.6" />
    </>
  );
}
