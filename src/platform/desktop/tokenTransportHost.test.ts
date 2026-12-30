import { describe, expect, it } from "vitest";
import { serverAddressOf, TokenTransport } from "@/core/codeAnalysis/tokenTransport";

// Here and not beside the code: `src/core` is compiled without the platform's `URL`.
describe("TokenTransport and the platform", () => {
  // @web-only the judgement and the platform's own reading name the same host
  it("judges the host the platform connects to", () => {
    for (const text of [
      "http://bserver\\.example.com",
      "http://10.0.0.1\\@8.8.8.8",
      "http://10.0.0.1:80\\x",
      "http://[FD00::1]:8780/x",
      "HTTP://BServer/",
    ]) {
      const url = new URL(text);
      const port = url.port === "" ? "80" : url.port;
      expect(serverAddressOf(text), text).toBe(`http://${url.hostname}:${port}`);
      expect(TokenTransport.allows(text), text).toBe(true);
    }
  });
});
