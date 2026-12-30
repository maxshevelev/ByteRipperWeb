import { describe, expect, it } from "vitest";
import type { CodeAnalysisState } from "@/core/codeAnalysis/codeAnalysisLocation";
import type { CodeAnalysisStatus } from "@/core/codeAnalysis/codeAnalysisShell";
import { codeServerToolbarState } from "@/ui/shell/codeServerIndicator";

const ADDRESS = "http://127.0.0.1:8765";

/** The cloud for what the shell's client says. */
function cloud(state: CodeAnalysisState, status: Partial<CodeAnalysisStatus> = {}) {
  return codeServerToolbarState({
    available: true,
    status: {
      state,
      doubtful: false,
      serverHasNoHeartbeat: false,
      hasMirror: true,
      agentAccess: { kind: "earlier" },
      ...status,
    },
    settings: {
      serverAddress: ADDRESS,
      choice: "own",
      offersByteRipper: false,
      byteRipperTokenKept: false,
      tokenKept: true,
      tokenCanBeKept: true,
    },
  });
}

/**
 * The cloud's looks. The location's halves of these tests — the states the connection goes
 * through — are `codeAnalysisLocation.test.ts`'s; these are the looks each state is drawn with.
 */
describe("the analysis server's cloud", () => {
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheCloudFollowsTheServer
  it("follows the server: none with no server, pulsing while connecting, grey once connected", () => {
    expect(cloud({ kind: "local" })).toBeUndefined();
    expect(cloud({ kind: "connecting" })).toEqual({
      symbol: "icloud",
      tone: "quiet",
      pulsing: true,
      title: "Connecting to the analysis server…",
    });
    expect(cloud({ kind: "connected", store: "s1" })).toEqual({
      symbol: "icloud",
      tone: "quiet",
      pulsing: false,
      title: `The analysis server is available: ${ADDRESS}`,
    });
    const reason = "The server does not answer: refused.";
    expect(cloud({ kind: "unreachable", reason })).toEqual({
      symbol: "xmark.icloud.fill",
      tone: "bad",
      pulsing: false,
      title: `The analysis server is not available. ${reason}`,
    });
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testALateHeartbeatIsADoubtThenALostConnection
  it("is brown with an exclamation mark while the heartbeat is late", () => {
    expect(cloud({ kind: "connected", store: "s1" }, { doubtful: true })).toEqual({
      symbol: "exclamationmark.icloud",
      tone: "caution",
      pulsing: false,
      title: `The analysis server's heartbeat is late: ${ADDRESS}`,
    });
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAServerWithNoHeartbeatKeepsTheCloudBrown
  it("stays brown for a server with no heartbeat, and says why", () => {
    expect(
      cloud({ kind: "connected", store: "s1" }, { doubtful: true, serverHasNoHeartbeat: true })
    ).toMatchObject({
      symbol: "exclamationmark.icloud",
      tone: "caution",
      title: `This analysis server sends no heartbeat, so a lost connection shows late: ${ADDRESS}`,
    });
  });

  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testAWrongTokenStrikesTheCloudThrough
  // @upstream ByteRipperTests/CodeAnalysisLocationTests.swift#CodeAnalysisLocationTests.testTheMacsNetworkGoingIsALostConnection
  it("is struck through, in red, for a refused token or a lost network", () => {
    for (const state of [
      { kind: "refused", reason: "The token lacks the cas.read right." },
      { kind: "unreachable", reason: "This PC has no network connection." },
    ] as const) {
      expect(cloud(state)).toMatchObject({
        symbol: "xmark.icloud.fill",
        tone: "bad",
        title: `The analysis server is not available. ${state.reason}`,
      });
    }
  });

  it("is not there in a browser, nor before the shell has said anything", () => {
    expect(
      codeServerToolbarState({ available: false, status: undefined, settings: undefined })
    ).toBeUndefined();
    expect(
      codeServerToolbarState({ available: true, status: undefined, settings: undefined })
    ).toBeUndefined();
  });
});

describe("the cloud's tooltip before the settings are known", () => {
  // The state may come before the settings: the tooltip then says the state without an address,
  // rather than ending in a colon.
  it("leaves the address out until it is known", () => {
    const early = (status: Partial<CodeAnalysisStatus>) =>
      codeServerToolbarState({
        available: true,
        status: {
          state: { kind: "connected", store: "s1" },
          doubtful: false,
          serverHasNoHeartbeat: false,
          hasMirror: true,
          agentAccess: { kind: "earlier" },
          ...status,
        },
        settings: undefined,
      })?.title;
    expect(early({})).toBe("The analysis server is available.");
    expect(early({ doubtful: true })).toBe("The analysis server's heartbeat is late.");
    expect(early({ doubtful: true, serverHasNoHeartbeat: true })).toBe(
      "This analysis server sends no heartbeat, so a lost connection shows late."
    );
  });
});
