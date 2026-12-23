import { CodeAddress } from "@/core/codeAnalysis/codeArtifact";
import type {
  ECFlashArea,
  ECFlashElement,
  ECFlashField,
} from "@/core/codeAnalysis/ecFlashDataDecoder";
import { ECFlashDataDecoder } from "@/core/codeAnalysis/ecFlashDataDecoder";
import { FieldDisplay } from "@/core/codeAnalysis/fieldDisplay";
import type { AnalysisManifest, SHA256Digest } from "@/core/codeAnalysis/models";
import { ModuleRecords, reviewDisplaysIn, reviewTypesIn } from "@/core/codeAnalysis/moduleRecords";
import type { AppLanguage } from "@/core/localization/appLanguage";
import { LIn } from "@/core/localization/localization";
import { ECPartKind } from "@/firmware/ecImage/ecParts";
import type {
  DetailCell,
  DetailTable,
  DetailTableLink,
  DetailTableRowInfo,
  FieldHelp,
} from "@/tools/toolDetail";
import { withECRuntimeLinks } from "@/tools/uefi/uefiECRuntimeTables";

/**
 * A place in the code of the module the node `image` is: a click on the link opens its code
 * there.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFINodeDetail.swift#UEFIDetailTarget.code
 * @upstream-differs the one kind of target a UEFI table's (i) links to, where upstream's enum also
 * names a node and a range, which the web's tables carry as row targets instead
 */
export interface UEFICodeTarget {
  readonly kind: "code";
  readonly image: readonly number[];
  readonly address: bigint;
}

/** Whether a link's target is a place in the code. */
export const isUEFICodeTarget = (target: unknown): target is UEFICodeTarget =>
  typeof target === "object" &&
  target !== null &&
  (target as { kind?: unknown }).kind === "code" &&
  Array.isArray((target as { image?: unknown }).image) &&
  typeof (target as { address?: unknown }).address === "bigint";

/**
 * What the run-time data node shows: the decoded areas, or why there are none — the store has
 * no published review of this image's module.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.State
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.State.decoded
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.State.noReview
 */
export type ECRuntimeState =
  | { readonly kind: "decoded"; readonly areas: readonly ECFlashArea[] }
  | { readonly kind: "noReview" };

/** A row of the values' table before it is laid out: the label, the value and its (i). */
interface RuntimeField {
  readonly label: string;
  readonly value: string;
  readonly help: FieldHelp | undefined;
}

/**
 * An EC chip read's run-time data as the detail's rows, one per value the module's published
 * review lists: the name, the value and the value's meaning in a few words, and an (i) whose
 * popover holds what the review says in full, with links to the code that writes and reads it. A
 * log is a row per written slot, its (i) the event's full explanation. A field the review has not
 * named is shown and called unknown. Every word about a value is the review's
 * (`ECFlashDataDecoder`); this only lays them out.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail
 */
