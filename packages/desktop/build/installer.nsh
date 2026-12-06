; Custom NSIS Maintenance Mode (Update / Repair / Uninstall) for Balacopapo Desktop.
; Expanded inside electron-builder's assistedInstaller.nsh (!ifndef BUILD_UNINSTALLER)
; after common.nsh, MUI2.nsh, multiUser.nsh, UAC.nsh, and (when multi-user) multiUserUi.nsh.

!macro customWelcomePage
  !include nsDialogs.nsh

  Var balaMaintDialog
  Var balaMaintRadioUpdate
  Var balaMaintRadioRepair
  Var balaMaintRadioUninstall
  Var balaMaintDescLabel
  Var balaMaintAction
  Var balaExistingPerUser
  Var balaExistingPerMachine

  Function balaDetectExistingInstall
    StrCpy $balaExistingPerUser "0"
    StrCpy $balaExistingPerMachine "0"

    !ifndef INSTALL_MODE_PER_ALL_USERS
      ${If} $perUserInstallationFolder != ""
        ${If} ${FileExists} "$perUserInstallationFolder\${APP_EXECUTABLE_FILENAME}"
        ${OrIf} ${FileExists} "$perUserInstallationFolder\${UNINSTALL_FILENAME}"
          StrCpy $balaExistingPerUser "1"
        ${EndIf}
      ${EndIf}
    !endif

    !ifdef INSTALL_MODE_PER_ALL_USERS_REQUIRED
      ${If} $perMachineInstallationFolder != ""
        ${If} ${FileExists} "$perMachineInstallationFolder\${APP_EXECUTABLE_FILENAME}"
        ${OrIf} ${FileExists} "$perMachineInstallationFolder\${UNINSTALL_FILENAME}"
          StrCpy $balaExistingPerMachine "1"
        ${EndIf}
      ${EndIf}
    !endif

    ; Respect explicit CLI scope switches so e.g. /currentuser on a per-machine-only host
    ; performs a fresh per-user install instead of falsely entering Maintenance Mode.
    !ifndef INSTALL_MODE_PER_ALL_USERS
      ${If} ${isForCurrentUser}
        StrCpy $balaExistingPerMachine "0"
      ${ElseIf} ${isForAllUsers}
        StrCpy $balaExistingPerUser "0"
      ${EndIf}
    !endif
  FunctionEnd

  Function balaWelcomePre
    ${If} ${Silent}
    ${OrIf} ${isUpdated}
    ${OrIf} ${UAC_IsInnerInstance}
      Abort
    ${EndIf}

    Call balaDetectExistingInstall
    ${If} $balaExistingPerUser == "1"
    ${OrIf} $balaExistingPerMachine == "1"
      Abort
    ${EndIf}
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE balaWelcomePre
  !insertmacro MUI_PAGE_WELCOME

  Page custom balaMaintenanceCreate balaMaintenanceLeave

  Function balaMaintenanceCreate
    ${If} ${Silent}
    ${OrIf} ${isUpdated}
    ${OrIf} ${UAC_IsInnerInstance}
      Abort
    ${EndIf}

    Call balaDetectExistingInstall
    ${If} $balaExistingPerUser == "0"
    ${AndIf} $balaExistingPerMachine == "0"
      Abort
    ${EndIf}

    ${If} $LANGUAGE = 1046
    ${OrIf} $LANGUAGE = 2070
      StrCpy $R0 "Manutenção do ${PRODUCT_NAME}"
      StrCpy $R1 "Escolha se deseja atualizar, reparar ou desinstalar a instalação existente."
    ${Else}
      StrCpy $R0 "${PRODUCT_NAME} Maintenance"
      StrCpy $R1 "Choose whether to update, repair, or uninstall the existing installation."
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "$R0" "$R1"

    nsDialogs::Create 1018
    Pop $balaMaintDialog
    ${If} $balaMaintDialog == error
      Abort
    ${EndIf}

    ${If} $LANGUAGE = 1046
    ${OrIf} $LANGUAGE = 2070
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

    ${If} $balaMaintAction == "repair"
      SendMessage $balaMaintRadioRepair ${BM_SETCHECK} ${BST_CHECKED} 0
      ${If} $LANGUAGE = 1046
      ${OrIf} $LANGUAGE = 2070
        SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Verifica e reinstala todos os arquivos do programa, módulos nativos e atalhos sem apagar seus dados."
      ${Else}
        SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Reinstalls all application files, native helpers, and shortcuts without deleting your user data."
      ${EndIf}
    ${Else}
      StrCpy $balaMaintAction "update"
      SendMessage $balaMaintRadioUpdate ${BM_SETCHECK} ${BST_CHECKED} 0
    ${EndIf}

    ${NSD_OnClick} $balaMaintRadioUpdate balaMaintOnSelectUpdate
    ${NSD_OnClick} $balaMaintRadioRepair balaMaintOnSelectRepair
    ${NSD_OnClick} $balaMaintRadioUninstall balaMaintOnSelectUninstall

    nsDialogs::Show
  FunctionEnd

  Function balaMaintOnSelectUpdate
    Pop $0
    StrCpy $balaMaintAction "update"
    ${If} $LANGUAGE = 1046
    ${OrIf} $LANGUAGE = 2070
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Instala a versão deste instalador sobre a atual mantendo suas contas, temas e preferências."
    ${Else}
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Installs this setup version over your existing installation while keeping your accounts, themes, and settings."
    ${EndIf}
  FunctionEnd

  Function balaMaintOnSelectRepair
    Pop $0
    StrCpy $balaMaintAction "repair"
    ${If} $LANGUAGE = 1046
    ${OrIf} $LANGUAGE = 2070
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Verifica e reinstala todos os arquivos do programa, módulos nativos e atalhos sem apagar seus dados."
    ${Else}
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Reinstalls all application files, native helpers, and shortcuts without deleting your user data."
    ${EndIf}
  FunctionEnd

  Function balaMaintOnSelectUninstall
    Pop $0
    StrCpy $balaMaintAction "uninstall"
    ${If} $LANGUAGE = 1046
    ${OrIf} $LANGUAGE = 2070
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Abre o desinstalador oficial para remover o ${PRODUCT_NAME} deste computador."
    ${Else}
      SendMessage $balaMaintDescLabel ${WM_SETTEXT} 0 "STR:Launches the uninstaller to remove ${PRODUCT_NAME} from this computer."
    ${EndIf}
  FunctionEnd

  Function balaMaintenanceLeave
    SendMessage $balaMaintRadioUninstall ${BM_GETCHECK} 0 0 $0
    ${If} $0 = ${BST_CHECKED}
      StrCpy $balaMaintAction "uninstall"
      Call balaDetectExistingInstall
      StrCpy $1 ""
      StrCpy $2 ""

      !ifndef INSTALL_MODE_PER_ALL_USERS
        ${If} $balaExistingPerUser == "1"
        ${AndIf} ${FileExists} "$perUserInstallationFolder\${UNINSTALL_FILENAME}"
          StrCpy $1 "$perUserInstallationFolder\${UNINSTALL_FILENAME}"
          ${If} $balaExistingPerMachine == "0"
            StrCpy $2 "/currentuser"
          ${EndIf}
        ${EndIf}
      !endif

      !ifdef INSTALL_MODE_PER_ALL_USERS_REQUIRED
        ${If} $1 == ""
        ${AndIf} $balaExistingPerMachine == "1"
        ${AndIf} ${FileExists} "$perMachineInstallationFolder\${UNINSTALL_FILENAME}"
          StrCpy $1 "$perMachineInstallationFolder\${UNINSTALL_FILENAME}"
          ${If} $balaExistingPerUser == "0"
            StrCpy $2 "/allusers"
          ${EndIf}
        ${EndIf}
      !endif

      ${If} $1 == ""
      ${AndIf} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
        StrCpy $1 "$INSTDIR\${UNINSTALL_FILENAME}"
      ${EndIf}

      ${If} $1 != ""
        ClearErrors
        ${If} $2 != ""
          Exec '"$1" $2'
        ${Else}
          Exec '"$1"'
        ${EndIf}
        ${If} ${Errors}
          ${If} $LANGUAGE = 1046
          ${OrIf} $LANGUAGE = 2070
            MessageBox MB_OK|MB_ICONEXCLAMATION "Não foi possível iniciar o desinstalador do ${PRODUCT_NAME}."
          ${Else}
            MessageBox MB_OK|MB_ICONEXCLAMATION "Could not launch the ${PRODUCT_NAME} uninstaller."
          ${EndIf}
          Abort
        ${EndIf}
        !insertmacro quitSuccess
      ${Else}
        ${If} $LANGUAGE = 1046
        ${OrIf} $LANGUAGE = 2070
          MessageBox MB_OK|MB_ICONEXCLAMATION "Não foi possível localizar o desinstalador do ${PRODUCT_NAME}. Selecione Reparar para restaurar a instalação."
        ${Else}
          MessageBox MB_OK|MB_ICONEXCLAMATION "Could not locate the ${PRODUCT_NAME} uninstaller. Select Repair to restore the installation."
        ${EndIf}
        Abort
      ${EndIf}
    ${EndIf}

    SendMessage $balaMaintRadioRepair ${BM_GETCHECK} 0 0 $0
    ${If} $0 = ${BST_CHECKED}
      StrCpy $balaMaintAction "repair"
    ${Else}
      StrCpy $balaMaintAction "update"
    ${EndIf}
  FunctionEnd
