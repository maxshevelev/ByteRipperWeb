import { tagBytes } from "@/firmware/me/bytes";
import { buildMfsVolume, crc16, type MFSBuiltFile, put16 } from "@/firmware/me/cleaning/mfsBuilder";
import { sha256 } from "@/firmware/me/crypto/digest";
import { fptRegion } from "@/firmware/me/testing/testMe";

/**
 * ME regions as the factory writes them, and as a platform leaves them, for the tests of Clear ME.
 *
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.factory
 * @upstream Packages/MEFirmware/Tests/MEFirmwareTests/MERegionCleanerTests.swift#MERegionCleanerTests.used
 */
export const INTEL = Uint8Array.from({ length: 700 }, (_, at) => at * 7);
export const OEM = Uint8Array.from({ length: 300 }, (_, at) => at * 3 + 1);
export const MFS = 0x4000;
const MFS_SIZE = 0x18000;
export const FLOG = 0x1c000;
export const IVBP = 0x1d000;
export const PSVN = 0x1e000;
export const UEP = 0x20000;
export const EFS = 0x22000;
export const EFS_SIZE = 0x14000;
export const END = 0x36000;

export const file = (index: number, content: Uint8Array | number[]): MFSBuiltFile => ({
  index,
  content: Uint8Array.from(content),
});

/** The bits a platform sets in `UEP`, by offset and mask, and where its checksummed part ends. */
const UEP_RULES: ReadonlyMap<
  number,
  { readonly bits: readonly (readonly [number, number])[]; readonly end: number }
> = new Map([
  [
    12,
    {
      bits: [
        [0xc8, 3],
        [0x158, 3],
        [0x1e8, 3],
      ],
      end: 0x208,
    },
  ],
  [
    13,
    {
      bits: [
        [0x7c, 3],
        [0x15c, 3],
        [0x238, 3],
      ],
      end: 0x308,
    },
  ],
  [
    14,
    {
      bits: [
        [0xc8, 3],
        [0x158, 3],
        [0x1e8, 3],
      ],
      end: 0x208,
    },
  ],
  [
    18,
    {
      bits: [
        [0x56, 0x20],
        [0x58, 1],
        [0x9c, 1],
      ],
      end: 0x208,
    },
  ],
  [
    20,
    {
      bits: [
        [0x28, 0x40],
        [0x2c, 1],
        [0xaa, 1],
      ],
      end: 0x108,
    },
  ],
]);

/** CSME 14.5 has a shorter table, whose bits are not known. */
const uepRule = (major: number, platform: number) =>
  major === 14 && platform === 5 ? { bits: [], end: 0x108 } : UEP_RULES.get(major);

function volume(major: number, platform: number, files: readonly MFSBuiltFile[]): Uint8Array {
  const model = {
    fileRecordCount: 512,
    ftblDictionary: major < 13 ? 1 : 0x0a,
    ftblPlatform: platform,
    ftblReserved: 0,
  };
  const built = buildMfsVolume(MFS_SIZE, model, files, major);
  if (built === undefined) throw new Error("the files do not fit");
  return built;
}

/**
 * A region of `major` as the factory writes it: files 6 and 7, the data areas erased, `UEP` with
 * its second half never written.
 */
export function factoryRegion(
  major: number,
  platform: number,
  options: { files?: readonly MFSBuiltFile[]; named?: Uint8Array | null } = {}
): Uint8Array {
  const out = new Uint8Array(END).fill(0xff);
  out.set(
    fptRegion({
      entries: [
        { name: "FTPR", offset: 0x2000, size: 0x1000, flags: 0 },
        { name: "MFS", offset: MFS, size: MFS_SIZE, flags: 1 },
        { name: "FLOG", offset: FLOG, size: 0x1000, flags: 1 },
        { name: "IVBP", offset: IVBP, size: 0x800, flags: 1 },
        { name: "PSVN", offset: PSVN, size: 0x1000, flags: 1 },
        { name: "UEP", offset: UEP, size: 0x2000, flags: 1 },
        ...(major >= 15 ? [{ name: "EFS", offset: EFS, size: EFS_SIZE, flags: 1 }] : []),
      ],
    })
  );
  out.set([...tagBytes("$CPD"), 0, 0, 0, 0, 0, 0, 0, 0, ...tagBytes("FTPR")], 0x2000);
  out.set([...tagBytes("$MN2"), 0, 0, 0, 0, major, 0], 0x2100);
  const named = options.named === undefined ? INTEL : options.named;
  if (named !== null) out.set(sha256(named), 0x2200);
  out.set(volume(major, platform, options.files ?? [file(6, INTEL), file(7, OEM)]), MFS);
  const rule = uepRule(major, platform);
  if (rule !== undefined) {
    out.set(tagBytes("$UEP"), UEP);
    out.fill(0, UEP + 6, UEP + rule.end);
    sealUEP(out, rule.end);
  }
  return out;
}

export function sealUEP(region: Uint8Array, end: number): void {
  put16(region, UEP + 4, crc16(region.subarray(UEP + 6, UEP + end)));
}

/** The same region after a platform has run on it. */
export function usedRegion(
  factory: Uint8Array,
  major: number,
  platform: number,
  files: readonly MFSBuiltFile[] = [
    file(6, INTEL),
    file(7, OEM),
    file(9, [1, 2, 3]),
    file(40, new Uint8Array(200).fill(9)),
  ]
): Uint8Array {
  const out = factory.slice();
  out.set(volume(major, platform, files), MFS);
  for (const area of [FLOG, IVBP, PSVN]) {
    for (let at = area; at < area + 0x40; at++) out[at] = at & 0x7f;
  }
  const rule = uepRule(major, platform);
  if (rule !== undefined) {
    for (const [offset, mask] of rule.bits) out[UEP + offset] = (out[UEP + offset] ?? 0) | mask;
    sealUEP(out, rule.end);
    if (rule.bits.length > 0) out.fill(0x33, UEP + 0x1000, UEP + 0x1100);
  }
  return out;
}
