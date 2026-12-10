import { describe, expect, it } from "vitest";
import desktop from "../../desktop/package.json";
import web from "../../package.json";

/**
 * Every dependency of the web edition and of the desktop shell is written at one exact version,
 * never a range: an `npm install` must not move a version on its own. Under `^44.5.0` a local
 * install took Electron to 44.12.2, and every file handle the shell had kept stopped answering
 * (2026-12-10). `.npmrc`'s `save-exact` keeps a new dependency exact too; this catches one
 * written by hand.
 *
 * @web-only the repository's own build
 */
describe("the dependencies' versions", () => {
  const exact = /^\d+\.\d+\.\d+$/;
  const ranges = (manifest: {
    readonly dependencies?: Record<string, string>;
    readonly devDependencies?: Record<string, string>;
  }) =>
    Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })
      .filter(([, version]) => !exact.test(version))
      .map(([name, version]) => `${name}@${version}`);

  it("are exact in the web edition", () => {
    expect(ranges(web)).toEqual([]);
  });

  it("are exact in the desktop shell", () => {
    expect(ranges(desktop)).toEqual([]);
  });
});
