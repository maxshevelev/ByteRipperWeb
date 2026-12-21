import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { CodeNavigatorIcon } from "@/ui/code/codeNavigatorMarks";
import { CodeReviewReadinessBar, type ReadinessSegment } from "@/ui/code/codeReviewReadiness";

/**
 * The strip drawn: the segments side by side, square, inside the strip's rounded ends, their
 * widths following the width the band has.
 *
 * @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.draw
 * @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.layout
 * @upstream Packages/CodeView/Sources/CodeView/CodeReviewReadinessBar.swift#CodeReviewReadinessBar.segmentWidths
 * @upstream-differs the group's mark's colour is a theme variable (`--nav-color-…`), the strip
 * a row of boxes rather than a drawing
 */
// help: panel.code.readiness
export function ReadinessStrip({ segments }: { readonly segments: readonly ReadinessSegment[] }) {
  const band = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = band.current;
    if (element === null) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const widths = CodeReviewReadinessBar.widths(
    segments.map((segment) => segment.count),
    width
  );
  return (
    <div
      ref={band}
      className="code-readiness"
      role="img"
      aria-label={CodeReviewReadinessBar.words(segments)}
      style={
        {
          "--readiness-strip": `${CodeReviewReadinessBar.stripHeight}px`,
          "--readiness-padding": `${CodeReviewReadinessBar.padding}px`,
        } as CSSProperties
      }
    >
      {segments.length === 0 ? null : (
        <div className="code-readiness-strip">
          {segments.map((segment, at) => {
            const each = widths[at] ?? 0;
            return each > 0 ? (
              <span
                key={segment.group}
                data-group={segment.group}
                style={{
                  width: `${each}px`,
                  background: `var(--nav-color-${CodeNavigatorIcon.group(segment.group).color})`,
                }}
              />
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}