// help: panel.uefi.ec-runtime-data
export const UEFIECRuntimeDetail = {
  /**
   * The interpretation, apart from the node's own rows: a table of the values the review lists,
   * and a table per log; `image` is the EC image whose code the (i)'s links open.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.tables
   */
  tables(
    state: ECRuntimeState,
    image: readonly number[] | undefined,
    language: AppLanguage
  ): DetailTable[] {
    const title = LIn("Run-time data", language);
    if (state.kind !== "decoded") {
      return [
        {
          title,
          symbol: "list.bullet.rectangle",
          columns: [],
          rows: [],
          note: LIn(
            "The module's published review is not available: the values are not decoded.",
            language
          ),
        },
      ];
    }
    if (state.areas.length === 0) {
      return [
        {
          title,
          symbol: "list.bullet.rectangle",
          columns: [],
          rows: [],
          note: LIn("The module's review lists no flash data areas.", language),
        },
      ];
    }
    const values: { row: DetailCell[]; info: DetailTableRowInfo | undefined }[] = [];
    const logs: DetailTable[] = [];
    for (const area of state.areas) {
      const links = UEFIECRuntimeDetail.code(area, image, language);
      if (area.problem === undefined && area.elements[0]?.index !== undefined) {
        logs.push(UEFIECRuntimeDetail.logTable(area, links, language));
        continue;
      }
      for (const field of UEFIECRuntimeDetail.fields(area, language)) {
        const parts = field.value.split(" — ");
        values.push({
          row: [
            { text: field.label, tone: "plain" },
            { text: parts[0] ?? "", tone: "plain" },
            { text: parts.slice(1).join(" — "), tone: "quiet" },
          ],
          info: field.help === undefined ? undefined : { ...field.help, links },
        });
      }
    }
    const tables: DetailTable[] = [];
    if (values.length > 0) {
      tables.push({
        title,
        symbol: "list.bullet.rectangle",
        columns: [LIn("Value", language), LIn("Contents", language), LIn("Meaning", language)],
        rows: values.map((each) => each.row),
        linkColumn: -1,
        rowInfo: values.map((each) => each.info),
        infoColumn: 0,
      });
    }
    return [...tables, ...logs];
  },

  /**
   * A log: a row per written record, oldest first — its number, the event in bold with its (i),
   * the event's meaning in grey, and the record's other fields.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.logTable
   */
  logTable(
    area: ECFlashArea,
    links: readonly DetailTableLink[],
    language: AppLanguage
  ): DetailTable {
    const written = area.elements.filter((element) => !element.free);
    const rows: DetailCell[][] = [];
    const infos: (DetailTableRowInfo | undefined)[] = [];
    written.forEach((element, number) => {
      const event = element.fields.find((field) => field.isEnum);
      const others = element.fields.filter(
        (field) => field !== event && !field.name.startsWith("Slot")
      );
      let name: string;
      let meaning: string;
      if (event !== undefined && event.member !== undefined) {
        name = `${event.member} (${hex(event.value, 1)})`;
        meaning = UEFIECRuntimeDetail.brief(event.memberComment) ?? "";
      } else if (event !== undefined) {
        name = hex(event.value, 1);
        meaning = LIn("not in the review", language);
      } else {
        name = "";
        meaning = "";
      }
      rows.push([
        { text: `${number + 1}.`, tone: "plain" },
        { text: name, tone: "plain", isStrong: true },
        { text: meaning, tone: "quiet" },
        {
          text: others
            .flatMap((field) => {
              const shown = UEFIECRuntimeDetail.shown(field);
              return shown === undefined ? [] : [`${field.name} ${shown}`];
            })
            .join(", "),
          tone: "plain",
        },
      ]);
      const paragraphs: string[] = [];
      if (event !== undefined && event.memberComment !== undefined) {
        paragraphs.push(event.memberComment);
      } else if (event !== undefined) {
        paragraphs.push(
          LIn(
            "The value %1$@ is not a member of %2$@ in the review.",
            language,
            hex(event.value, 1),
            event.type
          )
        );
      }
      // A value that means no value is left out, words and all.
      for (const field of others) {
        if (field.comment === undefined) continue;
        const value = UEFIECRuntimeDetail.shown(field);
        if (value === undefined) continue;
        paragraphs.push(`${field.name} ${value}: ${field.comment}`);
      }
      paragraphs.push(
        `${LIn("Slot %1$@ at %2$@", language, String(element.index ?? 0), hex(element.offset, 0))}. ${UEFIECRuntimeDetail.bytes(element.raw, language)}`
      );
      const help = UEFIECRuntimeDetail.help(event?.member ?? name, paragraphs, language);
      infos.push(help === undefined ? undefined : { ...help, links });
    });
    let note = LIn(
      "%1$@ of %2$@ records written",
      language,
      String(written.length),
      String(area.elements.length)
    );
    if (area.meaning !== undefined) note += `. ${area.meaning}`;
    return {
      title: `${hex(area.address, 0)} · ${area.format}`,
      symbol: "list.number",
      columns: ["#", LIn("Event", language), LIn("Meaning", language), LIn("Data", language)],
      rows,
      linkColumn: -1,
      note,
      rowInfo: infos,
      infoColumn: 1,
    };
  },

  /**
   * A field the review has not named: Ghidra's padding and placeholders.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.isUnnamed
   */
  isUnnamed(name: string): boolean {
    return (
      name.startsWith("Unused") ||
      name.startsWith("Unknown") ||
      name.startsWith("field_") ||
      name.startsWith("padding")
    );
  },

  /**
   * A comment's first sentence, for the row: what the value means in a few words. The whole
   * comment is in the (i).
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.brief
   */
  brief(comment: string | undefined): string | undefined {
    if (comment === undefined || comment.length === 0) return undefined;
    let end = comment.length;
    for (const stop of [". ", "; "]) {
      const at = comment.indexOf(stop);
      if (at >= 0 && at < end) end = at;
    }
    let text = comment.slice(0, end);
    if (text.endsWith(".")) text = text.slice(0, -1);
    const characters = Array.from(text);
    if (characters.length > 80) text = `${characters.slice(0, 78).join("")}…`;
    return text;
  },

  /**
   * A value as the review's display says; undefined when the display says it means no value.
   * Without a display, one rule for every field: hex — a bit field as `0x1`, a whole field at
   * its width (`0x03`).
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.shown
   */
  shown(field: ECFlashField): string | undefined {
    const display = field.display;
    if (display !== undefined && display.kind !== "enum" && display.kind !== "text") {
      return FieldDisplay.text(display, field.value, 1);
    }
    return field.bits !== undefined
      ? `0x${field.value.toString(16).toUpperCase()}`
      : hex(field.value, 1);
  },

  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.valueText */
  valueText(field: ECFlashField, language: AppLanguage): string {
    let text = UEFIECRuntimeDetail.shown(field) ?? "—";
    if (UEFIECRuntimeDetail.isUnnamed(field.name) && field.comment === undefined) {
      return `${text} — ${LIn("unknown", language)}`;
    }
    if (field.member !== undefined) {
      text += ` ${field.member}`;
      const brief = UEFIECRuntimeDetail.brief(field.memberComment);
      if (brief !== undefined) text += ` — ${brief}`;
    } else if (field.isEnum) {
      text += ` — ${LIn("not in the review", language)}`;
    } else {
      // A number's explanation is its field's comment, as an enum value's is its member's.
      const brief = UEFIECRuntimeDetail.brief(field.comment);
      if (brief !== undefined) text += ` — ${brief}`;
    }
    return text;
  },

  /**
   * What the review says of the area itself, for its rows' (i).
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.areaNotes
   */
  areaNotes(area: ECFlashArea, language: AppLanguage): string[] {
    const notes: string[] = [];
    if (area.problem?.kind === "pastTheEnd") {
      notes.push(LIn("The area lies past the end of the read.", language));
    } else if (area.problem?.kind === "unknownType") {
      notes.push(LIn("The review defines no type %1$@.", language, area.problem.name));
    }
    if (area.meaning !== undefined) notes.push(area.meaning);
    if (area.note !== undefined) notes.push(area.note);
    if (area.erased) notes.push(LIn("Every byte is erased (FF).", language));
    if (area.confidence !== undefined) {
      notes.push(`${LIn("Confidence", language)}: ${area.confidence}`);
    }
    return notes;
  },

  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.help */
  help(
    identifier: string,
    paragraphs: readonly string[],
    language: AppLanguage
  ): FieldHelp | undefined {
    const text = paragraphs.filter((each) => each.length > 0).join("\n\n");
    if (text.length === 0) return undefined;
    return { identifier, text, buttonName: LIn("What the review says", language) };
  },

  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.bytes */
  bytes(raw: Uint8Array, language: AppLanguage): string {
    return `${LIn("Bytes", language)}: ${Array.from(raw, (byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join(" ")}`;
  },

  /** @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.fields */
  fields(area: ECFlashArea, language: AppLanguage): RuntimeField[] {
    const place = hex(area.address, 0);
    const notes = UEFIECRuntimeDetail.areaNotes(area, language);
    if (area.problem !== undefined) {
      return [
        {
          label: place,
          value: area.format,
          help: UEFIECRuntimeDetail.help(area.format, notes, language),
        },
      ];
    }
    const element: ECFlashElement | undefined = area.elements[0];
    if (element === undefined) return [];
    // A value of its own: a row per field, the unnamed ones too.
    return element.fields.map((field) => {
      const name = element.fields.length === 1 ? area.format : field.name;
      const paragraphs: string[] = [];
      if (field.comment !== undefined) paragraphs.push(field.comment);
      if (UEFIECRuntimeDetail.isUnnamed(field.name) && field.comment === undefined) {
        paragraphs.push(LIn("The review does not say what this field holds.", language));
      }
      if (field.member !== undefined && field.memberComment !== undefined) {
        paragraphs.push(`${field.member} (${hex(field.value, 1)}): ${field.memberComment}`);
      }
      paragraphs.push(...notes);
      paragraphs.push(UEFIECRuntimeDetail.bytes(element.raw, language));
      return {
        label: `${place} ${name}`,
        value: UEFIECRuntimeDetail.valueText(field, language),
        help: UEFIECRuntimeDetail.help(name, paragraphs, language),
      };
    });
  },

  /**
   * The code that writes and reads the area, the review's evidence: a link per address, which
   * opens the code there.
   *
   * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.code
   */
  code(
    area: ECFlashArea,
    image: readonly number[] | undefined,
    language: AppLanguage
  ): DetailTableLink[] {
    const places = [
      ...area.writers.map((place) => [LIn("Writes", language), place] as const),
      ...area.readers.map((place) => [LIn("Reads", language), place] as const),
    ];
    if (places.length === 0) return [];
    if (image === undefined) return [];
    return places.flatMap(([verb, place]) => {
      const address = CodeAddress.fromHex(place);
      if (address === undefined) return [];
      const target: UEFICodeTarget = { kind: "code", image, address: address.value };
      return [{ text: `${verb} ${place}`, target }];
    });
  },
};

