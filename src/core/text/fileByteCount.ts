import type { AppLanguage } from "@/core/localization/appLanguage";
import { currentLanguage } from "@/core/localization/localization";

/**
 * A file's size as macOS writes one in passing: "4 KB", "2.1 MB", "4.29 GB" — what upstream's
 * `ByteCountFormatter.string(fromByteCount:countStyle: .file)` gives, in the app's language.
 *
 * Decimal units, a thousand bytes to the kilobyte, as the Finder counts a file. Below a kilobyte
 * the bytes are counted; a kilobyte is whole, a megabyte has one decimal and every larger unit
 * two, rounded half up, with trailing zeros dropped ("1 MB", "1.01 GB"); a count that rounds to a
 * thousand of a unit is one of the next ("999 KB", then "1 MB" from 999 500).
 *
 * The words and the separators are Foundation's, read off its output in a bundle localized for the
 * four languages upstream's `Info.plist` names (`CFBundleLocalizations`): English "Zero KB",
 * "1 byte", "2 bytes"; Russian "0 КБ", "1 Б", "2,1 МБ"; German "0 KB", "1 Byte", "2,1 MB";
 * Ukrainian "0 КБ", "1 байт", "2 Б", "2,1 МБ". They are the formatter's and not the catalogue's,
 * which has none of them, so they stand here rather than in a `.strings` file.
 *
 * @web-only Foundation's `ByteCountFormatter` with `countStyle: .file`, which a page has not;
 * upstream calls it where a join, a duplicate or a compression names a size
 * (`SurfaceHost.join`). Upstream's follows the language macOS is set to, this the app's
 */
export function fileByteCountText(
  bytes: number,
  language: AppLanguage = currentLanguage()
): string {
  const words = WORDS[language];
  if (bytes <= 0) return words.zero;
  if (bytes < 1000) return `${bytes} ${bytes === 1 ? words.byte : words.bytes}`;
  const count = BigInt(Math.trunc(bytes));
  for (let unit = 1; unit <= words.units.length; unit++) {
    const decimals = unit === 1 ? 0 : unit === 2 ? 1 : 2;
    const scale = 10n ** BigInt(decimals);
    const divisor = 1000n ** BigInt(unit);
    // Half up, in integers: the count is exact past 2^53 bytes, where a double is not.
    const scaled = (count * scale * 2n + divisor) / (divisor * 2n);
    if (scaled >= 1000n * scale && unit < words.units.length) continue;
    const whole = scaled / scale;
    const fraction = (scaled % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
    const number = fraction === "" ? `${whole}` : `${whole}${words.decimal}${fraction}`;
    return `${number} ${words.units[unit - 1]}`;
  }
  return `${bytes} ${words.bytes}`;
}

interface Words {
  readonly zero: string;
  readonly byte: string;
  readonly bytes: string;
  readonly decimal: string;
  /** Kilobyte to exabyte. */
  readonly units: readonly string[];
}

const WORDS: { readonly [language in AppLanguage]: Words } = {
  en: {
    zero: "Zero KB",
    byte: "byte",
    bytes: "bytes",
    decimal: ".",
    units: ["KB", "MB", "GB", "TB", "PB", "EB"],
  },
  ru: {
    zero: "0 КБ",
    byte: "Б",
    bytes: "Б",
    decimal: ",",
    units: ["КБ", "МБ", "ГБ", "ТБ", "ПБ", "ЭБ"],
  },
  de: {
    zero: "0 KB",
    byte: "Byte",
    bytes: "Byte",
    decimal: ",",
    units: ["KB", "MB", "GB", "TB", "PB", "EB"],
  },
  uk: {
    zero: "0 КБ",
    byte: "байт",
    bytes: "Б",
    decimal: ",",
    units: ["КБ", "МБ", "ГБ", "ТБ", "ПБ", "ЕБ"],
  },
};
