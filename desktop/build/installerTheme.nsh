; The installer's and the uninstaller's windows follow the Windows colour mode:
; with the app mode set to Dark they are dark, otherwise NSIS draws them as it
; always has. NSIS's windows are classic Win32 dialogs, which Windows does not
; darken by itself, so each part is darkened here: the title bar through DWM,
; push buttons and the folder field through the system's own dark control
; themes, everything else by the colours SetCtlColors gives it.
;
; SetCtlColors takes the visual style off a check box, radio button or group box
; (with one, Windows draws their text black whatever the colour), so in the dark
; those are drawn plain. A progress bar takes a track and bar colour only
; without its style too, and is then made smooth rather than blocky.
;
; brThemeWindow is called once, when the window is made (GUIInit); brThemePage
; on each page as it is shown (its SHOW callback). Both do nothing in light
; mode. installer.nsh wires them to the pages.

!include LogicLib.nsh
!include WinMessages.nsh

!define BR_DARK_BACKGROUND "202020"
!define BR_DARK_HEADER "2B2B2B"
!define BR_DARK_FIELD "2D2D2D"
!define BR_DARK_TEXT "FFFFFF"
!define BR_DARK_DIM_TEXT "9D9D9D"
; COLORREF (0x00BBGGRR): the progress bar's track and bar.
!define BR_DARK_TRACK 0x00404040
!define BR_DARK_BAR 0x0025B006

