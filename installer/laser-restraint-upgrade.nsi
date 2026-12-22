!include "MUI2.nsh"
!include "LogicLib.nsh"

!define APP_NAME "Laser Restraint"
!define APP_VERSION "1.2.0"
!define REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\LaserRestraint"

Unicode True
Name "${APP_NAME} Upgrade ${APP_VERSION}"
OutFile "../release/Laser-Restraint-Upgrade-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\${APP_NAME}"
InstallDirRegKey HKCU "${REG_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma

Var PREV_VERSION

!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "ملف ترقية سريع — ${APP_NAME} ${APP_VERSION}"
!define MUI_WELCOMEPAGE_TEXT "هذا ملف ترقية خفيف وسريع للأجهزة المثبّت عليها برنامج ${APP_NAME} مسبقاً.$\r$\n$\r$\nسيتم إغلاق البرنامج إن كان يعمل، حفظ نسخة احتياطية تلقائية لقاعدة البيانات، وتحديث ملفات البرنامج خلال ثوانٍ مع الحفاظ الكامل على فواتيرك ومنتجاتك وموظفيك.$\r$\n$\r$\nFast Upgrade Patch for existing ${APP_NAME} installations. Preserves all data & settings."
!define MUI_DIRECTORYPAGE_TEXT_TOP "اختر مجلد تثبيت ${APP_NAME} الموجود حالياً على جهازك (تم اكتشافه تلقائياً):$\r$\nSelect your existing ${APP_NAME} installation folder:"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Laser Restraint.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Upgraded ${APP_NAME} ${APP_VERSION} / تشغيل البرنامج بعد الترقية"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Arabic"

Function .onInit
  ReadRegStr $0 HKCU "${REG_KEY}" "InstallLocation"
  ReadRegStr $PREV_VERSION HKCU "${REG_KEY}" "DisplayVersion"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
FunctionEnd

Section "FastUpgrade"
  ; Verify existing installation exists in target folder
  ${IfNot} ${FileExists} "$INSTDIR\Laser Restraint.exe"
    MessageBox MB_OK|MB_ICONSTOP \
      "لم يتم العثور على تثبيت سابق لبرنامج ${APP_NAME} في المجلد:$\r$\n$INSTDIR$\r$\n$\r$\nيرجى استخدام ملف التثبيت الكامل (Laser-Restraint-Setup-${APP_VERSION}.exe) للتثبيت لأول مرة.$\r$\n$\r$\nExisting installation not found. Please run the full Setup installer first."
    Abort
  ${EndIf}

  ; 1. Stop running Laser Restraint safely
  DetailPrint "Closing running Laser Restraint process..."
  nsExec::ExecToLog 'taskkill /F /IM "Laser Restraint.exe"'
  Sleep 700

  ; 2. Automatic SQLite database safety backup before patching
  ${If} ${FileExists} "$APPDATA\${APP_NAME}\laser-restraint.db"
    CreateDirectory "$APPDATA\${APP_NAME}\backups"
    CopyFiles /SILENT "$APPDATA\${APP_NAME}\laser-restraint.db" "$APPDATA\${APP_NAME}\backups\laser-restraint-before-${APP_VERSION}.db"
    DetailPrint "Safety backup created at $APPDATA\${APP_NAME}\backups\laser-restraint-before-${APP_VERSION}.db"
  ${EndIf}

  ; 3. Replace ONLY application bundles (dist, dist-server, electron, package.json)
  RMDir /r "$INSTDIR\resources\app\dist"
  RMDir /r "$INSTDIR\resources\app\dist-server"

  SetOutPath "$INSTDIR\resources\app\dist"
  File /r "../dist/*.*"

  SetOutPath "$INSTDIR\resources\app\dist-server"
  File /r "../dist-server/*.*"

  SetOutPath "$INSTDIR\resources\app\electron"
  File /r "../electron/*.*"

  SetOutPath "$INSTDIR\resources\app"
  File "../package.json"

  ; 4. Update registered version in Windows Apps & Features
  WriteRegStr HKCU "${REG_KEY}" "DisplayName" "${APP_NAME} ${APP_VERSION}"
  WriteRegStr HKCU "${REG_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${REG_KEY}" "InstallLocation" "$INSTDIR"

  DetailPrint "Laser Restraint successfully upgraded to ${APP_VERSION}!"
SectionEnd
