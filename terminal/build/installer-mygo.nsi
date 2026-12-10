Unicode true
RequestExecutionLevel user

!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "0.0.0"
!endif

!define PRODUCT_NAME "Zeta Terminal"
!define APP_EXE "zeta-terminal.exe"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ZetaTerminal"

Name "${PRODUCT_NAME} ${APP_VERSION}"
OutFile "linxira-zeta-terminal-win-x64-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Zeta Terminal"
InstallDirRegKey HKCU "Software\LinxiraZeta\ZetaTerminal" "InstallDir"
ShowInstDetails show
ShowUninstDetails show
!define MUI_ABORTWARNING

!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "-StopRunning"
  nsExec::ExecToLog 'taskkill /F /IM ${APP_EXE}'
  Pop $0
  Sleep 300
SectionEnd

Section "Zeta Terminal (required)" SEC_CORE
  SectionIn RO
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "zeta-terminal.exe"
  File "zetacode.exe"
  File "LICENSE"
  File "NOTICE"
  File "THIRD-PARTY-NOTICES.txt"
  File /r "dist"

  WriteUninstaller "$INSTDIR\uninstall.exe"

  CreateDirectory "$SMPROGRAMS"
  CreateShortcut "$SMPROGRAMS\Zeta Terminal.lnk" "$INSTDIR\${APP_EXE}"

  WriteRegStr HKCU "Software\LinxiraZeta\ZetaTerminal" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Linxira OS"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Desktop shortcut" SEC_DESKTOP
  ${If} ${Silent}
    ${GetOptions} $CMDLINE "/DESKTOP=" $0
    ${If} $0 != "1"
      Goto done_desktop
    ${EndIf}
  ${EndIf}
  SetShellVarContext current
  CreateShortcut "$DESKTOP\Zeta Terminal.lnk" "$INSTDIR\${APP_EXE}"
  done_desktop:
SectionEnd

Section "Uninstall"
  nsExec::ExecToLog 'taskkill /F /IM ${APP_EXE}'
  Pop $0
  Sleep 300

  SetShellVarContext current
  Delete "$SMPROGRAMS\Zeta Terminal.lnk"
  Delete "$DESKTOP\Zeta Terminal.lnk"

  RMDir /r "$INSTDIR\dist"
  Delete "$INSTDIR\zeta-terminal.exe"
  Delete "$INSTDIR\zetacode.exe"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\NOTICE"
  Delete "$INSTDIR\THIRD-PARTY-NOTICES.txt"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"

  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "Software\LinxiraZeta\ZetaTerminal"
SectionEnd
