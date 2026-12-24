; LNReader for Windows installer (NSIS)
Unicode True
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define APPNAME "LNReader"
!define VERSION "0.16.0"
!define PUBLISHER "LNReader contributors"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\LNReader"

Name "${APPNAME} ${VERSION}"
OutFile "..\release\LNReader-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\LNReader"
InstallDirRegKey HKCU "Software\LNReader" "InstallDir"
Icon "icon.ico"
UninstallIcon "icon.ico"
VIProductVersion "0.16.0.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "LNReader for Windows installer"

!include "MUI2.nsh"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "header.bmp"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_BGCOLOR "FFFFFF"
!define MUI_TEXTCOLOR "1B1633"
!define MUI_WELCOMEPAGE_TITLE "Welcome to LNReader ✨"
!define MUI_WELCOMEPAGE_TEXT "Your light-novel library, now on Windows.$\r$\n$\r$\n• 389+ plugin sources with Cloudflare handling$\r$\n• Offline downloads, EPUB import/export$\r$\n• Backup to Drive, WebDAV and S3$\r$\n• 24 themes — or create your own$\r$\n$\r$\nSetup installs for your user only (no admin needed) and keeps your existing library and settings when updating.$\r$\n$\r$\nClick Next to begin."
!define MUI_FINISHPAGE_TITLE "You are all set"
!define MUI_FINISHPAGE_TEXT "LNReader is installed and ready.$\r$\n$\r$\nYour library, downloads and settings carry over from previous versions.$\r$\n$\r$\nHappy reading — read beyond the last page."
!define MUI_FINISHPAGE_RUN_TEXT "Launch LNReader now"
!define MUI_INSTFILESPAGE_COLORS "2A1B5E FFFFFF"
BrandingText "LNReader — read beyond the last page"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\LNReader.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "..\release\win-unpacked\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\LNReader" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\LNReader.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  ; Shortcuts
  CreateShortcut "$DESKTOP\LNReader.lnk" "$INSTDIR\LNReader.exe"
  CreateDirectory "$SMPROGRAMS\LNReader"
  CreateShortcut "$SMPROGRAMS\LNReader\LNReader.lnk" "$INSTDIR\LNReader.exe"
  CreateShortcut "$SMPROGRAMS\LNReader\Uninstall LNReader.lnk" "$INSTDIR\Uninstall.exe"
  ; .epub association
  WriteRegStr HKCU "Software\Classes\.epub" "" "LNReader.epub"
  WriteRegStr HKCU "Software\Classes\LNReader.epub" "" "EPUB Book"
  WriteRegStr HKCU "Software\Classes\LNReader.epub\DefaultIcon" "" "$INSTDIR\LNReader.exe,0"
  WriteRegStr HKCU "Software\Classes\LNReader.epub\shell\open\command" "" '"$INSTDIR\LNReader.exe" "%1"'
  ; lnreader:// protocol
  WriteRegStr HKCU "Software\Classes\lnreader" "" "URL:LNReader Protocol"
  WriteRegStr HKCU "Software\Classes\lnreader" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\lnreader\DefaultIcon" "" "$INSTDIR\LNReader.exe,0"
  WriteRegStr HKCU "Software\Classes\lnreader\shell\open\command" "" '"$INSTDIR\LNReader.exe" "%1"'
SectionEnd

Section "Uninstall"
  RMDir /r "$INSTDIR"
  Delete "$DESKTOP\LNReader.lnk"
  RMDir /r "$SMPROGRAMS\LNReader"
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "Software\LNReader"
  DeleteRegKey HKCU "Software\Classes\LNReader.epub"
  DeleteRegKey HKCU "Software\Classes\lnreader"
SectionEnd
