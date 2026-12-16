; e6 desktop installer additions (electron-builder NSIS include).
; Adds a page that walks the user through getting an e621 API key. What is typed there
; is handed to the app in %APPDATA%\e6-desktop\pending-credentials.json, which the app
; reads once on first start, stores encrypted (Windows DPAPI) and deletes.

!ifndef BUILD_UNINSTALLER
!include nsDialogs.nsh
!include LogicLib.nsh

Var E6Dlg
Var E6UserField
Var E6KeyField
Var E6User
Var E6Key

; Functions sit inside the page macro so they are compiled after MUI2 is included.
!macro customPageAfterChangeDir
  Page custom E6ApiKeyPage E6ApiKeyLeave
Function E6ApiKeyPage
  !insertmacro MUI_HEADER_TEXT "Connect your e621 account (optional)" "An API key lets e6 desktop show posts hidden from guests and your private favorites."
  nsDialogs::Create 1018
  Pop $E6Dlg
  ${If} $E6Dlg == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 70u "1.  Click $\"Open e621$\" below and sign in to your account.$\r$\n2.  On your account page choose $\"Manage API Access$\" (in the sidebar, or under Settings).$\r$\n3.  Click $\"Create$\" if you have no key yet, then copy the key.$\r$\n4.  Type your e621 username and paste the key below.$\r$\n$\r$\nYou can skip this and add it any time in the app under Settings."
  Pop $0

  ${NSD_CreateButton} 0 72u 110u 15u "Open e621 account page"
  Pop $0
  ${NSD_OnClick} $0 E6OpenSite

  ${NSD_CreateLabel} 0 96u 60u 12u "Username"
  Pop $0
  ${NSD_CreateText} 62u 94u 150u 13u "$E6User"
  Pop $E6UserField

  ${NSD_CreateLabel} 0 114u 60u 12u "API key"
  Pop $0
  ${NSD_CreatePassword} 62u 112u 220u 13u "$E6Key"
  Pop $E6KeyField

  nsDialogs::Show
FunctionEnd

Function E6OpenSite
  ExecShell "open" "https://e621.net/users/home"
FunctionEnd

Function E6ApiKeyLeave
  ${NSD_GetText} $E6UserField $E6User
  ${NSD_GetText} $E6KeyField $E6Key
  ${If} $E6Key != ""
  ${AndIf} $E6User == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "Please also enter the username the key belongs to, or clear the key to skip."
    Abort
  ${EndIf}
FunctionEnd
!macroend

!macro customInstall
  ${If} $E6Key != ""
    CreateDirectory "$APPDATA\e6-desktop"
    FileOpen $0 "$APPDATA\e6-desktop\pending-credentials.json" w
    FileWrite $0 '{"username":"$E6User","apiKey":"$E6Key"}'
    FileClose $0
  ${EndIf}
!macroend
!endif

; Always install for the current user only: no "for all users" choice, no admin prompt.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
