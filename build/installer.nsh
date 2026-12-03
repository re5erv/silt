!include "nsDialogs.nsh"

!ifndef BUILD_UNINSTALLER
  Var Dialog
  Var CheckApp
  Var CheckRoof
  Var CreateAppShortcut
  Var CreateRoofShortcut

  !macro customPageAfterChangeDir
    Page custom OptionsPageCreate OptionsPageLeave
  !macroend

  Function OptionsPageCreate
    nsDialogs::Create 1018
    Pop $Dialog
    ${If} $Dialog == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 16u "Choose additional desktop shortcuts:"
    Pop $0

    ${NSD_CreateCheckbox} 0 22u 100% 12u "Create desktop shortcut for SILT"
    Pop $CheckApp
    ${NSD_SetState} $CheckApp ${BST_CHECKED}

    ${NSD_CreateCheckbox} 0 40u 100% 12u "Create desktop shortcut for roof folder (workspace)"
    Pop $CheckRoof
    ${NSD_SetState} $CheckRoof ${BST_CHECKED}

    nsDialogs::Show
  FunctionEnd

  Function OptionsPageLeave
    ${NSD_GetState} $CheckApp $CreateAppShortcut
    ${NSD_GetState} $CheckRoof $CreateRoofShortcut
  FunctionEnd

  !macro customInstall
    CreateDirectory "$INSTDIR\roof"
    nsExec::ExecToLog 'icacls "$INSTDIR" /grant *S-1-5-32-545:(OI)(CI)F /T /Q'

    ${If} $CreateAppShortcut == ${BST_CHECKED}
      CreateShortCut "$DESKTOP\SILT.lnk" "$INSTDIR\SILT.exe"
    ${EndIf}

    ${If} $CreateRoofShortcut == ${BST_CHECKED}
      CreateShortCut "$DESKTOP\SILT roof.lnk" "$INSTDIR\roof" "" "$INSTDIR\resources\roof.ico" 0
    ${EndIf}
  !macroend
!endif

!macro customUnInstall
  Delete "$DESKTOP\SILT.lnk"
  Delete "$DESKTOP\SILT roof.lnk"
!macroend
