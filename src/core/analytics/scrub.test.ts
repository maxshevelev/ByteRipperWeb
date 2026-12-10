import { describe, expect, it } from "vitest";
import {
  FILE_NAME_STANDIN,
  PATH_STANDIN,
  QUOTED_STANDIN,
  scrubProperties,
  scrubText,
} from "@/core/analytics/scrub";

describe("what is taken out of an event before it leaves", () => {
  it("keeps the page's web origin and nothing of where it came from", () => {
    const out = scrubProperties(
      "command_used",
      {
        command: "menu.edit.find",
        $current_url: "https://byteripper.example/?part=toolbar#help/editing",
        $host: "byteripper.example",
        $pathname: "/",
        $referrer: "https://forum.example/thread/42",
        $referring_domain: "forum.example",
        $browser: "Chrome",
      },
      { origin: "https://byteripper.example", names: [] }
    );
    expect(out).toEqual({
      command: "menu.edit.find",
      $current_url: "https://byteripper.example",
      $host: "byteripper.example",
      $browser: "Chrome",
    });
  });

  it("sends no address at all from a page opened from disk", () => {
    const out = scrubProperties(
      "file_opened",
      {
        $current_url: "file:///Users/someone/Downloads/byteripper.html",
        $session_entry_url: "file:///Users/someone/Downloads/byteripper.html",
        $session_entry_pathname: "/Users/someone/Downloads/byteripper.html",
        $session_entry_referrer: "$direct",
        $host: "",
        size: "up_to_16mb",
      },
      { origin: undefined, names: [] }
    );
    expect(out).toEqual({ size: "up_to_16mb" });
  });

  it("takes the open files' names and the folders out of an exception", () => {
    const out = scrubProperties(
      "$exception",
      {
        $exception_list: [
          {
            type: "Error",
            value: "Could not read bios-X570.bin at 0x1000",
            stacktrace: {
              frames: [
                {
                  filename: "file:///Users/someone/Downloads/byteripper.html",
                  lineno: 12,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
      { origin: undefined, names: ["bios-X570.bin", "ab"] }
    );
    const exception = (
      out.$exception_list as {
        value: string;
        stacktrace: { frames: { filename: string; lineno: number }[] };
      }[]
    )[0];
    expect(exception?.value).toBe(`Could not read ${FILE_NAME_STANDIN} at 0x1000`);
    expect(exception?.stacktrace.frames[0]).toEqual({
      filename: "byteripper.html",
      lineno: 12,
      in_app: true,
    });
  });

  // Upstream's CrashRedactionTests, case by case.
  it("takes a path in a reason out whole", () => {
    expect(scrubText("cannot read /Users/someone/Dumps/bios.bin: denied", [])).toBe(
      `cannot read ${PATH_STANDIN}: denied`
    );
    expect(scrubText("at file:///Volumes/USB/x.rom", [])).toBe(`at ${PATH_STANDIN}`);
    expect(scrubText("see ~/Desktop/a.bin", [])).toBe(`see ${PATH_STANDIN}`);
  });

  it("takes a folder with spaces out with its path", () => {
    expect(scrubText("cannot read /Volumes/USB DISK/bios.bin: denied", [])).toBe(
      `cannot read ${PATH_STANDIN}: denied`
    );
    expect(scrubText("at /Users/me/My Dumps/x.rom now", [])).toBe(`at ${PATH_STANDIN} now`);
  });

  it("takes a quoted name out", () => {
    expect(scrubText("The file “bios.bin” couldn’t be opened.", [])).toBe(
      `The file ${QUOTED_STANDIN} couldn’t be opened.`
    );
  });

  it("takes straight quotes out too, but not an apostrophe", () => {
    expect(scrubText(`cannot open "bios.bin" or 'me.rom'`, [])).toBe(
      `cannot open ${QUOTED_STANDIN} or ${QUOTED_STANDIN}`
    );
    expect(scrubText("couldn't read it", [])).toBe("couldn't read it");
  });

  it("leaves a script the browser names in a stack", () => {
    expect(scrubText("at assets/index.js:600:12", [])).toBe("at assets/index.js:600:12");
    expect(scrubText("at https://example.org/ByteRipperWeb/assets/index.js:1:2", [])).toBe(
      "at https://example.org/ByteRipperWeb/assets/index.js:1:2"
    );
  });

  it("leaves a message with no path", () => {
    expect(scrubText("Index out of range", [])).toBe("Index out of range");
  });

  // The web's own: the desktop shell on Windows.
  it("takes a Windows drive or network path out whole", () => {
    expect(scrubText("ENOENT: open C:\\Users\\anna\\Dumps\\x570\\bios.bin", [])).toBe(
      `ENOENT: open ${PATH_STANDIN}`
    );
    expect(scrubText("at \\\\bench-nas\\dumps\\board.bin now", [])).toBe(`at ${PATH_STANDIN} now`);
    expect(scrubText("open C:\\Users\\John Smith\\Dumps\\bios.bin: denied", [])).toBe(
      `open ${PATH_STANDIN}: denied`
    );
    expect(scrubText("open C:/Users/John Smith/x.bin", [])).toBe(`open ${PATH_STANDIN}`);
    expect(scrubText("cd C:\\Users\\John", [])).toBe(`cd ${PATH_STANDIN}`);
    expect(scrubText("ENOENT: open 'C:\\Users\\John Smith\\bios.bin'", [])).toBe(
      `ENOENT: open ${QUOTED_STANDIN}`
    );
  });

  it("leaves a name too short to look for where it is", () => {
    expect(scrubText("a about", ["a"])).toBe("a about");
  });

  it("touches an ordinary event's own values not at all", () => {
    expect(
      scrubProperties(
        "tool_opened",
        { tool: "dev.maxik.tool.fit" },
        { origin: undefined, names: ["fit"] }
      )
    ).toEqual({ tool: "dev.maxik.tool.fit" });
  });
});
