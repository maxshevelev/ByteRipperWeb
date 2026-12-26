import { CodeAddress, type CodeArtifact, CodeFunction } from "@/core/codeAnalysis/codeArtifact";
import { trimWhitespacesAndNewlines } from "@/core/codeAnalysis/swiftStrings";

/**
 * A place in a module's code, as Ghidra addresses it: a function, and perhaps one instruction in
 * it; or a record of the module's other code — a type, a table, a group of variables, a
 * peripheral. What an annotation on code, an agent's `open_code` and a Code panel opened at a
 * place all name.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeLocation
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeLocation.init
 */
export interface CodeLocation {
  /**
   * The entry of the function.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeLocation.function
   */
  readonly function?: CodeAddress | undefined;
  /**
   * An instruction; the function holding it when `function` is undefined.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeLocation.address
   */
  readonly address?: CodeAddress | undefined;
  /**
   * A record, by its kind and name (`CodeNodes.Node.key`); then there is neither a function nor
   * an instruction.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeLocation.record
   */
  readonly record?: string | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeLocation */
export const CodeLocation = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeLocation.isEmpty */
  isEmpty(location: CodeLocation): boolean {
    return (
      location.function === undefined &&
      location.address === undefined &&
      location.record === undefined
    );
  },

  /**
   * Whether two locations name the same place (upstream's synthesized `Equatable`).
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeLocation
   */
  equals(a: CodeLocation, b: CodeLocation): boolean {
    const same = (x: CodeAddress | undefined, y: CodeAddress | undefined) =>
      x === undefined ? y === undefined : x.equals(y);
    return same(a.function, b.function) && same(a.address, b.address) && a.record === b.record;
  },
};

/** Where a location is: a function's index, and an instruction's index in the whole listing. */
// @web-only the tuple `(function: Int?, line: Int?)` upstream's two `indices(of:)` return
export interface CodeIndices {
  readonly function: number | undefined;
  readonly line: number | undefined;
}

/**
 * Where a location is in this artifact: the function's index and the instruction's index in the
 * whole listing — the numbers a Code screen is restored to. An address outside every function
 * finds nothing.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeArtifact.indices
 */
export function artifactIndices(artifact: CodeArtifact, location: CodeLocation): CodeIndices {
  let line = 0;
  let foundFunction: number | undefined;
  let foundLine: number | undefined;
  artifact.functions.forEach((fn, index) => {
    if (location.function !== undefined && fn.entry.equals(location.function)) {
      foundFunction ??= index;
    }
    if (location.address !== undefined && foundLine === undefined) {
      const address = location.address;
      const offset = fn.instructions.findIndex((instruction) =>
        instruction.address.equals(address)
      );
      if (offset >= 0 && (location.function === undefined || fn.entry.equals(location.function))) {
        foundLine = line + offset;
        foundFunction ??= index;
      }
    }
    line += fn.instructions.length;
  });
  return { function: foundFunction, line: foundLine };
}

/**
 * The function whose name is `text`, or whose entry it spells.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeArtifact.function
 */
export function artifactFunctionNamed(
  artifact: CodeArtifact,
  text: string
): CodeFunction | undefined {
  const wanted = trimWhitespacesAndNewlines(text);
  const address = CodeAddress.fromHex(wanted);
  if (address !== undefined) {
    const found = artifact.functions.find((fn) => fn.entry.equals(address));
    if (found !== undefined) return found;
  }
  return artifact.functions.find((fn) => fn.name === wanted);
}

/**
 * An address of code as a reader names it: `Name (0xE77A)` at a function's entry,
 * `Name + 0x12 (0xE78C)` inside one, the address alone where no function holds it. The names are
 * the review's, `FUN_…` for one it has not named.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeArtifact.placeText
 */
export function placeText(artifact: CodeArtifact, address: CodeAddress): string {
  const atEntry = artifact.functions.find((fn) => fn.entry.equals(address));
  if (atEntry !== undefined) return `${atEntry.name} (${address.description})`;
  const holder = functionContaining(artifact, address);
  if (holder !== undefined && holder.entry.value < address.value) {
    const offset = `0x${(address.value - holder.entry.value).toString(16).toUpperCase()}`;
    return `${holder.name} + ${offset} (${address.description})`;
  }
  return address.description;
}

/**
 * The function an instruction belongs to.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeArtifact.function
 */
export function functionContaining(
  artifact: CodeArtifact,
  address: CodeAddress
): CodeFunction | undefined {
  const holder = artifact.functions.find((fn) =>
    fn.instructions.some((instruction) => instruction.address.equals(address))
  );
  if (holder !== undefined) return holder;
  const pending = pendingFunctionHolding(artifact, address);
  return pending === undefined ? undefined : artifact.functions[pending];
}

/**
 * The function not read yet that `address` lies in: by its size, or, an artifact that gives none,
 * the nearest entry at or before it. What its code then holds at that address is for the code to
 * say.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeLocation.swift#CodeArtifact.pendingFunction
 */
export function pendingFunctionHolding(
  artifact: CodeArtifact,
  address: CodeAddress
): number | undefined {
  const functions = artifact.functions;
  let nearest: number | undefined;
  functions.forEach((fn, index) => {
    if (fn.entry.value > address.value) return;
    const held = nearest === undefined ? undefined : functions[nearest];
    if (held !== undefined && held.entry.value >= fn.entry.value) return;
    nearest = index;
  });
  if (nearest === undefined) return undefined;
  const found = functions[nearest];
  if (found === undefined || !CodeFunction.codeIsPending(found)) return undefined;
  if (found.size === undefined || found.size <= 0) return nearest;
  return address.value < found.entry.value + BigInt(found.size) ? nearest : undefined;
}
