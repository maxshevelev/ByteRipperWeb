import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CodeNavigatorTable,
  CodeNavigatorTree,
  type NavigatorRowModel,
  type NavigatorTreeNode,
} from "@/ui/code/CodeNavigatorTable";

/**
 * What a screen reader is told of the navigator's lists: the keyboard stays on the list, which
 * names the row chosen, and each row says how deep it stands and whether it is open.
 */

const row = (key: string, given: Partial<NavigatorRowModel> = {}, open?: boolean) => ({
  key,
  cells: [
    {
      text: key,
      disclosure:
        open === undefined ? ("room" as const) : { open, label: "", onToggle: () => undefined },
    },
  ],
  ...given,
});

/** Each row's words with what is said of it, and the text of the row the list names as active. */
function said(html: string) {
  const rows = [
    ...html.matchAll(/<div class="code-nav-row"([^>]*)>.*?class="code-nav-text">([^<]*)/gs),
  ];
  const attribute = (tag: string, name: string) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1];
  const tree = html.match(/<div[^>]*role="tree"[^>]*>/)?.[0] ?? "";
  const active = attribute(tree, "aria-activedescendant");
  return {
    rows: rows.map(([, tag = "", text]) => [
      text,
      attribute(tag, "aria-level"),
      attribute(tag, "aria-expanded"),
    ]),
    active:
      active === undefined
        ? undefined
        : rows.find(([, tag = ""]) => attribute(tag, "id") === active)?.[2],
    ids: rows.map(([, tag = ""]) => attribute(tag, "id") ?? ""),
  };
}

describe("the navigator's lists to a screen reader", () => {
  it("say the row chosen, and each row's level and whether it is open", () => {
    const rows = [
      row("board b/1", { level: 1 }, true),
      row("firmware", { level: 2 }, false),
      row("module", { level: 3, selected: true }),
      row("plain"),
    ];
    const {
      rows: told,
      active,
      ids,
    } = said(renderToStaticMarkup(<CodeNavigatorTable rows={rows} label="l" />));
    expect(told).toEqual([
      ["board b/1", "1", "true"],
      ["firmware", "2", "false"],
      ["module", "3", undefined],
      ["plain", "1", undefined],
    ]);
    expect(active).toBe("module");
    // An id with a space in it would be read as two.
    expect(ids.every((id) => id !== "" && !/\s/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    // The rows take no focus: with it on a row clicked, the list's active row would go unheard.
    const html = renderToStaticMarkup(<CodeNavigatorTable rows={rows} label="l" />);
    expect(html).not.toMatch(/class="code-nav-row"[^>]*tabindex/);
  });

  it("name no row while none is chosen, or while the one chosen is not drawn", () => {
    const rows = Array.from({ length: 900 }, (_, at) => row(`r${at}`, { selected: at === 899 }));
    const html = renderToStaticMarkup(<CodeNavigatorTable rows={rows} label="l" />);
    expect(html).not.toContain("aria-activedescendant");
    expect(renderToStaticMarkup(<CodeNavigatorTable rows={[row("a")]} label="l" />)).not.toContain(
      "aria-activedescendant"
    );
  });

  it("take a tree's levels from the branches the rows stand in", () => {
    const node = (key: string, children: NavigatorTreeNode[] = []): NavigatorTreeNode => ({
      key,
      children,
      row: (open) => row(key, { selected: key === "c" }, children.length === 0 ? undefined : open),
    });
    const html = renderToStaticMarkup(
      <CodeNavigatorTree
        roots={[node("a", [node("b", [node("c")])]), node("d", [node("e")])]}
        open={new Set(["a", "b"])}
        onOpenChange={() => undefined}
        label="l"
      />
    );
    const { rows, active } = said(html);
    expect(rows).toEqual([
      ["a", "1", "true"],
      ["b", "2", "true"],
      ["c", "3", undefined],
      ["d", "1", "false"],
    ]);
    expect(active).toBe("c");
  });
});
