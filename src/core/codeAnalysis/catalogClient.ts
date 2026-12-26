import { CatalogBook } from "@/core/codeAnalysis/catalog";
import {
  DecodingError,
  Keyed,
  type Read,
  readArray,
  readInt,
  readString,
  swiftJSONString,
} from "@/core/codeAnalysis/json";
import { ReviewProgress, SHA256Digest } from "@/core/codeAnalysis/models";
import { decodeUtf8, encodeUtf8 } from "@/core/text/utf";

/**
 * A firmware's modules by readiness.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Counts
 */
export interface CatalogCounts {
  readonly mechanical: number;
  readonly partial: number;
  readonly complete: number;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Counts.total */
export const catalogTotal = (counts: CatalogCounts): number =>
  counts.mechanical + counts.partial + counts.complete;

/**
 * A device a dump was read from.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Device
 */
export interface CatalogDevice {
  readonly id: string;
  readonly vendor?: string | undefined;
  readonly model?: string | undefined;
  readonly note?: string | undefined;
}

/**
 * One module of the catalogue.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Module
 * @upstream-differs the digest as its hex, checked: the rows cross to a page
 */
export interface CatalogModule {
  readonly module: string;
  readonly name: string;
  readonly readiness: ReviewProgress;
  /** `EC` for an EC image; undefined for a UEFI module. */
  readonly kind?: string | undefined;
  readonly revision?: number | undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Firmware */
export interface CatalogFirmware {
  readonly id: string;
  /** `uefi` or `ec`. */
  readonly profile: string;
  readonly version?: string | undefined;
  /** "BIOS dump", "EC dump" or "Not identified" where no version is known. */
  readonly instance?: string | undefined;
  readonly chip?: string | undefined;
  readonly counts: CatalogCounts;
  readonly modules?: readonly CatalogModule[] | undefined;
}

/**
 * What the server calls it: its version, or the instance's name.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Firmware.title
 */
export const catalogFirmwareTitle = (firmware: CatalogFirmware): string =>
  firmware.version ?? firmware.instance ?? firmware.id;

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Firmware.isEC */
export const isECFirmware = (firmware: CatalogFirmware): boolean => firmware.profile === "ec";

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Module.isEC */
export const isECModule = (module: CatalogModule): boolean => module.kind === "EC";

/**
 * A board's node: the board, or the board and a model where the board's firmware differ between
 * models; `title` says which.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Board
 */
export interface CatalogBoard {
  readonly id: string;
  readonly board: string;
  readonly model?: string | undefined;
  readonly title: string;
  readonly firmware: readonly CatalogFirmware[];
  /**
   * The devices the board's firmware were read from: a laptop's maker and model where the console
   * was told them. Undefined from a server that does not say.
   */
  readonly devices?: readonly CatalogDevice[] | undefined;
}

/** The boards, and the counts of the modules with no board. */
export interface CatalogOverview {
  readonly boards: readonly CatalogBoard[];
  readonly unknown: CatalogCounts;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Page */
interface Page {
  readonly catalogueVersion: number;
  readonly boards: CatalogBoard[] | undefined;
  readonly unknown: CatalogCounts | undefined;
  readonly firmware: CatalogFirmware | undefined;
  readonly modules: CatalogModule[] | undefined;
  readonly next: string | undefined;
}

/**
 * The words the catalogue has for a readiness.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogAnswer.swift#ReviewProgress.catalogName
 */
const catalogReadiness: Read<ReviewProgress> = (value, path) => {
  const word = readString(value, path);
  if (!Object.hasOwn(ReviewProgress, word)) throw new DecodingError(`no readiness ${word}`, path);
  return ReviewProgress[word as keyof typeof ReviewProgress];
};

const readCounts: Read<CatalogCounts> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    mechanical: c.decode("mechanical", readInt),
    partial: c.decode("partial", readInt),
    complete: c.decode("complete", readInt),
  };
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Module.init */
const readModule: Read<CatalogModule> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    module: c.decode("module", SHA256Digest.decode).hex,
    name: c.decode("name", readString),
    readiness: c.decode("readiness", catalogReadiness),
    kind: c.decodeIfPresent("kind", readString),
    revision: c.decodeIfPresent("revision", readInt),
  };
};

