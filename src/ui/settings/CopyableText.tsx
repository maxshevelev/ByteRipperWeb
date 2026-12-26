import { useEffect, useRef, useState } from "react";
import { L } from "@/core/localization/localization";
import { SystemSymbol } from "@/ui/shell/SystemSymbol";

/** How long the check mark says it was copied before the copy sign comes back. */
const COPIED_FOR_MS = 1500;

/**
 * A command or a configuration the person copies into another program: the whole text in a
 * monospaced box, wrapped so none of it is hidden, and a copy button in its corner.
 *
 * The text is selectable text rather than a scrolled field: what is copied is all on screen, and
 * part of it can still be selected by hand. The button's check mark, for a moment, says it was
 * copied, where the person is looking.
 *
 * @upstream ByteRipperApp/Settings/CopyableTextView.swift#CopyableTextView
 * @upstream ByteRipperApp/Settings/CopyableTextView.swift#CopyableTextView.field
 * @upstream ByteRipperApp/Settings/CopyableTextView.swift#CopyableTextView.button
 * @upstream ByteRipperApp/Settings/CopyableTextView.swift#CopyableTextView.restore
 * @upstream ByteRipperApp/Settings/CopyableTextView.swift#CopyableTextView.copyHelp
 * @upstream ByteRipperApp/Settings/CopyableTextView.swift#CopyableTextView.text
 * @upstream ByteRipperApp/Settings/CopyableTextView.swift#CopyableTextView.init
 * @upstream ByteRipperApp/Settings/CopyableTextView.swift#CopyableTextView.copyText
 * @upstream ByteRipperApp/Settings/CopyableTextView.swift#CopyableTextView.symbol
 * @upstream-differs the box, its wrapping and its colours are CSS (`.copyable-text`), which follows
 *   the theme by itself
 */
export function CopyableText({
  text,
  copyHelp,
  label,
}: {
  readonly text: string;
  /** The button's words: what it puts on the clipboard. */
  readonly copyHelp: string;
  /** What the text is, under the pointer and to a screen reader. */
  readonly label?: string;
}) {
  const [copied, setCopied] = useState(false);
  const restore = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(restore.current), []);
  const name = copied ? L("Copied") : copyHelp;
  return (
    <fieldset className="copyable-text" aria-label={label}>
      <code className="copyable-text-body" title={label}>
        {text}
      </code>
      <button
        type="button"
        className="copyable-text-button"
        title={name}
        aria-label={name}
        onClick={() => {
          // A refused clipboard leaves the icon as it was: nothing was copied.
          navigator.clipboard
            ?.writeText(text)
            .then(() => {
              clearTimeout(restore.current);
              setCopied(true);
              restore.current = setTimeout(() => setCopied(false), COPIED_FOR_MS);
            })
            .catch(() => {});
        }}
      >
        {copied ? (
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 8.5l3.2 3.2L13 4.5" />
          </svg>
        ) : (
          <SystemSymbol name="doc.on.doc" pointSize={12} />
        )}
      </button>
    </fieldset>
  );
}
