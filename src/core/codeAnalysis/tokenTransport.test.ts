import { describe, expect, it } from "vitest";
import { serverAddressOf, TokenTransport } from "@/core/codeAnalysis/tokenTransport";

// @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/TokenTransportTests.swift#TokenTransportTests
describe("TokenTransport", () => {
  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/TokenTransportTests.swift#TokenTransportTests.testPlainHTTPStaysInTheHouse
  it("keeps plain http in the house", () => {
    // biome-ignore format: upstream's lists
    const taken = ["localhost", "LOCALHOST", "bserver", "BServer", "my-server_2", "3dprinter", "127.0.0.1", "127.9.9.9", "10.0.0.1",
      "172.16.0.1", "172.31.255.255", "192.168.1.5", "100.64.0.0", "100.95.225.95", "100.127.255.255",
      "[::1]", "[0:0:0:0:0:0:0:1]", "[fd7a:115c:a1e0::1]", "[FD00::1]", "[::ffff:192.168.1.5]", "[::ffff:7f00:1]"];
    // biome-ignore format: upstream's lists
    const refused = ["example.com", "bserver.taila1bfc9.ts.net", "bserver.local", "bserver.", "localhost.", "127.0.0.1.", "a..b",
      "8.8.8.8", "9.255.255.255", "11.0.0.1", "172.15.0.1", "172.32.0.1", "192.167.1.1", "192.169.1.1",
      "100.63.255.255", "100.128.0.0", "169.254.1.1", "0.0.0.0",
      "127.1", "127.0.1", "0177.0.0.1", "010.0.0.1", "0x7f.1", "0x7f.0.0.1", "2130706433", "0x7f000001", "0X7F000001", "0x",
      "10.0.0.1.example.com", "10.0.0.256", "+10.0.0.1", "%31%30.0.0.1", "%62server",
      "name@10.0.0.1", "name:word@bserver", "10.0.0.1@8.8.8.8", "@bserver",
      "[2001:db8::1]", "[::ffff:8.8.8.8]", "[::10.0.0.1]", "[64:ff9b::10.0.0.1]", "[fe80::1]", "[::]", "[fe80::1%25en0]",
      // The web's own: what `fetch` would read as another host than the text says.
      "１0.0.0.1", "bücher", "[::1", "[:::1]", "[1::2::3]"];
    for (const [hosts, answer] of [
      [taken, true],
      [refused, false],
    ] as const) {
      for (const host of hosts) {
        for (const end of ["", ":8780", ":8780/x?y"]) {
          expect(TokenTransport.allows(`http://${host}${end}`), `http://${host}${end}`).toBe(
            answer
          );
        }
      }
    }
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/TokenTransportTests.swift#TokenTransportTests.testHTTPSGoesAnywhereAndNothingElseDoes
  it("goes anywhere over https, and nowhere else", () => {
    for (const text of [
      "https://example.com",
      "HTTPS://bserver.taila1bfc9.ts.net",
      "https://8.8.8.8:8443",
    ]) {
      expect(TokenTransport.allows(text), text).toBe(true);
    }
    for (const text of ["ftp://bserver", "file:///x", "bserver:8780", "https:///x", "http:///x"]) {
      expect(TokenTransport.allows(text), text).toBe(false);
    }
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/TokenTransportTests.swift#TokenTransportTests.testAHostInOtherLettersIsJudgedAsTheConnectionReadsIt
  // @upstream-differs refused, whatever the connection would read
  it("refuses a host in other letters over http", () => {
    for (const host of ["１０.0.0.1", "bücher", "８.8.8.8", "bücher.example"]) {
      expect(TokenTransport.allows(`http://${host}`), host).toBe(false);
      expect(TokenTransport.allows(`https://${host}`), host).toBe(true);
    }
  });

  // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/KeptServerTokenTests.swift#KeptServerTokenTests.testAnAddressIsItsSchemeHostAndPort
  it("takes an address for its scheme, host and port", () => {
    for (const [text, address] of [
      ["http://bserver:8780", "http://bserver:8780"],
      ["HTTPS://Host.Example/", "https://host.example:443"],
      ["https://host.example:443/x?y", "https://host.example:443"],
      ["http://host", "http://host:80"],
      ["http://name@host:1", "http://host:1"],
      ["http://[::1]:80", serverAddressOf("http://[::1]")],
    ] as const) {
      expect(serverAddressOf(text), text).toBe(address);
    }
    // @upstream Packages/CodeAnalysis/Tests/CodeAnalysisTests/KeptServerTokenTests.swift#KeptServerTokenTests.testATokenIsForTheAddressItWasGivenFor
    // @upstream-differs the comparison alone; the keeping is codeAnalysisLocation.test.ts's
    const given = serverAddressOf("https://a.example");
    expect(serverAddressOf("https://A.example:443/")).toBe(given);
    for (const other of [
      "http://a.example",
      "https://a.example:8443",
      "https://b.example",
      "https://a.example.evil.example",
      "https://a.example@b.example",
    ]) {
      expect(serverAddressOf(other), other).not.toBe(given);
    }
    for (const text of ["ftp://host", "file:///x", "host:80"]) {
      expect(serverAddressOf(text), text).toBeUndefined();
    }
  });
});
