/**
 * The blocks of a page, drawn.
 *
 * A page is a list of values the parser produced, so this is a `switch` and
 * nothing more: no Markdown at render time, no HTML from a content file, and
 * no way for a page to reach past the four inline forms it is allowed.
 *
 * @upstream Packages/HelpUI/Sources/HelpUI/HelpText.swift#HelpText
 * @upstream-differs upstream builds one `NSAttributedString` per page, with the
 * fonts and the paragraph styles in code; a browser has elements and a
 * stylesheet, so a block is an element and every rule about how it looks is in
 * `app.css`
 */

import type { HelpLink } from "@/core/help/helpIds";
import { linkKey } from "@/core/help/helpIds";
import { spellHelpKey } from "@/core/help/helpKeys";
import type { HelpBlock, HelpSpan } from "@/core/help/helpMarkup";
import { helpKeyRun } from "@/state/keyboardShortcuts";
import { detectKeyboardPlatform } from "@/ui/pane/hexKeys";

/**
 * A chord the page names, as the reader's keyboard spells it under the chosen profile. A command
 * the profile gives no key is named by its place in the menus, in bold as the help names a menu
 * item — never drawn as keys.
 *
 * @web-only the shape of {@link helpKeyRun}'s two answers
 */
export function HelpKey({ command }: { readonly command: string }) {
  const run = helpKeyRun(command);
  if (run?.form === "path") return <strong>{run.text}</strong>;
  return (
    <kbd className="help-key">{run?.text ?? spellHelpKey(command, detectKeyboardPlatform())}</kbd>
  );
}

/**
 * One run of text.
 *
 * @upstream Packages/HelpUI/Sources/HelpUI/HelpText.swift#HelpText.render
 */
function Span({
  span,
  onFollow,
}: {
  readonly span: HelpSpan;
  readonly onFollow: (link: HelpLink) => void;
}) {
  switch (span.kind) {
    case "text":
      return <>{span.text}</>;
    // A bold span holds a run of the other forms, so the walk is a descent:
    // a bolded link keeps its link, only the weight changes. The weight is
    // the element's own — there is no font to ask for a heavier one.
    case "strong":
      return (
        <strong>
          <Spans spans={span.spans} onFollow={onFollow} />
        </strong>
      );
    case "code":
      return <code className="help-code">{span.text}</code>;
    // A chord reads as the reader's keyboard spells it: the page wrote the
    // command, and this is the one place the spelling is decided — so `Ctrl+F`
    // on a Windows bench and `⌘F` on a Mac come from the same page.
    case "key":
      return <HelpKey command={span.command} />;
    case "link":
      return (
        <button type="button" className="help-link" onClick={() => onFollow(span.link)}>
          {span.text}
        </button>
      );
    // A link out of the book is an anchor, which is the one span here that
    // leaves the app: the browser opens it, in a tab of its own so the reader
    // does not lose the dump they were reading. `noreferrer` because a page
    // cited as a source has no business being told where the reader came from.
    case "web":
      return (
        <a className="help-link" href={span.url} target="_blank" rel="noreferrer">
          {span.text}
        </a>
      );
  }
}

/** A run of spans, keyed by where each sits in the line. */
function Spans({
  spans,
  onFollow,
}: {
  readonly spans: readonly HelpSpan[];
  readonly onFollow: (link: HelpLink) => void;
}) {
  return (
    <>
      {spans.map((span, index) => (
        <Span
          // The line is a value that only changes when the page does, so its
          // index is a stable key — and two identical words in one sentence
          // are not the same run.
          // biome-ignore lint/suspicious/noArrayIndexKey: the position in the line is the identity
          key={`${span.kind}:${index}`}
          span={span}
          onFollow={onFollow}
        />
      ))}
    </>
  );
}

/**
 * One block of a page.
 *
 * @upstream Packages/HelpUI/Sources/HelpUI/HelpText.swift#HelpText.render
 */
function Block({
  block,
  onFollow,
}: {
  readonly block: HelpBlock;
  readonly onFollow: (link: HelpLink) => void;
}) {
  switch (block.kind) {
    case "heading":
      return <h3 className="help-heading">{block.text}</h3>;
    case "paragraph":
      return (
        <p className="help-paragraph">
          <Spans spans={block.spans} onFollow={onFollow} />
        </p>
      );
    case "bullets":
      return (
        <ul className="help-bullets">
          {block.items.map((item, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: an item's place in the list is its identity
            <li key={at}>
              <Spans spans={item} onFollow={onFollow} />
            </li>
          ))}
        </ul>
      );
    case "steps":
      // Numbered by the list, never by the file: a step inserted in the middle
      // of a translated page cannot then be misnumbered.
      return (
        <ol className="help-steps">
          {block.items.map((item, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: an item's place in the list is its identity
            <li key={at}>
              <Spans spans={item} onFollow={onFollow} />
            </li>
          ))}
        </ol>
      );
    case "caution":
      return (
        <p className="help-caution" role="note">
          <Spans spans={block.spans} onFollow={onFollow} />
        </p>
      );
  }
}

/**
 * A page's body.
 *
 * @upstream Packages/HelpUI/Sources/HelpUI/HelpBodyView.swift#HelpBodyView
 */
export function HelpBlocks({
  blocks,
  onFollow,
}: {
  readonly blocks: readonly HelpBlock[];
  readonly onFollow: (link: HelpLink) => void;
}) {
  return (
    <>
      {blocks.map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a block's place in the page is its identity
        <Block key={`${block.kind}:${index}`} block={block} onFollow={onFollow} />
      ))}
    </>
  );
}

/** A link's key, for a list that shows several of them. */
export const helpLinkKey = linkKey;