/**
 * `value` in hex, at least `width` bytes of digits.
 *
 * @upstream Modules/UEFITool/Sources/UEFITool/UEFIECRuntimeDetail.swift#UEFIECRuntimeDetail.hex
 */
function hex(value: bigint | number, width: number): string {
  return `0x${value
    .toString(16)
    .toUpperCase()
    .padStart(Math.max(width, 1) * 2, "0")}`;
}

/**
 * The run-time data of the chip read whose EC image the store has analysed as `manifest`,
 * decoded through the published review the manifest's reading names: `noReview` without a
 * manifest, without a review, or where the review cannot be read. `bytes` is the chip read from
 * the image's first byte, so an area's address is its offset in it.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.decodeECRuntime
 * @upstream-differs the review document read once through the tools' seam (`CodeAnalyses.object`)
 * and its records, types and displays read from it, where upstream opens the store three times
 */
export async function decodeECRuntime(
  manifest: AnalysisManifest | undefined,
  bytes: Uint8Array,
  object: (digest: SHA256Digest) => Promise<Uint8Array>
): Promise<ECRuntimeState> {
  const digest = manifest?.reading?.review;
  if (digest === undefined) return { kind: "noReview" };
  let document: Uint8Array;
  let records: ModuleRecords;
  try {
    document = await object(digest);
    records = ModuleRecords.of(document);
  } catch {
    return { kind: "noReview" };
  }
  const types = reviewTypesIn(document);
  if (types === undefined) return { kind: "noReview" };
  const displays = reviewDisplaysIn(document) ?? {};
  return {
    kind: "decoded",
    areas: ECFlashDataDecoder.decode(
      records,
      new Map(Object.entries(types)),
      bytes,
      new Map(
        Object.entries(displays).map(([type, fields]) => [type, new Map(Object.entries(fields))])
      )
    ),
  };
}