!macro BR_THEME_FUNCTIONS UN
  Var /GLOBAL brDark
  Var /GLOBAL brButtonTheme

  ; uxtheme's undocumented exports, by ordinal, as Windows' own applications
  ; and Notepad++ use them: 135 SetPreferredAppMode, 133 AllowDarkModeForWindow.
  ; Leaves the address, or 0 on a Windows without it.
  Function ${UN}brUxthemeOrdinal
    Exch $0
    Push $1
    System::Call 'kernel32::LoadLibrary(w "uxtheme.dll") p .r1'
    System::Call "kernel32::GetProcAddress(p r1, p r0) p .r0"
    Pop $1
    Exch $0
  FunctionEnd

  Function ${UN}brDarkControl
    Exch $0
    Push $1
    Push 133
    Call ${UN}brUxthemeOrdinal
    Pop $1
    ${If} $1 != 0
      System::Call "::$1(p r0, i 1)"
    ${EndIf}
    System::Call 'uxtheme::SetWindowTheme(p r0, w "$brButtonTheme", p 0)'
    Pop $1
    Pop $0
  FunctionEnd

  Function ${UN}brPlainControl
    Exch $0
    System::Call 'uxtheme::SetWindowTheme(p r0, w " ", w " ")'
    Pop $0
  FunctionEnd

  Function ${UN}brThemeWindow
    Push $0
    Push $1
    StrCpy $brDark "0"
    ClearErrors
    ReadRegDWORD $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" "AppsUseLightTheme"
    ${If} ${Errors}
    ${OrIf} $0 != 0
      Pop $1
      Pop $0
      Return
    ${EndIf}
    StrCpy $brDark "1"

    ; Windows 11 24H2 (build 26100) has a dark button theme that draws a
    ; disabled button greyed; the older DarkMode_Explorer draws it as if enabled.
    StrCpy $brButtonTheme "DarkMode_Explorer"
    ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
    ${If} $0 >= 26100
      StrCpy $brButtonTheme "DarkMode_DarkTheme"
    ${EndIf}

    ; SetPreferredAppMode(AllowDark)
    Push 135
    Call ${UN}brUxthemeOrdinal
    Pop $1
    ${If} $1 != 0
      System::Call "::$1(i 1)"
    ${EndIf}
    ; DWMWA_USE_IMMERSIVE_DARK_MODE: the title bar
    System::Call "dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)"
    SetCtlColors $HWNDPARENT ${BR_DARK_TEXT} ${BR_DARK_BACKGROUND}

    ; The header: its background, title, subtitle and icon.
    GetDlgItem $1 $HWNDPARENT 1034
    SetCtlColors $1 ${BR_DARK_TEXT} ${BR_DARK_HEADER}
    GetDlgItem $1 $HWNDPARENT 1037
    SetCtlColors $1 ${BR_DARK_TEXT} ${BR_DARK_HEADER}
    GetDlgItem $1 $HWNDPARENT 1038
    SetCtlColors $1 ${BR_DARK_TEXT} ${BR_DARK_HEADER}
    GetDlgItem $1 $HWNDPARENT 1039
    SetCtlColors $1 ${BR_DARK_TEXT} ${BR_DARK_HEADER}
    ; The etched lines under the header and above the buttons are light; the
    ; header's own colour marks its edge instead.
    GetDlgItem $1 $HWNDPARENT 1036
    ShowWindow $1 ${SW_HIDE}
    GetDlgItem $1 $HWNDPARENT 1035
    ShowWindow $1 ${SW_HIDE}
    GetDlgItem $1 $HWNDPARENT 1045
    ShowWindow $1 ${SW_HIDE}
    ; The name at the bottom left, and the shadow drawn under it.
    GetDlgItem $1 $HWNDPARENT 1028
    SetCtlColors $1 ${BR_DARK_DIM_TEXT} ${BR_DARK_BACKGROUND}
    GetDlgItem $1 $HWNDPARENT 1256
    ShowWindow $1 ${SW_HIDE}
    ; Back, Next, Cancel.
    GetDlgItem $1 $HWNDPARENT 1
    Push $1
    Call ${UN}brDarkControl
    GetDlgItem $1 $HWNDPARENT 2
    Push $1
    Call ${UN}brDarkControl
    GetDlgItem $1 $HWNDPARENT 3
    Push $1
    Call ${UN}brDarkControl

    Pop $1
    Pop $0
  FunctionEnd

  Function ${UN}brThemePage
    ${If} $brDark != "1"
      Return
    ${EndIf}
    Push $0
    Push $1
    Push $2
    Push $3

    ; Every page dialog the window holds: an ordinary page's, or a welcome or
    ; finish page's, which covers the window and is not its first child.
    StrCpy $0 0
    ${Do}
      FindWindow $0 "#32770" "" $HWNDPARENT $0
      ${If} $0 == 0
        ${Break}
      ${EndIf}
      SetCtlColors $0 ${BR_DARK_TEXT} ${BR_DARK_BACKGROUND}
      StrCpy $1 0
      ${Do}
        FindWindow $1 "" "" $0 $1
        ${If} $1 == 0
          ${Break}
        ${EndIf}
        System::Call "user32::GetClassName(p r1, t .r2, i 64)"
        ${Select} $2
          ${Case} "Static"
            SetCtlColors $1 ${BR_DARK_TEXT} ${BR_DARK_BACKGROUND}
          ${Case} "Button"
            System::Call "user32::GetWindowLong(p r1, i -16) i .r3"
            IntOp $3 $3 & 0xF
            ${If} $3 <= 1
              ; BS_PUSHBUTTON, BS_DEFPUSHBUTTON
              Push $1
              Call ${UN}brDarkControl
            ${Else}
              ; check box, radio button, group box
              Push $1
              Call ${UN}brPlainControl
              SetCtlColors $1 ${BR_DARK_TEXT} ${BR_DARK_BACKGROUND}
            ${EndIf}
          ${Case} "Edit"
            System::Call 'uxtheme::SetWindowTheme(p r1, w "DarkMode_CFD", p 0)'
            SetCtlColors $1 ${BR_DARK_TEXT} ${BR_DARK_FIELD}
          ${Case} "msctls_progress32"
            Push $1
            Call ${UN}brPlainControl
            ; PBS_SMOOTH
            System::Call "user32::GetWindowLong(p r1, i -16) i .r3"
            IntOp $3 $3 | 1
            System::Call "user32::SetWindowLong(p r1, i -16, i r3)"
            ; PBM_SETBKCOLOR, PBM_SETBARCOLOR
            SendMessage $1 0x2001 0 ${BR_DARK_TRACK}
            SendMessage $1 0x409 0 ${BR_DARK_BAR}
          ${Case} "SysListView32"
            ; The details list, hidden unless asked for: LVM_SETBKCOLOR,
            ; LVM_SETTEXTBKCOLOR, LVM_SETTEXTCOLOR.
            SendMessage $1 0x1001 0 0x00202020
            SendMessage $1 0x1026 0 0x00202020
            SendMessage $1 0x1024 0 0x00FFFFFF
            Push $1
            Call ${UN}brDarkControl
        ${EndSelect}
        System::Call "user32::InvalidateRect(p r1, p 0, i 1)"
      ${Loop}
      System::Call "user32::InvalidateRect(p r0, p 0, i 1)"
    ${Loop}
    ; A welcome or finish page shows the line above the buttons again.
    GetDlgItem $1 $HWNDPARENT 1035
    ShowWindow $1 ${SW_HIDE}
    GetDlgItem $1 $HWNDPARENT 1045
    ShowWindow $1 ${SW_HIDE}

    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd
!macroend

; Each of the two builds electron-builder makes from the same script gets its
; own copy of the functions: the installer's, and the uninstaller's with the
; un. prefix. The copy is inserted by installer.nsh at its first page rather
; than here: the functions call the System plugin, and this file is read before
; electron-builder names its plugin directory.
!ifdef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.brThemeWindow
!else
  !define MUI_CUSTOMFUNCTION_GUIINIT brThemeWindow
!endif
