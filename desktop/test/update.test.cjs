// The question of the newest release: answered by the release page's redirect, and given up when
// the connection goes silent, since the pages of the app ask it in turn.
const { test, mock } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const Module = require("node:module");

let request;
class Request extends EventEmitter {
  aborted = false;
  setHeader() {}
  end() {}
  abort() {
    this.aborted = true;
  }
}
const load = Module._load;
Module._load = function (name, ...rest) {
  if (name !== "electron") return load.call(this, name, ...rest);
  return {
    app: {},
    net: {
      request: () => {
        request = new Request();
        return request;
      },
    },
  };
};
const { latestRelease } = require("../update.cjs");
Module._load = load;

test("the release page's redirect names the newest release", async () => {
  const answer = latestRelease();
  request.emit("redirect", 302, "GET", "/maxshevelev/ByteRipperWeb/releases/tag/v1.2-3");
  assert.equal((await answer).tag, "v1.2-3");
});

test("a page that never answers is given up, and its request let go", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const answer = latestRelease();
    const failed = assert.rejects(answer, /no answer/);
    mock.timers.tick(29_999);
    assert.equal(request.aborted, false);
    mock.timers.tick(1);
    assert.equal(request.aborted, true);
    await failed;
  } finally {
    mock.timers.reset();
  }
});
