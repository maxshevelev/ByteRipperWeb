import { L } from "@/core/localization/localization";

/**
 * A file the user picked, already read.
 *
 * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolFile.swift#ToolFile
 */
export interface ToolFile {
  /**
   * The file's name, without its path — what a tool-module shows and what it can build a
   * suggested name from.
   *
   * @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolFile.swift#ToolFile.name
   */
  readonly name: string;
  /** @upstream Packages/ToolModuleCore/Sources/ToolModuleCore/ToolFile.swift#ToolFile.bytes */
  readonly bytes: Uint8Array;
}

/**
 * The largest file a tool-module may be handed. A component to place inside a dump is measured
 * in kilobytes; the cap is here so a mistaken pick — a disk image, a video — is refused with a
 * sentence rather than read into memory whole.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#ToolFileLimit
 */
export const ToolFileLimit = {
  /** @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#ToolFileLimit.standard */
  standard: 64 * 1024 * 1024,
  /**
   * The cap in force, so a test can move it under a small file instead of writing a 64 MiB
   * fixture.
   *
   * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#ToolFileLimit.inForce
   */
  inForce: 64 * 1024 * 1024,
};

/**
 * Asks the user for a file and hands back its name and bytes, for `ToolContext.requestFile`.
 *
 * The picker is the app's, deliberately: choosing a file is the app's chrome, and a tool-module
 * never has to decide for itself how big a file is worth reading to get what it asked for. It
 * gets bytes. A plain file input, which works in every browser: the file is only ever read.
 *
 * `kinds` are the extensions offered, none for any file. A file over the cap is refused, by its
 * size alone, before a byte of it is read; one that cannot be read says so. Either way, and when
 * the picker is dismissed, nothing comes back — and the next pick is a picker of its own.
 *
 * @upstream ByteRipperApp/Fragments/PanelDockTab+Shared.swift#PanelDockTab.requestFileForTool
 * @upstream-differs the alert is handed in: a tool's shared code presents nothing of the
 *   workspace's itself
 */
export function pickToolFile(
  kinds: readonly string[],
  presentAlert: (title: string, message: string, outcome?: "problem") => void
): Promise<ToolFile | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (kinds.length > 0) input.accept = kinds.map((kind) => `.${kind}`).join(",");
    input.style.display = "none";

    // A picker the user closes fires no `change` event in most browsers, so the element would
    // stay in the document for the life of the page. `cancel` covers the browsers that have it,
    // and the rest are tidied when the pick ends.
    const finish = (picked: ToolFile | undefined) => {
      input.remove();
      resolve(picked);
    };
    input.addEventListener("cancel", () => finish(undefined));
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file === undefined) {
        finish(undefined);
        return;
      }
      if (file.size > ToolFileLimit.inForce) {
        presentAlert(
          L("That file is too large"),
          L(
            "“%1$@” is %2$@ bytes. A tool can be handed at most %3$@ bytes.",
            file.name,
            String(file.size),
            String(ToolFileLimit.inForce)
          )
        );
        finish(undefined);
        return;
      }
      void file
        .arrayBuffer()
        .then((buffer) => finish({ name: file.name, bytes: new Uint8Array(buffer) }))
        .catch((error: unknown) => {
          presentAlert(
            L("Could not read the file."),
            error instanceof Error ? error.message : String(error),
            "problem"
          );
          finish(undefined);
        });
    });

    document.body.append(input);
    input.click();
  });
}
