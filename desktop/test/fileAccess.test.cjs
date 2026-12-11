// The answer to a picker that chose a folder Chromium keeps from pages.
const assert = require("node:assert/strict");
const test = require("node:test");
const { restrictedPathAnswer } = require("../fileAccess.cjs");

const isApp = (address) => address.startsWith("app://byteripper");

test("the app's page is let into a restricted folder it chose, the Desktop among them", () => {
  const details = { origin: "app://byteripper", isDirectory: true, path: "C:\\Users\\U\\Desktop" };
  assert.equal(restrictedPathAnswer(details, isApp), "allow");
});

test("any other page is refused, and so is a request that names no origin", () => {
  assert.equal(restrictedPathAnswer({ origin: "https://example.com" }, isApp), "deny");
  assert.equal(restrictedPathAnswer({}, isApp), "deny");
  assert.equal(restrictedPathAnswer(undefined, isApp), "deny");
});
