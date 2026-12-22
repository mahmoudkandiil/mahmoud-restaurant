!include "MUI2.nsh"

Unicode True
Name "Mizan Restaurant Accounting"
OutFile "../release/Mizan-Restaurant-Accounting-Setup-1.0.0.exe"
InstallDir "$LOCALAPPDATA\Mizan Restaurant Accounting"
RequestExecutionLevel user
SetCompressor zlib

!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Mizan Restaurant Accounting.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Mizan Restaurant Accounting / تشغيل برنامج ميزان للمطاعم"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Arabic"

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "../release/win-unpacked/*.*"

  ; Create Desktop & Start Menu shortcuts
  CreateShortcut "$DESKTOP\Mizan Restaurant Accounting.lnk" "$INSTDIR\Mizan Restaurant Accounting.exe"
  CreateDirectory "$SMPROGRAMS\Mizan Restaurant Accounting"
  CreateShortcut "$SMPROGRAMS\Mizan Restaurant Accounting\Mizan Restaurant Accounting.lnk" "$INSTDIR\Mizan Restaurant Accounting.exe"
  CreateShortcut "$SMPROGRAMS\Mizan Restaurant Accounting\Uninstall.lnk" "$INSTDIR\Uninstall.exe"

  ; Register Uninstaller in Windows Apps & Features (current user)
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MizanRestaurantAccounting" "DisplayName" "Mizan Restaurant Accounting 1.0.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MizanRestaurantAccounting" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MizanRestaurantAccounting" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MizanRestaurantAccounting" "Publisher" "Mizan ERP"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MizanRestaurantAccounting" "DisplayVersion" "1.0.0"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Mizan Restaurant Accounting.lnk"
  RMDir /r "$SMPROGRAMS\Mizan Restaurant Accounting"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MizanRestaurantAccounting"
SectionEnd
