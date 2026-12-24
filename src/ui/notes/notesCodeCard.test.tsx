import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { addAnnotation, discardAnnotationsForTesting } from "@/state/agent/agentAnnotationStore";
import { NotesPanel } from "@/ui/notes/NotesPanel";

/**
 * The card of an annotation on code: the Code badge, then the module, the function and the
 * instruction, as a link that opens the code panel there.
 *
 * @upstream ByteRipperTests/CodeAgentTests.swift#CodeAgentTests.testTheCardSaysTheCodePlaceWithTheCodeBadge
 * @upstream-differs the annotation is put in the store as `annotate`'s code form makes it, which
 * `codeAnnotation.test.ts` checks, and the card is drawn alone
 */
describe("a card of an annotation on code", () => {
  afterEach(() => discardAnnotationsForTesting());

  it("says the place in the code after the Code badge", () => {
    addAnnotation(
      {
        id: "a1",
        file: { kind: "disk", identity: { name: "bios.bin", size: 16, modified: 1 } },
        range: [0x100, 0x101],
        node: "0.0.0",
        title: "Entry",
        note: "",
        decoded: undefined,
        relatedTo: [],
        site: { label: "CpuPei ▸ TE image", node: "0.0.0" },
        author: "agent",
        code: {
          module: "a".repeat(64),
          moduleName: "CpuPei",
          function: "0x230",
          functionName: "entry",
        },
      },
      false
    );
    const html = renderToStaticMarkup(<NotesPanel />);
    const place = /<p class="note-card-place">(.*?)<\/p>/s.exec(html)?.[1] ?? "";
    const text = place.replace(/<[^>]+>/g, "");
    expect(text).toBe("CodeCpuPei ▸ entry");
    expect(place).toContain('title="Open the code here\nCpuPei ▸ TE image"');
    // Not the node, nor the bytes: the code.
    expect(html).not.toContain("0x100");
  });
});
