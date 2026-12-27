import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DrawnSymbol } from "@/ui/shell/DrawnSymbol";
import { NOTICE_SIGNS } from "@/ui/shell/TransientNotice";

describe("the notice plate's signs", () => {
  // @web-only upstream passes the system's symbols
  it("are each a drawing of its own", () => {
    const names = Object.values(NOTICE_SIGNS);
    expect(new Set(names).size).toBe(names.length);
    const drawn = names.map((name) =>
      renderToStaticMarkup(<DrawnSymbol name={name} size={88} />).replace(/data-symbol="\w+"/, "")
    );
    expect(new Set(drawn).size).toBe(names.length);
  });

  // @web-only two signs on one page must not cut each other
  it("cut themselves out by a mask of their own", () => {
    const both = renderToStaticMarkup(
      <>
        <DrawnSymbol name="copy" size={15} />
        <DrawnSymbol name="camera" size={15} />
      </>
    );
    const masks = [...both.matchAll(/<mask id="([^"]+)"/g)].map((one) => one[1]);
    expect(new Set(masks).size).toBe(2);
    for (const id of masks) expect(both).toContain(`mask="url(#${id})"`);
  });
});