const readFirmware: Read<CatalogFirmware> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    id: c.decode("id", readString),
    profile: c.decode("profile", readString),
    version: c.decodeIfPresent("version", readString),
    instance: c.decodeIfPresent("instance", readString),
    chip: c.decodeIfPresent("chip", readString),
    counts: c.decode("counts", readCounts),
    modules: c.decodeIfPresent("modules", readArray(readModule)),
  };
};

const readDevice: Read<CatalogDevice> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    id: c.decode("id", readString),
    vendor: c.decodeIfPresent("vendor", readString),
    model: c.decodeIfPresent("model", readString),
    note: c.decodeIfPresent("note", readString),
  };
};

const readBoard: Read<CatalogBoard> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    id: c.decode("id", readString),
    board: c.decode("board", readString),
    model: c.decodeIfPresent("model", readString),
    title: c.decode("title", readString),
    firmware: c.decode("firmware", readArray(readFirmware)),
    devices: c.decodeIfPresent("devices", readArray(readDevice)),
  };
};

const readPage: Read<Page> = (value, path) => {
  const c = Keyed.of(value, path);
  return {
    catalogueVersion: c.decode("catalogue_version", readInt),
    boards: c.decodeIfPresent("boards", readArray(readBoard)),
    unknown: c.decodeIfPresent("unknown", readCounts),
    firmware: c.decodeIfPresent("firmware", readFirmware),
    modules: c.decodeIfPresent("modules", readArray(readModule)),
    next: c.decodeIfPresent("next", readString),
  };
};

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.ModulePage */
interface ModulePage {
  readonly catalogueVersion: number;
  /** The firmware each link names, by id. */
  readonly linked: readonly (string | undefined)[];
  readonly next: string | undefined;
}

const readModulePage: Read<ModulePage> = (value, path) => {
  const c = Keyed.of(value, path);
  const named: Read<string> = (each, at) => Keyed.of(each, at).decode("id", readString);
  const link: Read<string | undefined> = (each, at) =>
    Keyed.of(each, at).decodeIfPresent("firmware", named);
  return {
    catalogueVersion: c.decode("catalogue_version", readInt),
    linked: c.decodeIfPresent("links", readArray(link)) ?? [],
    next: c.decodeIfPresent("next", readString),
  };
};

/**
 * The catalogue's version is not the one this build reads: the tree would be a guess, so there is
 * none.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.OtherVersion
 */
export class CatalogOtherVersion extends Error {
  readonly server: number;
  readonly reader: number;

  constructor(server: number, reader: number) {
    super(`the catalogue is of version ${server}, not ${reader}`);
    this.name = "CatalogOtherVersion";
    this.server = server;
    this.reader = reader;
  }

  /**
   * The server writes a newer catalogue than this build reads.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.OtherVersion.serverIsNewer
   */
  get serverIsNewer(): boolean {
    return this.server > this.reader;
  }
}

/**
 * The answer names a page already read as the one that follows: read on, it would never end. An
 * error of the answer, told as the reader found it — a place in the JSON — as every one is here.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.SamePageAgain
 */
export class CatalogSamePageAgain extends DecodingError {
  constructor() {
    super("a page already read", "catalogue.next");
    this.name = "CatalogSamePageAgain";
  }
}

/** The arguments of one question, before `limit` and `after`. */
type Question = Readonly<Record<string, string | boolean>>;

/**
 * The catalogue as a reader of `code_catalog` sees it (TOOL_CONTRACTS §20): the answer's JSON
 * decoded, and the pages read to the end. The Analysis Server tab draws its tree from it: the
 * boards and their firmware first, with counts only; a firmware's modules when the firmware is
 * opened; the modules with no board when "Unknown" is. What a module is — its summary, its code —
 * is read only when the reader asks for it, from the store, not from here.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient
 */
