; ByteRipper's additions to electron-builder's assisted NSIS installer. The file
; is picked up by its name (build/installer.nsh) and included at the head of
; the installer's script and of its uninstaller's.
;
; A first installation is the ordinary Windows wizard: who it is for, the
; folder, the progress, and a finish page that offers to start the app, with
; Back / Next / Cancel throughout. An update started from Help ▸ Check for
; Update… (desktop/update.cjs passes `--updated`) asks nothing: it keeps the
; installation it replaces, shows only its progress — in a window cut down to
; the progress bar, with no buttons — and starts the new build. Both, and the
; uninstaller, follow the Windows colour mode (installerTheme.nsh).

; The installer's window declares that it draws for the screen's own scale.
; Without it Windows takes the window for a 96 DPI one and stretches it as a
; picture at 125 % and above, which is what blurred the text and showed pixels.
ManifestDPIAware true

!include "installerTheme.nsh"

; Where each page gets its dark colours: electron-builder's pages offer no
; callback of their own, so each is reached through the macro electron-builder
; inserts just before it. This one stands before the page that asks for whom
; the installation is.
!macro customWelcomePage
  !insertmacro BR_THEME_FUNCTIONS ""
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW brThemePage
!macroend

; An update installs over the installation it replaces — the one the registry
; names, which initMultiUser has read by now — rather than asking for whom.
; Only if there is none for the current user is it the one for all users; that
; one is in Program Files, so Windows asks for elevation, as for any program
; installed there.
!macro customInstallMode
  ${if} ${isUpdated}
    ${if} $hasPerUserInstallation == "1"
      StrCpy $isForceCurrentInstall "1"
    ${elseif} $hasPerMachineInstallation == "1"
      StrCpy $isForceMachineInstall "1"
    ${else}
      StrCpy $isForceCurrentInstall "1"
    ${endif}
  ${endif}
!macroend

; An update's progress page has nothing to press: Back, Next and Cancel stay
; disabled throughout. So for an update the page shows without them, and
; without the line and the name above them, and the window ends a margin below
; the progress bar. electron-builder inserts this macro just before its
; progress page, so the callback defined here is that page's.
!macro hideParentItem ID
  GetDlgItem $0 $HWNDPARENT ${ID}
  ShowWindow $0 ${SW_HIDE}
!macroend

; (The function is defined inside the macro because the macro is inserted
; after LogicLib is, and this file before.)
!macro customPageAfterChangeDir
  Function compactUpdateWindow
    ${ifNot} ${isUpdated}
      Return
    ${endif}
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9

    ; Back, Next, Cancel; the line above them; the name drawn on it (and its shadow).
    !insertmacro hideParentItem 3
    !insertmacro hideParentItem 1
    !insertmacro hideParentItem 2
    !insertmacro hideParentItem 1035
    !insertmacro hideParentItem 1028
    !insertmacro hideParentItem 1256

    ; The window's frame and the progress bar, in screen pixels.
    FindWindow $1 "#32770" "" $HWNDPARENT
    GetDlgItem $1 $1 1004
    System::Call "*(i, i, i, i) p.r9"
    System::Call "user32::GetWindowRect(p $HWNDPARENT, p r9)"
    System::Call "*$9(i .r2, i .r3, i .r4, i .r5)"
    System::Call "user32::GetWindowRect(p r1, p r9)"
    System::Call "*$9(i, i .r6, i, i .r7)"
    ; The frame's border below the client area: the window's bottom less the
    ; client area's bottom, both on the screen.
    System::Call "user32::GetClientRect(p $HWNDPARENT, p r9)"
    System::Call "*$9(i, i, i, i .r8)"
    System::Call "*$9(i 0, i r8)"
    System::Call "user32::ClientToScreen(p $HWNDPARENT, p r9)"
    System::Call "*$9(i, i .r8)"
    System::Free $9

    ; New height: down to the bar, a margin the bar's own height, the border.
    IntOp $0 $7 - $6
    IntOp $1 $5 - $8
    IntOp $9 $7 - $3
    IntOp $9 $9 + $0
    IntOp $9 $9 + $1
    ; Kept centred where the full window was: moved down by half of what it lost.
    IntOp $0 $5 - $3
    IntOp $0 $0 - $9
    IntOp $0 $0 / 2
    IntOp $0 $3 + $0
    IntOp $4 $4 - $2
    ; SWP_NOZORDER | SWP_NOACTIVATE
    System::Call "user32::SetWindowPos(p $HWNDPARENT, p 0, i r2, i r0, i r4, i r9, i 0x14)"

    Pop $9
    Pop $8
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  Function brInstFilesShow
    Call compactUpdateWindow
    Call brThemePage
  FunctionEnd

  ; The folder page. electron-builder has one (allowToChangeInstallationDirectory)
  ; but gives it no callback to be coloured through, so it is this one instead,
  ; as electron-builder's is: skipped by an update, and the folder always one
  ; named for the application.
  Function brDirectoryPre
    ${if} ${isUpdated}
      Abort
    ${endif}
  FunctionEnd

  !include StrContains.nsh
  ; electron-builder's own check, kept where it does it: on the folder page's
  ; leave $INSTDIR is not yet the folder chosen.
  Function brInstFilesPre
    ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
    ${if} $0 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${endif}
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE brDirectoryPre
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW brThemePage
  !insertmacro MUI_PAGE_DIRECTORY

  !define MUI_PAGE_CUSTOMFUNCTION_PRE brInstFilesPre
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW brInstFilesShow
!macroend

; electron-builder's own finish page, except that an update does not stop on
; it: the progress page closes by itself, and the new build starts at once.
!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function skipFinishPageIfUpdated
    ${if} ${isUpdated}
      HideWindow
      Call StartApp
      Abort
    ${endif}
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE skipFinishPageIfUpdated
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW brThemePage
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend

; The uninstaller's pages, coloured the same way: its welcome page (the one
; electron-builder would show, given a callback), the page that asks which
; installation, and the finish page. Its progress page has no macro before it,
; so the uninstall section colours it, which runs while that page is up.
!macro customUnWelcomePage
  !insertmacro BR_THEME_FUNCTIONS "un."
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.brThemePage
  !insertmacro MUI_UNPAGE_WELCOME
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.brThemePage
!macroend

!macro customUnInstall
  Call un.brThemePage
!macroend

!macro customUninstallPage
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.brThemePage
!macroend