!macroend

!macro customInstallMode
  ; When exactly one existing installation is present and the user already chose
  ; Update or Repair on the Maintenance page, automatically reuse that scope.
  !ifndef BUILD_UNINSTALLER
    !ifndef ONE_CLICK
      Call balaDetectExistingInstall
      ${If} $balaExistingPerUser == "1"
      ${AndIf} $balaExistingPerMachine == "0"
        StrCpy $isForceCurrentInstall "1"
      ${ElseIf} $balaExistingPerMachine == "1"
      ${AndIf} $balaExistingPerUser == "0"
        StrCpy $isForceMachineInstall "1"
      ${EndIf}
    !endif
  !endif
!macroend

!macro customInstall
  ; When Repair is selected in Maintenance mode and electron-builder's KeepShortcuts
  ; mechanism skipped shortcut creation, recreate Start Menu and Desktop shortcuts.
  !ifndef ONE_CLICK
    ${If} $balaMaintAction == "repair"
    ${AndIf} $keepShortcuts != "false"
      StrCpy $keepShortcuts "false"
      !insertmacro addStartMenuLink $keepShortcuts
      !insertmacro addDesktopLink $keepShortcuts
      ${If} ${FileExists} "$newStartMenuLink"
        StrCpy $launchLink "$newStartMenuLink"
      ${EndIf}
    ${EndIf}
  !endif
!macroend
