import { L } from "@/core/localization/localization";
import { TintedSymbol } from "@/ui/theme/TintedSymbol";

/**
 * A warning above what it is about: a yellow plate with the warning sign and the words. Several
 * warnings share one plate and are listed in it. The code panel's New plate has the same ground and
 * edge (`--code-new-mark-banner`).
 *
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolNoticeBanner.swift#ToolNoticeBanner
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolNoticeBanner.swift#ToolNoticeBanner.init
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolNoticeBanner.swift#ToolNoticeBanner.notices
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolNoticeBanner.swift#ToolNoticeBanner.ground
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolNoticeBanner.swift#ToolNoticeBanner.edge
 * @upstream Packages/ToolModuleKit/Sources/ToolModuleKit/ToolNoticeBanner.swift#ToolNoticeBanner.cornerRadius
 */
export function ToolNoticeBanner({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <div className="tool-notice-banner" role="note">
      <TintedSymbol
        name="exclamationmark.triangle.fill"
        color="var(--semantic-caution)"
        label={L("Warning")}
        className="tool-notice-sign"
      />
      {notices.length === 1 ? (
        <p>{notices[0]}</p>
      ) : (
        <ul>
          {notices.map((notice) => (
            <li key={notice}>{notice}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