/**
 * Where a node's run-time data is: the run-time data part of an EC chip read, or one of its
 * areas — the part's id, and the EC image's it is a part of. Undefined for any other node.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.ecRuntimeTables
 */
export function ecRuntimePlace(node: {
  readonly id: readonly number[];
  readonly kind: string;
  readonly subtype?: number | undefined;
}):
  | {
      readonly isPart: boolean;
      readonly part: readonly number[];
      readonly image: readonly number[];
    }
  | undefined {
  const isPart = node.kind === "ecImagePart" && node.subtype === ECPartKind.runtimeData;
  if (!isPart && node.kind !== "ecRuntimeArea") return undefined;
  const part = isPart ? node.id : node.id.slice(0, -1);
  if (part.length === 0) return undefined;
  return { isPart, part, image: part.slice(0, -1) };
}

/**
 * The detail's tables with the review's part of the run-time data: where the built-in parser
 * read the chip read (its tables in `tables`), the links of the review's areas to the code
 * that writes and reads them, by each area's address; where it could not, for the part itself,
 * the run-time data decoded through the review. `state` is undefined while the review is being
 * read.
 *
 * @upstream Modules/UEFITool/Sources/UEFIToolUI/UEFIToolModule.swift#UEFIToolSession.ecRuntimeTables
 * @upstream-differs the built-in parser's tables come from the worker with the rest of the
 * detail, each row saying the area it is (`DetailTable.linkAddresses`); the review is read here,
 * where the analyses are, and its links are put on them
 */
// help: panel.uefi.ec-runtime-data
export function withECRuntimeReview(
  tables: readonly DetailTable[],
  place: { readonly isPart: boolean; readonly image: readonly number[] },
  state: ECRuntimeState | undefined,
  language: AppLanguage
): readonly DetailTable[] {
  if (tables.some((table) => table.linkAddresses !== undefined)) {
    if (state?.kind !== "decoded") return tables;
    const links = new Map<number, DetailTableLink[]>();
    for (const area of state.areas) {
      links.set(area.address, UEFIECRuntimeDetail.code(area, place.image, language));
    }
    return tables.map((table) => withECRuntimeLinks(table, links));
  }
  if (!place.isPart || state === undefined) return tables;
  return [...tables, ...UEFIECRuntimeDetail.tables(state, place.image, language)];
}
