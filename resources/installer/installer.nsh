; Foliage's additions to electron-builder's Windows installer (electron-builder.yml → nsis.include).

; Always install for the current user: no "Anyone who uses this computer" page, no admin prompt.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Install into a folder named exactly "Foliage". The uninstaller deletes the whole
; install folder, so it must never be a folder with other things in it (for example
; Documents, or "Foliage Projects" if someone picked it by mistake).
!macro customPageAfterChangeDir
  Page custom FoliageInstallFolder
  Function FoliageInstallFolder
    ${GetFileName} $INSTDIR $0
    ${If} $0 != "${APP_FILENAME}"
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${EndIf}
    Abort ; nothing to show, just fixes the folder
  FunctionEnd
!macroend

; Last page: "Run Foliage" and "Add a desktop shortcut".
!macro customFinishPage
  Function FoliageStartApp
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  FunctionEnd

  Function FoliageDesktopShortcut
    CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$DESKTOP\${SHORTCUT_NAME}.lnk" "${APP_ID}"
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Run Foliage"
  !define MUI_FINISHPAGE_RUN_FUNCTION "FoliageStartApp"
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Add a desktop shortcut"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION "FoliageDesktopShortcut"
  !insertmacro MUI_PAGE_FINISH
!macroend

; The desktop shortcut and the updater's folder are ours to remove (electron-builder leaves them).
; Updates keep it. Projects and exports in Documents are never touched.
!macro customUnInstall
  ${IfNot} ${isUpdated}
    ${If} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
      WinShell::UninstShortcut "$DESKTOP\${SHORTCUT_NAME}.lnk"
      Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
    ${EndIf}
    ; The installer keeps a copy of itself here so the next update only downloads what
    ; changed, and updates are downloaded here (updaterCacheDirName in app-update.yml).
    RMDir /r "$LOCALAPPDATA\foliage-updater"
  ${EndIf}
!macroend
