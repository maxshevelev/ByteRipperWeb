import type {
  AddressRange,
  ECChipFamily,
  ECCodeBankingPages,
} from "@/firmware/ecImage/ecChipFamily";

/**
 * The build record of an ENE image at 0x0F82, beside its code: a byte whose meaning is not
 * known, the build's date and the part's series.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECBuildRecord
 */
export interface ECBuildRecord {
  /**
   * `2018-02-09`.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECBuildRecord.date
   */
  readonly date: string;
  /**
   * `904x`, `905x`, `9800`; undefined where the bytes are empty, as in the images of 2014.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECBuildRecord.series
   */
  readonly series: string | undefined;
}

/** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECBuildRecord.init */
export function readECBuildRecord(data: Uint8Array): ECBuildRecord | undefined {
  const at = 0x0f85;
  if (data.length < 0x0f90) return undefined;
  const digits = Array.from(data.subarray(at, at + 4), (one) =>
    one.toString(16).toUpperCase().padStart(2, "0")
  );
  if (!digits.every((one) => /^[0-9]{2}$/.test(one)) || digits[0] !== "20") return undefined;
  const month = Number(digits[2]);
  const day = Number(digits[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const text = data.subarray(at + 4, at + 8);
  return {
    date: `${digits[0]}${digits[1]}-${digits[2]}-${digits[3]}`,
    series: text.every((one) => one >= 0x21 && one < 0x7f)
      ? String.fromCharCode(...text)
      : undefined,
  };
}

/**
 * A stub that selects a flash page and returns to DPTR.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Stub
 */
export interface ECPageStub {
  /** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Stub.at */
  readonly at: number;
  /**
   * The page it selects: the image's bytes from `page * window`.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Stub.page
   */
  readonly page: number;
  /**
   * Where the target's `RET` leads: it selects the caller's page again.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Stub.returnsTo
   */
  readonly returnsTo: number;
}

/** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Row */
export interface ECPageRow {
  /** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Row.at */
  readonly at: number;
  /**
   * The target's offset in the image.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Row.target
   */
  readonly target: number;
}

/** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Vector */
export interface ECPageVector {
  /** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Vector.at */
  readonly at: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Vector.target */
  readonly target: number;
  /** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.Vector.name */
  readonly name: string;
}

/**
 * The calls across code pages and the interrupt vectors of an 8051 image whose pages are
 * selected through XDATA (family `ene-8051`, upstream's TOOL_CONTRACTS §18 W13), read from its
 * bytes.
 *
 * A stub keeps the page selected now and the return routine's address on the stack, writes the
 * page the base register holds plus or less a constant, and returns to DPTR. A table row,
 * `MOV DPTR,#target; AJMP stub`, calls one.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls
 */
export interface ECPageCalls {
  /** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.stubs */
  readonly stubs: readonly ECPageStub[];
  /** @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.rows */
  readonly rows: readonly ECPageRow[];
  /**
   * Rows left as code: the target outside the window or on a common page.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.rowsNotRead
   */
  readonly rowsNotRead: readonly number[];
  /**
   * Rows left as code because the module ends before their target.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.rowsPastImage
   */
  readonly rowsPastImage: readonly ECPageRow[];
  /**
   * The reset vector, then the interrupts'.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.vectors
   */
  readonly vectors: readonly ECPageVector[];
  /**
   * The places of interrupt vectors that hold no `LJMP`.
   *
   * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.vectorsNotRead
   */
  readonly vectorsNotRead: readonly number[];
}

/**
 * The most an image may take, by the pages its code calls and by where its records stand: the
 * images seen end at 0x28000. One that claims more is not of the family.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.slotLimit
 */
export const EC_SLOT_LIMIT = 0x40000;

/**
 * The registers that select a page, by the window they serve.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.windows
 */
const WINDOWS: readonly (readonly [register: number, window: AddressRange])[] = [
  [0x1001, { start: 0x0000, end: 0x4000 }],
  [0x1003, { start: 0x4000, end: 0x8000 }],
];

/**
 * `family` with what `data`'s own code says of its pages; nothing when it holds no code that
 * selects one or not the interrupts' table.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.family
 */
export function pagedFamily(family: ECChipFamily, data: Uint8Array): ECChipFamily | undefined {
  const { banking, interruptVectors: rule } = family;
  const select = banking?.pages;
  if (banking === undefined || select === undefined || rule === undefined) return undefined;
  const bytes = data.subarray(0, banking.firstBank);
  let table = 0;
  for (let number = 0; number < rule.count; number++) {
    if (bytes[rule.base + number * rule.stride] === 0x02) table += 1;
  }
  if (table * 2 < rule.count) return undefined;
  // One register in every stub: two would be two windows, which no image seen has.
  const found = WINDOWS.filter(
    ([register]) => pageStubs(bytes, { ...select, register }).length > 0
  );
  const only = found[0];
  if (found.length !== 1 || only === undefined) return undefined;
  const [register, window] = only;
  const read: ECChipFamily = {
    ...family,
    banking: { window, firstBank: banking.firstBank, pages: { ...select, register } },
  };
  const calls = readECPageCalls(data, read);
  if (calls === undefined) return undefined;
  // The image is the pages its code calls, and the page its records stand in, which may be a
  // later one: what follows is not known to be the EC's.
  const size = window.end - window.start;
  let last = 0;
  for (const row of [...calls.rows, ...calls.rowsPastImage]) {
    last = Math.max(last, Math.floor(row.target / size));
  }
  let end = Math.max(banking.firstBank, (last + 1) * size);
  let runtimeAreaStart = end;
  let runtimeAreaIsRead = false;
  const records = recordsStart(data.subarray(0, end));
  if (records !== undefined && records >= banking.firstBank) {
    end = Math.max(end, (Math.floor(records / size) + 1) * size);
    runtimeAreaStart = records;
    runtimeAreaIsRead = true;
  }
  if (end > EC_SLOT_LIMIT) return undefined;
  return { ...read, runtimeAreaStart, runtimeAreaIsRead, slotEnd: end };
}

/** Whether `pattern` stands at `at` in `bytes`; `undefined` is any byte. */
const stands = (bytes: Uint8Array, pattern: readonly (number | undefined)[], at: number): boolean =>
  at + pattern.length <= bytes.length &&
  pattern.every((byte, index) => byte === undefined || byte === bytes[at + index]);

/**
 * Where the firmware keeps its ring of 128-byte records: the address its code computes from the
 * record's number,
 *
 *     MOV R7,A; MOV B,#0x80; MUL AB; MOV R7,A; CLR A; ADD A,R7; MOV R7,A;
 *     MOV A,B; ADDC A,#hh; MOV R6,A; CLR A; ADDC A,#bb; MOV R5,A
 *
 * for bbhh00. Nothing where the code is not there, or gives two addresses.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.recordsStart
 */
function recordsStart(bytes: Uint8Array): number | undefined {
  const code = [
    0x75,
    0xf0,
    0x80,
    0xa4,
    0xff,
    0xe4,
    0x2f,
    0xff,
    0xe5,
    0xf0,
    0x34,
    undefined,
    0xfe,
    0xe4,
    0x34,
    undefined,
    0xfd,
  ];
  const starts = new Set<number>();
  for (let at = 0; at < bytes.length - code.length; at++) {
    if (bytes[at] !== 0x75 || !stands(bytes, code, at)) continue;
    starts.add(((bytes[at + 15] as number) << 16) | ((bytes[at + 11] as number) << 8));
  }
  return starts.size === 1 ? [...starts][0] : undefined;
}

/**
 * The stubs of the common code.
 *
 *     PUSH DPL; PUSH DPH; MOV DPTR,#register; MOVX A,@DPTR; POP DPH; POP DPL;
 *     PUSH ACC; MOV A,#lo; PUSH ACC; MOV A,#hi; PUSH ACC; PUSH DPL; PUSH DPH;
 *     MOV DPTR,#base; MOVX A,@DPTR; {ADD A,#d | CLR C; SUBB A,#d};
 *     MOV DPTR,#register; MOVX @DPTR,A; RET
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.stubs
 */
function pageStubs(common: Uint8Array, pages: ECCodeBankingPages): ECPageStub[] {
  const high = pages.register >> 8;
  const low = pages.register & 0xff;
  const head = [
    ...[0xc0, 0x82, 0xc0, 0x83, 0x90, high, low, 0xe0, 0xd0, 0x83, 0xd0, 0x82, 0xc0, 0xe0],
    ...[0x74, undefined, 0xc0, 0xe0, 0x74, undefined, 0xc0, 0xe0, 0xc0, 0x82, 0xc0, 0x83, 0x90],
    ...[pages.base >> 8, pages.base & 0xff, 0xe0],
  ];
  const tail = [0x90, high, low, 0xf0, 0x22];
  const plus = [0x24, undefined, ...tail];
  const less = [0xc3, 0x94, undefined, ...tail];
  const stubs: ECPageStub[] = [];
  for (let at = 0; at < common.length - head.length; at++) {
    if (common[at] !== 0xc0 || !stands(common, head, at)) continue;
    const end = at + head.length;
    let page: number;
    if (stands(common, plus, end)) page = pages.basePage + (common[end + 1] as number);
    else if (stands(common, less, end)) page = pages.basePage - (common[end + 2] as number);
    else continue;
    if (page < 0) continue;
    stubs.push({
      at,
      page,
      returnsTo: ((common[at + 19] as number) << 8) | (common[at + 15] as number),
    });
  }
  return stubs;
}

/**
 * The rows that end in code, and those that lead through rows back to themselves, with those
 * that lead into them: such a row calls nothing and is left as code.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.dropCircles
 */
function withoutCircles(rows: readonly ECPageRow[]): { rows: ECPageRow[]; dropped: number[] } {
  const next = new Map(rows.map((row) => [row.at, row.target]));
  const ends = new Map<number, boolean>();
  for (const row of rows) {
    const path = new Set<number>();
    let at = row.at;
    while (!ends.has(at) && !path.has(at)) {
      const target = next.get(at);
      if (target === undefined) break;
      path.add(at);
      at = target;
    }
    const ended = ends.get(at) ?? !next.has(at);
    for (const each of path) ends.set(each, ended);
  }
  return {
    rows: rows.filter((row) => ends.get(row.at) !== false),
    dropped: rows.filter((row) => ends.get(row.at) === false).map((row) => row.at),
  };
}

/**
 * The calls of `data`; nothing for a family whose pages are not selected this way.
 *
 * @upstream Packages/ECImage/Sources/ECImage/ECPageCalls.swift#ECPageCalls.init
 */
export function readECPageCalls(data: Uint8Array, family: ECChipFamily): ECPageCalls | undefined {
  const { banking } = family;
  const select = banking?.pages;
  if (banking === undefined || select === undefined) return undefined;
  const bytes = data.subarray(0, EC_SLOT_LIMIT);
  const common = Math.min(bytes.length, banking.firstBank);
  const window = banking.window.end - banking.window.start;
  const stubs = pageStubs(bytes.subarray(0, common), select);
  const pageOf = new Map(stubs.map((stub) => [stub.at, stub.page]));
  // An erased tail holds no code: a target there is past the module.
  let written = Math.min(bytes.length, family.runtimeAreaStart);
  while (written > 0 && bytes[written - 1] === 0xff) written -= 1;
  const found: ECPageRow[] = [];
  const rowsNotRead: number[] = [];
  const rowsPastImage: ECPageRow[] = [];
  for (let at = 0; at < common - 4; at++) {
    const jump = bytes[at + 3] as number;
    if (bytes[at] !== 0x90 || (jump & 0x1f) !== 0x01) continue;
    const stub = ((at + 5) & 0xf800) | ((jump & 0xe0) << 3) | (bytes[at + 4] as number);
    const page = pageOf.get(stub);
    if (page === undefined) continue;
    const address = ((bytes[at + 1] as number) << 8) | (bytes[at + 2] as number);
    const offset = page * window + address - banking.window.start;
    const isCommon = page * window < banking.firstBank && page * window !== banking.window.start;
    if (address < banking.window.start || address >= banking.window.end || isCommon) {
      rowsNotRead.push(at);
    } else if (offset >= bytes.length || (offset >= written && offset < family.runtimeAreaStart)) {
      rowsPastImage.push({ at, target: offset });
    } else {
      found.push({ at, target: offset });
    }
  }
  const { rows, dropped } = withoutCircles(found);
  const jumpAt = (at: number): number | undefined =>
    at + 3 <= common && bytes[at] === 0x02
      ? ((bytes[at + 1] as number) << 8) | (bytes[at + 2] as number)
      : undefined;
  const vectors: ECPageVector[] = [];
  const vectorsNotRead: number[] = [];
  const reach = bytes[1] ?? 0;
  const short =
    bytes.length > 2 && bytes[0] === 0x80 ? 2 + (reach > 0x7f ? reach - 0x100 : reach) : undefined; // SJMP
  const reset = jumpAt(0) ?? short;
  if (reset !== undefined && reset >= 0 && reset < common) {
    vectors.push({ at: 0, target: reset, name: "ResetEntry" });
  }
  const rule = family.interruptVectors;
  for (let number = 0; rule !== undefined && number < rule.count; number++) {
    const at = rule.base + number * rule.stride;
    const target = jumpAt(at);
    if (target === undefined) vectorsNotRead.push(at);
    else vectors.push({ at, target, name: `Isr_Vector${number}` });
  }
  return {
    stubs,
    rows,
    rowsNotRead: [...rowsNotRead, ...dropped].sort((a, b) => a - b),
    rowsPastImage,
    vectors,
    vectorsNotRead,
  };
}
