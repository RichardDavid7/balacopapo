; Custom NSIS Maintenance Mode (Update / Repair / Uninstall) for Balacopapo Desktop.
; Expanded inside electron-builder's assistedInstaller.nsh (!ifndef BUILD_UNINSTALLER)
; after common.nsh, MUI2.nsh, multiUser.nsh, LogicLib.nsh, and nsDialogs.nsh are included.

!macro customWelcomePage
  Var /GLOBAL balaMaintDialog
  Var /GLOBAL balaMaintRadioUpdate
  Var /GLOBAL balaMaintRadioRepair
  Var /GLOBAL balaMaintRadioUninstall
  Var /GLOBAL balaMaintDescLabel
  Var /GLOBAL balaMaintAction

  Function balaWelcomePre
    ${If} ${Silent}
    ${OrIf} ${isUpdated}
      Abort
    ${EndIf}
    ${If} $hasPerUserInstallation == "1"
    ${OrIf} $hasPerMachineInstallation == "1"
      Abort
    ${EndIf}
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE balaWelcomePre
  !insertmacro MUI_PAGE_WELCOME

  Page custom balaMaintenanceCreate balaMaintenanceLeave

  Function balaMaintenanceCreate
    ${If} ${Silent}
    ${OrIf} ${isUpdated}
      Abort
    ${EndIf}
    ${If} $hasPerUserInstallation != "1"
    ${AndIf} $hasPerMachineInstallation != "1"
      Abort
    ${EndIf}

    StrCpy $balaMaintAction "update"

    ${If} $LANGUAGE == 1046
    ${OrIf} $LANGUAGE == 2070
      !insertmacro MUI_HEADER_TEXT "Manutenção do ${PRODUCT_NAME}" "Escolha se deseja atualizar, reparar ou desinstalar a instalação existente."
    ${Else}
      !insertmacro MUI_HEADER_TEXT "${PRODUCT_NAME} Maintenance" "Choose whether to update, repair, or uninstall the existing installation."
    ${EndIf}

    nsDialogs::Create 1018
    Pop $balaMaintDialog
    ${If} $balaMaintDialog == error
      Abort
    ${EndIf}

    ${If} $LANGUAGE == 1046
    ${OrIf} $LANGUAGE == 2070
      ${NSD_CreateLabel} 0u 0u 300u 24u "O ${PRODUCT_NAME} já está instalado neste computador. Selecione a operação desejada abaixo:"
      Pop $0

      ${NSD_CreateRadioButton} 10u 30u 280u 16u "Atualizar instalação (Recomendado)"
      Pop $balaMaintRadioUpdate

      ${NSD_CreateRadioButton} 10u 52u 280u 16u "Reparar instalação (Reinstalar arquivos e atalhos)"
      Pop $balaMaintRadioRepair

      ${NSD_CreateRadioButton} 10u 74u 280u 16u "Desinstalar o ${PRODUCT_NAME}"
      Pop $balaMaintRadioUninstall

      ${NSD_CreateLabel} 10u 102u 280u 34u "Instala a versão deste instalador sobre a atual mantendo suas contas, temas e preferências."
      Pop $balaMaintDescLabel
    ${Else}
      ${NSD_CreateLabel} 0u 0u 300u 24u "${PRODUCT_NAME} is already installed on this computer. Select an operation below:"
      Pop $0

      ${NSD_CreateRadioButton} 10u 30u 280u 16u "Update installation (Recommended)"
      Pop $balaMaintRadioUpdate

      ${NSD_CreateRadioButton} 10u 52u 280u 16u "Repair installation (Reinstall files and shortcuts)"
      Pop $balaMaintRadioRepair

      ${NSD_CreateRadioButton} 10u 74u 280u 16u "Uninstall ${PRODUCT_NAME}"
      Pop $balaMaintRadioUninstall

      ${NSD_CreateLabel} 10u 102u 280u 34u "Installs this setup version over your existing installation while keeping your accounts, themes, and settings."
      Pop $balaMaintDescLabel
    ${EndIf}

    SendMessage $balaMaintRadioUpdate ${BM_SETCHECK} ${BST_CHECKED} 0
    ${NSD_OnClick} $balaMaintRadioUpdate balaMaintOnSelectUpdate
    ${NSD_OnClick} $balaMaintRadioRepair balaMaintOnSelectRepair
    ${NSD_OnClick} $balaMaintRadioUninstall balaMaintOnSelectUninstall

    nsDialogs::Show
  FunctionEnd

  Function balaMaintOnSelectUpdate
    Pop $0
    StrCpy $balaMaintAction "update"
    ${If} $LANGUAGE == 1046
    ${OrIf} $LANGUAGE == 2070
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Instala a versão deste instalador sobre a atual mantendo suas contas, temas e preferências."
    ${Else}
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Installs this setup version over your existing installation while keeping your accounts, themes, and settings."
    ${EndIf}
  FunctionEnd

  Function balaMaintOnSelectRepair
    Pop $0
    StrCpy $balaMaintAction "repair"
    ${If} $LANGUAGE == 1046
    ${OrIf} $LANGUAGE == 2070
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Verifica e reinstala todos os arquivos do programa, módulos nativos e atalhos sem apagar seus dados."
    ${Else}
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Reinstalls all application files, native helpers, and shortcuts without deleting your user data."
    ${EndIf}
  FunctionEnd

  Function balaMaintOnSelectUninstall
    Pop $0
    StrCpy $balaMaintAction "uninstall"
    ${If} $LANGUAGE == 1046
    ${OrIf} $LANGUAGE == 2070
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Abre o desinstalador oficial para remover o ${PRODUCT_NAME} deste computador."
    ${Else}
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Launches the uninstaller to remove ${PRODUCT_NAME} from this computer."
    ${EndIf}
  FunctionEnd

  Function balaMaintenanceLeave
    SendMessage $balaMaintRadioUninstall ${BM_GETCHECK} 0 0 $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $1 ""
      ${If} $hasPerUserInstallation == "1"
      ${AndIf} $perUserInstallationFolder != ""
        IfFileExists "$perUserInstallationFolder\${UNINSTALL_FILENAME}" 0 +2
          StrCpy $1 "$perUserInstallationFolder\${UNINSTALL_FILENAME}"
      ${EndIf}
      ${If} $1 == ""
      ${AndIf} $hasPerMachineInstallation == "1"
      ${AndIf} $perMachineInstallationFolder != ""
        IfFileExists "$perMachineInstallationFolder\${UNINSTALL_FILENAME}" 0 +2
          StrCpy $1 "$perMachineInstallationFolder\${UNINSTALL_FILENAME}"
      ${EndIf}
      ${If} $1 == ""
        IfFileExists "$INSTDIR\${UNINSTALL_FILENAME}" 0 +2
          StrCpy $1 "$INSTDIR\${UNINSTALL_FILENAME}"
      ${EndIf}

      ${If} $1 != ""
        Exec '"$1"'
        !insertmacro quitSuccess
      ${Else}
        ${If} $LANGUAGE == 1046
        ${OrIf} $LANGUAGE == 2070
          MessageBox MB_OK|MB_ICONEXCLAMATION "Não foi possível localizar o desinstalador em $INSTDIR."
        ${Else}
          MessageBox MB_OK|MB_ICONEXCLAMATION "Could not locate the uninstaller in $INSTDIR."
        ${EndIf}
        Abort
      ${EndIf}
    ${EndIf}
  FunctionEnd
!endmacro

!macro customInstallMode
  ; When exactly one existing installation is present and the user already chose
  ; Update or Repair on the Maintenance page, automatically reuse that scope.
  !ifndef BUILD_UNINSTALLER
    ${If} $hasPerUserInstallation == "1"
    ${AndIf} $hasPerMachineInstallation == "0"
      StrCpy $isForceCurrentInstall "1"
    ${ElseIf} $hasPerMachineInstallation == "1"
    ${AndIf} $hasPerUserInstallation == "0"
      StrCpy $isForceMachineInstall "1"
    ${EndIf}
  !endif
!endmacro
