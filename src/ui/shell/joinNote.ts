import type { JoinPosition } from "@/core/document/binaryDocument";
import { L } from "@/core/localization/localization";
import { fileByteCountText } from "@/core/text/fileByteCount";

/**
 * The transient status line after a join (§22.2): both sources and the total size, the way the
 * app reports a search result, before the line yields back.
 *
 * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.join
 */
export function joinNote(
  position: JoinPosition,
  sourceName: string,
  originalName: string,
  total: number
): string {
  const size = fileByteCountText(total);
  return position === "start"
    ? L("Inserted %1$@ before %2$@. Total: %3$@.", sourceName, originalName, size)
    : L("Appended %1$@ after %2$@. Total: %3$@.", sourceName, originalName, size);
}

/**
 * What a join of nothing says: a file with no bytes, or a pane with none, named.
 *
 * @upstream ByteRipperApp/Window/SurfaceHost+Joining.swift#SurfaceHost.join
 */
export function joinEmptyAlert(
  fromFile: boolean,
  sourceName: string
): { readonly title: string; readonly message: string } {
  return {
    title: fromFile ? L("File is empty") : L("Pane is empty"),
    message: L("“%1$@” has no bytes to join.", sourceName),
  };
}
