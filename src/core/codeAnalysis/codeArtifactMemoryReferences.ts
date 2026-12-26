import {
  type CodeArtifact,
  type CodeInstruction,
  CodeProgram,
  type CodeReference,
} from "@/core/codeAnalysis/codeArtifact";

/** The largest address a reference can name, a 64-bit one. */
const MAX_U64 = (1n << 64n) - 1n;

/**
 * Where an instruction refers to in memory. The export gives every reference by its offset alone,
 * one to a register or a stack slot too: `MOV RCX,RBX` reads as a write of 0x8, `[EBP - 0x14]` as
 * a use of 0xFFFFFFFFFFFFFFEC (issue f441e71e). They stay in what is stored, because a function and
 * its registry entry line up by their references, and are left out here, for whoever shows them.
 * Should the export's format ever change, a mark on such a reference would replace this rule.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+MemoryReferences.swift#CodeArtifact.memoryReferences
 */
export function memoryReferences(
  artifact: CodeArtifact,
  instruction: CodeInstruction
): readonly CodeReference[] {
  if (instruction.references.length === 0) return [];
  const language = artifact.program?.language ?? "";
  const isNDS32 = language.startsWith("NDS32");
  // An 8051's registers and its RAM are memory at those addresses.
  if (!isNDS32 && !language.startsWith("x86")) return instruction.references;
  const mnemonic = (instruction.mnemonic ?? "").toLowerCase();
  const readsSystemRegister = isNDS32 && (mnemonic === "mfsr" || mnemonic === "mtsr");
  return instruction.references.filter((reference) => {
    if (reference.type.includes("CALL") || reference.type.includes("JUMP")) return true;
    if (readsSystemRegister) return false;
    const to = reference.to.value;
    if (to >= 0xffff_ffff_0000_0000n) return false;
    return !isGeneralRegister(artifact, to, isNDS32) || names(to, instruction.text);
  });
}

/**
 * Whether a general register starts at this offset of Ghidra's register space (nds32.sinc,
 * ia.sinc). Other low addresses are the module's: an EC's flash and a PE header read through a
 * base begin at 0. The flags (0x200) and XMM registers (0x1200) of an x86 are not told from data.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+MemoryReferences.swift#CodeArtifact.isGeneralRegister
 */
function isGeneralRegister(artifact: CodeArtifact, offset: bigint, isNDS32: boolean): boolean {
  if (isNDS32) return offset < 0x80n && offset % 4n === 0n;
  const program = artifact.program;
  if (program !== undefined && CodeProgram.is64Bit(program)) {
    return (
      (offset % 8n === 0n && (offset < 0x40n || (offset >= 0x80n && offset < 0xc0n))) ||
      [0x01n, 0x09n, 0x11n, 0x19n].includes(offset)
    );
  }
  return (offset < 0x20n && offset % 4n === 0n) || [0x01n, 0x05n, 0x09n, 0x0dn].includes(offset);
}

/**
 * Whether the text has `address` alone in brackets: `[0x0000003c]`.
 *
 * Swift's `isHexDigit` takes the full-width digits too, but `UInt64(_:radix:)` reads none of them,
 * so a bracket holding one names no address either way.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CodeArtifact+MemoryReferences.swift#CodeArtifact.names
 */
function names(address: bigint, text: string): boolean {
  let rest = text;
  for (let open = rest.indexOf("[0x"); open >= 0; open = rest.indexOf("[0x")) {
    const after = rest.slice(open + 3);
    const digits = /^[0-9A-Fa-f]*/u.exec(after)?.[0] ?? "";
    if (after[digits.length] === "]" && digits.length > 0) {
      const value = BigInt(`0x${digits}`);
      if (value <= MAX_U64 && value === address) return true;
    }
    rest = after.slice(digits.length);
  }
  return false;
}
