import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickToolFile, ToolFileLimit } from "@/tools/pickToolFile";

/** What the user does with the picker once it is up: picks a file, or closes it. */
type Answer = { readonly file: FakeFile } | "cancel";

interface FakeFile {
  readonly name: string;
  readonly size: number;
  readonly arrayBuffer: () => Promise<ArrayBuffer>;
}

/**
 * A page with no DOM: the picker is a plain object answering the way a file input does, and the
 * next answer is the one the "user" gives.
 */
class FakeInput {
  type = "";
  accept = "";
  style: Record<string, string> = {};
  files: FakeFile[] = [];
  removed = false;
  private readonly listeners = new Map<string, () => void>();
  private readonly answer: () => Answer;
  constructor(answer: () => Answer) {
    this.answer = answer;
  }
  addEventListener(kind: string, listener: () => void): void {
    this.listeners.set(kind, listener);
  }
  remove(): void {
    this.removed = true;
  }
  click(): void {
    const answer = this.answer();
    if (answer === "cancel") {
      this.listeners.get("cancel")?.();
      return;
    }
    this.files = [answer.file];
    this.listeners.get("change")?.();
  }
}

const file = (name: string, bytes: number[]): FakeFile & { reads: number } => {
  const made = {
    name,
    size: bytes.length,
    reads: 0,
    arrayBuffer: async () => {
      made.reads += 1;
      return new Uint8Array(bytes).buffer;
    },
  };
  return made;
};

/**
 * A tool-module asking the user for a file: through the app's own picker, which hands it bytes.
 *
 * @upstream ByteRipperTests/ToolFileTests.swift#ToolFileTests
 */
describe("a file picked for a tool", () => {
  let answers: Answer[] = [];
  let inputs: FakeInput[] = [];
  const alerts: { title: string; message: string }[] = [];
  const presentAlert = (title: string, message: string) => alerts.push({ title, message });

  beforeEach(() => {
    answers = [];
    inputs = [];
    alerts.length = 0;
    vi.stubGlobal("document", {
      createElement: () => {
        const input = new FakeInput(() => answers.shift() ?? "cancel");
        inputs.push(input);
        return input;
      },
      body: { append: () => undefined },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    ToolFileLimit.inForce = ToolFileLimit.standard;
  });

  // @upstream ByteRipperTests/ToolFileTests.swift#ToolFileTests.testAPickedFileArrivesAsNameAndBytes
  it("arrives as its name and its bytes", async () => {
    answers.push({ file: file("ucode.bin", [0x01, 0x02, 0x03, 0x04]) });

    const picked = await pickToolFile(["bin"], presentAlert);

    expect(picked?.name).toBe("ucode.bin");
    expect([...(picked?.bytes ?? [])]).toEqual([0x01, 0x02, 0x03, 0x04]);
    expect(inputs[0]?.removed).toBe(true);
  });

  // @upstream ByteRipperTests/ToolFileTests.swift#ToolFileTests.testCancellingThePanelHandsBackNothing
  it("is nothing when the picker is closed", async () => {
    answers.push("cancel");

    expect(await pickToolFile([], presentAlert)).toBeUndefined();
    expect(inputs[0]?.removed).toBe(true);
  });

  // The kinds a tool-module asks for reach the picker, so the user is not offered everything on
  // the disk; none asked for offers any file.
  // @upstream ByteRipperTests/ToolFileTests.swift#ToolFileTests.testTheKindsReachThePanel
  it("offers the kinds the tool asks for", async () => {
    await pickToolFile(["bin", "rom"], presentAlert);
    await pickToolFile([], presentAlert);

    expect(inputs.map((one) => one.accept)).toEqual([".bin,.rom", ""]);
  });

  // A mistaken pick — a disk image, a video — is refused with a sentence rather than read into
  // memory whole: by its size, before a byte is read; and the next pick is a picker as before.
  // @upstream ByteRipperTests/ToolFileTests.swift#ToolFileTests.testAFileOverTheLimitIsRefused
  it("refuses a file over the limit before reading it", async () => {
    const big = file("disk.img", new Array(16).fill(0));
    answers.push({ file: big });
    // The cap, moved under the file rather than a 64 MiB fixture.
    ToolFileLimit.inForce = 8;

    expect(await pickToolFile([], presentAlert)).toBeUndefined();

    expect(big.reads, "not a byte read").toBe(0);
    expect(alerts).toEqual([
      {
        title: "That file is too large",
        message: "“disk.img” is 16 bytes. A tool can be handed at most 8 bytes.",
      },
    ]);
    expect(inputs[0]?.removed).toBe(true);
    answers.push({ file: file("small.bin", [0xaa]) });
    expect((await pickToolFile([], presentAlert))?.name, "the picker still works").toBe(
      "small.bin"
    );
  });

  // @web-only a file gone or refused by the system between the pick and the read
  it("says so when the file cannot be read, and picks again", async () => {
    const gone = { ...file("gone.bin", [1]), arrayBuffer: () => Promise.reject(new Error("gone")) };
    answers.push({ file: gone });
    expect(await pickToolFile([], presentAlert)).toBeUndefined();
    expect(alerts).toHaveLength(1);
    expect(inputs[0]?.removed).toBe(true);
    answers.push({ file: file("small.bin", [0xaa]) });
    expect((await pickToolFile([], presentAlert))?.name).toBe("small.bin");
  });

  it("caps a tool's file at 64 MiB", () => {
    expect(ToolFileLimit.standard).toBe(64 * 1024 * 1024);
  });
});
