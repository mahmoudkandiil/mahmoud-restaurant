!include "MUI2.nsh"
!include "LogicLib.nsh"

!define APP_NAME "Mahmoud restaurant"
!define APP_EXE "Mahmoud restaurant.exe"
!define APP_VERSION "4.0.0"
!define REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MahmoudRestaurant"
!define LEGACY_REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\LaserRestraint"

Unicode True
Name "${APP_NAME} Upgrade ${APP_VERSION}"
OutFile "../release/Mahmoud-Restaurant-Upgrade-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\${APP_NAME}"
InstallDirRegKey HKCU "${REG_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma

Var PREV_VERSION

!define MUI_ICON "../build/icon.ico"
!define MUI_UNICON "../build/icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "ملف ترقية سريع — ${APP_NAME} ${APP_VERSION}"
!define MUI_WELCOMEPAGE_TEXT "هذا ملف ترقية خفيف وسريع للأجهزة المثبّت عليها البرنامج مسبقاً.$\r$\n$\r$\nسيتم إغلاق البرنامج إن كان يعمل، حفظ نسخة احتياطية تلقائية لقاعدة البيانات، وتحديث الاسم والشعار والأيقونة وجميع الميزات الجديدة خلال ثوانٍ مع الحفاظ الكامل على فواتيرك ومنتجاتك وموظفيك.$\r$\n$\r$\nFast Upgrade Patch for existing installations. Updates branding, logo, icon & features while preserving all data."
!define MUI_DIRECTORYPAGE_TEXT_TOP "اختر مجلد تثبيت البرنامج الموجود حالياً على جهازك (تم اكتشافه تلقائياً):$\r$\nSelect your existing installation folder:"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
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
  ${Else}
    ; Auto-detect previous Laser Restraint install for seamless one-click rebrand upgrade
    ReadRegStr $0 HKCU "${LEGACY_REG_KEY}" "InstallLocation"
    ${If} $0 != ""
      StrCpy $INSTDIR $0
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "FastUpgrade"
  ; Verify existing installation exists (either Mahmoud restaurant.exe or legacy Laser Restraint.exe)
  ${IfNot} ${FileExists} "$INSTDIR\${APP_EXE}"
    ${If} ${FileExists} "$INSTDIR\Laser Restraint.exe"
      nsExec::ExecToLog 'taskkill /F /IM "Laser Restraint.exe"'
      Sleep 600
      Rename "$INSTDIR\Laser Restraint.exe" "$INSTDIR\${APP_EXE}"
    ${Else}
      MessageBox MB_OK|MB_ICONSTOP \
        "لم يتم العثور على تثبيت سابق للبرنامج في المجلد:$\r$\n$INSTDIR$\r$\n$\r$\nيرجى استخدام ملف التثبيت الكامل (Mahmoud-Restaurant-Setup-${APP_VERSION}.exe) للتثبيت لأول مرة.$\r$\n$\r$\nExisting installation not found. Please run the full Setup installer first."
      Abort
    ${EndIf}
  ${EndIf}

  ; 1. Stop running process safely
  DetailPrint "Closing running process..."
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}"'
  nsExec::ExecToLog 'taskkill /F /IM "Laser Restraint.exe"'
  Sleep 700

  ; 2. Automatic SQLite database safety backup before patching
  ${If} ${FileExists} "$APPDATA\${APP_NAME}\mahmoud-restaurant.db"
    CreateDirectory "$APPDATA\${APP_NAME}\backups"
    CopyFiles /SILENT "$APPDATA\${APP_NAME}\mahmoud-restaurant.db" "$APPDATA\${APP_NAME}\backups\mahmoud-restaurant-before-${APP_VERSION}.db"
  ${EndIf}
  ${If} ${FileExists} "$APPDATA\Laser Restraint\laser-restraint.db"
    CreateDirectory "$APPDATA\Laser Restraint\backups"
    CopyFiles /SILENT "$APPDATA\Laser Restraint\laser-restraint.db" "$APPDATA\Laser Restraint\backups\laser-restraint-before-${APP_VERSION}.db"
  ${EndIf}

  ; 3. Replace application bundles + custom icons
  RMDir /r "$INSTDIR\resources\app\dist"
  RMDir /r "$INSTDIR\resources\app\dist-server"

  SetOutPath "$INSTDIR\resources\app\dist"
  File /r "../dist/*.*"

  SetOutPath "$INSTDIR\resources\app\dist-server"
  File /r "../dist-server/*.*"

  SetOutPath "$INSTDIR\resources\app\electron"
  File /r "../electron/*.*"

  SetOutPath "$INSTDIR\resources\app\build"
  File /r "../build/*.*"

  SetOutPath "$INSTDIR\resources\app"
  File "../package.json"

  ; Bundle Excel (xlsx) runtime dependencies added in v2.1.0
  SetOutPath "$INSTDIR\resources\app\node_modules\xlsx"
  File /r "../node_modules/xlsx/*.*"
  SetOutPath "$INSTDIR\resources\app\node_modules\adler-32"
  File /r "../node_modules/adler-32/*.*"
  SetOutPath "$INSTDIR\resources\app\node_modules\cfb"
  File /r "../node_modules/cfb/*.*"
  SetOutPath "$INSTDIR\resources\app\node_modules\codepage"
  File /r "../node_modules/codepage/*.*"
  SetOutPath "$INSTDIR\resources\app\node_modules\crc-32"
  File /r "../node_modules/crc-32/*.*"
  SetOutPath "$INSTDIR\resources\app\node_modules\frac"
  File /r "../node_modules/frac/*.*"
  SetOutPath "$INSTDIR\resources\app\node_modules\ssf"
  File /r "../node_modules/ssf/*.*"
  SetOutPath "$INSTDIR\resources\app\node_modules\wmf"
  File /r "../node_modules/wmf/*.*"
  SetOutPath "$INSTDIR\resources\app\node_modules\word"
  File /r "../node_modules/word/*.*"

  SetOutPath "$INSTDIR"
  File "../build/icon.ico"

  ; 4. Refresh Desktop & Start Menu shortcuts with new name & custom icon.ico
  Delete "$DESKTOP\Laser Restraint.lnk"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0

  ; 5. Update registered app metadata & icon in Windows Apps & Features
  WriteRegStr HKCU "${REG_KEY}" "DisplayName" "${APP_NAME} ${APP_VERSION}"
  WriteRegStr HKCU "${REG_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${REG_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REG_KEY}" "Publisher" "${APP_NAME}"

  DetailPrint "${APP_NAME} successfully upgraded to ${APP_VERSION}!"
SectionEnd
