!include "MUI2.nsh"
!include "LogicLib.nsh"

!define APP_NAME "Mahmoud restaurant"
!define APP_EXE "Mahmoud restaurant.exe"
!define APP_VERSION "4.0.0"
!define REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MahmoudRestaurant"

Unicode True
Name "${APP_NAME} ${APP_VERSION}"
OutFile "../release/Mahmoud-Restaurant-Setup-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\${APP_NAME}"
InstallDirRegKey HKCU "${REG_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor zlib

Var IS_UPGRADE
Var PREV_VERSION
Var WELCOME_TITLE
Var WELCOME_TEXT

!define MUI_ICON "../build/icon.ico"
!define MUI_UNICON "../build/icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "$WELCOME_TITLE"
!define MUI_WELCOMEPAGE_TEXT "$WELCOME_TEXT"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch ${APP_NAME} ${APP_VERSION} / تشغيل برنامج ${APP_NAME}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Arabic"

Function .onInit
  StrCpy $IS_UPGRADE "0"
  StrCpy $PREV_VERSION ""

  ; 1. Check existing Mahmoud restaurant installation in Registry
  ReadRegStr $0 HKCU "${REG_KEY}" "InstallLocation"
  ReadRegStr $PREV_VERSION HKCU "${REG_KEY}" "DisplayVersion"
  ${If} $0 != ""
    ${If} ${FileExists} "$0\${APP_EXE}"
      StrCpy $INSTDIR $0
      StrCpy $IS_UPGRADE "1"
    ${EndIf}
  ${EndIf}

  ; 2. Fallback check default folder
  ${If} $IS_UPGRADE == "0"
    ${If} ${FileExists} "$LOCALAPPDATA\${APP_NAME}\${APP_EXE}"
      StrCpy $INSTDIR "$LOCALAPPDATA\${APP_NAME}"
      StrCpy $IS_UPGRADE "1"
      StrCpy $PREV_VERSION "1.2.0"
    ${EndIf}
  ${EndIf}

  ${If} $IS_UPGRADE == "1"
    MessageBox MB_YESNO|MB_ICONQUESTION \
      "تم اكتشاف نسخة مثبتة مسبقاً من ${APP_NAME} (الإصدار $PREV_VERSION).$\r$\n$\r$\nهل تريد ترقية البرنامج الآن إلى الإصدار ${APP_VERSION}؟$\r$\n(سيتم أخذ نسخة احتياطية تلقائية والحفاظ الكامل على قاعدة البيانات والفواتير والإعدادات)$\r$\n$\r$\nExisting ${APP_NAME} ($PREV_VERSION) detected. Upgrade to ${APP_VERSION} while keeping all data & settings?" \
      IDYES continue_upgrade
      Abort
    continue_upgrade:
    StrCpy $WELCOME_TITLE "ترقية ${APP_NAME} إلى الإصدار ${APP_VERSION} / Upgrade Mode"
    StrCpy $WELCOME_TEXT "تم اكتشاف تثبيت سابق في:$\r$\n$INSTDIR$\r$\n$\r$\nسيقوم المعالج بإغلاق البرنامج إن كان مفتوحاً، وأخذ نسخة احتياطية تلقائية لقاعدة البيانات، ثم ترقية الملفات بدون المساس بفواتيرك أو منتجاتك أو إعداداتك.$\r$\n$\r$\nUpgrade detected: Your SQLite database, invoices, products, and settings will be preserved automatically."
  ${Else}
    StrCpy $WELCOME_TITLE "مرحباً بك في تثبيت ${APP_NAME} ${APP_VERSION}"
    StrCpy $WELCOME_TEXT "سيقوم هذا المعالج بتثبيت برنامج ${APP_NAME} (تثبيت جديد) مع الأيقونة والشعار على جهازك بدون الحاجة لصلاحيات المسؤول أو برامج إضافية.$\r$\n$\r$\nWelcome to ${APP_NAME} ${APP_VERSION} Fresh Setup."
  ${EndIf}
FunctionEnd

Section "InstallOrUpgrade"
  ; Stop any running instance safely before writing files
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}"'
  nsExec::ExecToLog 'taskkill /F /IM "Laser Restraint.exe"'
  Sleep 700

  ; On Upgrade: create automatic safety backup of user's SQLite database
  ${If} $IS_UPGRADE == "1"
    ${If} ${FileExists} "$APPDATA\${APP_NAME}\mahmoud-restaurant.db"
      CreateDirectory "$APPDATA\${APP_NAME}\backups"
      CopyFiles /SILENT "$APPDATA\${APP_NAME}\mahmoud-restaurant.db" "$APPDATA\${APP_NAME}\backups\mahmoud-restaurant-before-${APP_VERSION}.db"
      DetailPrint "Database safety backup saved before upgrade."
    ${EndIf}
    RMDir /r "$INSTDIR\resources\app\dist"
    RMDir /r "$INSTDIR\resources\app\dist-server"
  ${EndIf}

  SetOutPath "$INSTDIR"
  File /r "../release/win-unpacked/*.*"
  File "../build/icon.ico"

  ; Create / refresh Desktop & Start Menu shortcuts WITH custom icon.ico
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\Uninstall.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\icon.ico" 0

  ; Register / update Uninstaller, Icon & Version in Windows Apps & Features
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${REG_KEY}" "DisplayName" "${APP_NAME} ${APP_VERSION}"
  WriteRegStr HKCU "${REG_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${REG_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REG_KEY}" "Publisher" "${APP_NAME}"
  WriteRegStr HKCU "${REG_KEY}" "DisplayVersion" "${APP_VERSION}"
SectionEnd

Section "Uninstall"
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}"'
  Sleep 500
  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APP_NAME}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${REG_KEY}"
  MessageBox MB_YESNO|MB_ICONQUESTION \
    "هل تريد أيضاً حذف ملف قاعدة البيانات المحاسبية (%APPDATA%\${APP_NAME})؟$\r$\nاختر (لا / No) للاحتفاظ ببياناتك وفواتيرك.$\r$\n$\r$\nAlso delete accounting database folder? Choose No to keep your data." \
    IDNO keep_data
    RMDir /r "$APPDATA\${APP_NAME}"
  keep_data:
SectionEnd