export class CatalogClient {
  private readonly call: (arguments_: Uint8Array) => Promise<Uint8Array>;
  private readonly isStalePage: (error: unknown) => boolean;

  /**
   * `call` is one call of `code_catalog`: its arguments as JSON, its answer as JSON. `isStalePage`
   * tells a `stale_page` refusal: the catalogue changed between two pages, and the read starts
   * again without `after`.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.init
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.Call
   */
  constructor(
    call: (arguments_: Uint8Array) => Promise<Uint8Array>,
    isStalePage: (error: unknown) => boolean = () => false
  ) {
    this.call = call;
    this.isStalePage = isStalePage;
  }

  /**
   * The boards, each with its firmware and their counts, and the counts of the modules with no
   * board.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.overview
   */
  async overview(): Promise<CatalogOverview> {
    const pages = await this.pages({}, readPage);
    return {
      boards: pages.flatMap((page) => page.boards ?? []),
      unknown: pages.findLast((page) => page.unknown !== undefined)?.unknown ?? {
        mechanical: 0,
        partial: 0,
        complete: 0,
      },
    };
  }

  /**
   * The modules one firmware holds, in the server's order.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.modules
   */
  async modules(firmware: string): Promise<CatalogModule[]> {
    const pages = await this.pages({ firmware }, readPage);
    return pages.flatMap((page) => page.firmware?.modules ?? []);
  }

  /**
   * The published modules no board holds yet.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.unknownModules
   */
  async unknownModules(): Promise<CatalogModule[]> {
    const pages = await this.pages({ unknown: true }, readPage);
    return pages.flatMap((page) => page.modules ?? []);
  }

  /**
   * The ids of the firmware a module stands under, as the tree lists it: those its links name
   * (`module`). A source — a dump it was found in — ties nothing by itself. Empty for a module no
   * board holds yet.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.firmwareIDs
   */
  async firmwareIDs(module: SHA256Digest): Promise<Set<string>> {
    const pages = await this.pages({ module: module.hex }, readModulePage);
    return new Set(pages.flatMap((page) => page.linked).filter((id) => id !== undefined));
  }

  /**
   * Every page of one question. A catalogue that changes between pages is read again from its
   * first page, once; a second change is the caller's to retry.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.pages
   */
  private async pages<P extends { catalogueVersion: number; next: string | undefined }>(
    question: Question,
    read: Read<P>
  ): Promise<P[]> {
    try {
      return await this.pagesOnce(question, read);
    } catch (error) {
      if (!this.isStalePage(error)) throw error;
      return this.pagesOnce(question, read);
    }
  }

  /**
   * `next`, the page an answer names as the one that follows, unless it is one already read.
   *
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.following
   */
  private static following(next: string | undefined, read: Set<string>): string | undefined {
    if (next !== undefined) {
      if (read.has(next)) throw new CatalogSamePageAgain();
      read.add(next);
    }
    return next;
  }

  /**
   * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/CatalogClient.swift#CatalogClient.pagesOnce
   */
  private async pagesOnce<P extends { catalogueVersion: number; next: string | undefined }>(
    question: Question,
    read: Read<P>
  ): Promise<P[]> {
    const pages: P[] = [];
    const asked = new Set<string>();
    let after: string | undefined;
    do {
      const request = { ...question, limit: 200, ...(after === undefined ? {} : { after }) };
      const answer = await this.call(encodeUtf8(swiftJSONString(request, { sortedKeys: true })));
      const page = read(JSON.parse(decodeUtf8(answer)), "catalogue");
      if (page.catalogueVersion !== CatalogBook.currentSchema) {
        throw new CatalogOtherVersion(page.catalogueVersion, CatalogBook.currentSchema);
      }
      pages.push(page);
      after = CatalogClient.following(page.next, asked);
    } while (after !== undefined);
    return pages;
  }
}
