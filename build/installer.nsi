; Instalador do Sistema Loja Varejo (gerado com NSIS)
Unicode true
!include "MUI2.nsh"

!define APPNAME "Loja Varejo"
!define EXENAME "LojaVarejo.exe"
!ifndef VERSION
  !define VERSION "1.0.0"
!endif

Name "${APPNAME}"
OutFile "dist\LojaVarejo-Setup-${VERSION}.exe"
InstallDir "$PROGRAMFILES64\LojaVarejo"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
BrandingText "${APPNAME} ${VERSION}"

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXENAME}"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o ${APPNAME} agora"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Section "Sistema (obrigatório)" SecMain
  SectionIn RO
  SetShellVarContext all
  ; fecha uma versão antiga que esteja aberta (atualização)
  nsExec::Exec 'taskkill /IM ${EXENAME} /F'
  Sleep 800
  SetOutPath "$INSTDIR"
  File "dist\${EXENAME}"
  File "icon.ico"
  File "dist\LEIA-ME.txt"

  ; pasta de dados compartilhada, com permissão de escrita para os usuários do Windows
  CreateDirectory "$APPDATA\LojaVarejo"
  nsExec::Exec 'icacls "$APPDATA\LojaVarejo" /grant *S-1-5-32-545:(OI)(CI)M /T /Q'

  CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\icon.ico"
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\icon.ico"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\Pasta de dados e backups.lnk" "$APPDATA\LojaVarejo"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\Desinstalar.lnk" "$INSTDIR\Desinstalar.exe"

  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\LojaVarejo" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\LojaVarejo" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\LojaVarejo" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\LojaVarejo" "UninstallString" "$INSTDIR\Desinstalar.exe"
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\LojaVarejo" "NoModify" 1
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\LojaVarejo" "NoRepair" 1
SectionEnd

Section "Abrir o sistema junto com o Windows" SecStartup
  SetShellVarContext all
  ; na atualização automática (silenciosa) mantém a escolha feita na 1ª instalação
  IfSilent 0 +2
  Goto startup_end
  CreateShortCut "$SMSTARTUP\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\icon.ico"
  startup_end:
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "Instala o sistema e cria o atalho na área de trabalho."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecStartup} "Abre o sistema automaticamente quando o computador liga."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; Atualização automática: o sistema roda o instalador com /S. No fim, reabre o
; sistema como o usuário comum (via explorer), não como administrador.
Function .onInstSuccess
  IfSilent 0 +2
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\${EXENAME}"'
FunctionEnd

Section "Uninstall"
  SetShellVarContext all
  nsExec::Exec 'taskkill /IM ${EXENAME} /F'
  Sleep 500
  Delete "$INSTDIR\${EXENAME}"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\LEIA-ME.txt"
  Delete "$INSTDIR\Desinstalar.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$SMSTARTUP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\LojaVarejo"
  ; Os dados da loja (banco e backups) NÃO são apagados: ficam em ProgramData\LojaVarejo
SectionEnd
