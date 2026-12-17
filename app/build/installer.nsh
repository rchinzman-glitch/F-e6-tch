; F-e6-tch installer additions (electron-builder NSIS include).
; Adds a page that walks the user through getting an e621 API key. What is typed there
; is handed to the app in %APPDATA%\F-e6-tch\pending-credentials.json, which the app
; reads once on first start, stores encrypted (Windows DPAPI) and deletes. Until that
; first start the key sits in that file in plain text (the page says so).
; Both values are limited to printable ASCII without spaces (and ':' in the username),
; the same rule the app applies, so the hand-written JSON below never needs escaping
; beyond the \ and " that E6Check escapes, and the ANSI file write is plain ASCII.

!ifndef BUILD_UNINSTALLER
!include nsDialogs.nsh
!include LogicLib.nsh

Var E6Dlg
Var E6UserField
Var E6KeyField
Var E6User
Var E6Key
Var E6Bad

; Functions sit inside the page macro so they are compiled after MUI2 is included.
!macro customPageAfterChangeDir
  Page custom E6ApiKeyPage E6ApiKeyLeave
Function E6ApiKeyPage
  !insertmacro MUI_HEADER_TEXT "Connect your e621 account (optional)" "An API key lets F-e6-tch show posts hidden from guests and your private favorites."
  nsDialogs::Create 1018
  Pop $E6Dlg
  ${If} $E6Dlg == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 70u "1.  Click $\"Open e621$\" below and sign in to your account.$\r$\n2.  On your account page choose $\"Manage API Access$\" (in the sidebar, or under Settings).$\r$\n3.  Click $\"Create$\" if you have no key yet, then copy the key.$\r$\n4.  Type your e621 username and paste the key below.$\r$\n$\r$\nLeave both empty to skip; you can add them any time in the app under Settings."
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

  ${NSD_CreateLabel} 0 130u 100% 20u "The key is kept in a temporary file in plain text until F-e6-tch first starts, which then stores it encrypted for your Windows account and deletes that file."
  Pop $0

  nsDialogs::Show
FunctionEnd

Function E6OpenSite
  ExecShell "open" "https://e621.net/users/home"
FunctionEnd

; Checks $R0 (a username when $R1 is 1, else a key): every character must be printable
; ASCII without spaces, and a username has no ':'. Sets $E6Bad to 1 when one isn't, and
; leaves $R0 with \ and " escaped for JSON. Uses $1-$5; $R0/$R1 are the caller's.
Function E6Check
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  StrCpy $E6Bad 0
  StrCpy $5 ""
  StrCpy $2 0
  ${Do}
    StrCpy $3 $R0 1 $2
    ${If} $3 == ""
      ${Break}
    ${EndIf}
    ; Allowed characters, compared one by one. S== matches case exactly; both cases are listed.
    StrCpy $4 0
    ${Do}
      StrCpy $1 "!#$$%&'()*+,-./0123456789;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~:\$\"" 1 $4
      ${If} $1 == ""
        StrCpy $E6Bad 1
        ${Break}
      ${EndIf}
      ${If} $1 S== $3
        ${Break}
      ${EndIf}
      IntOp $4 $4 + 1
    ${Loop}
    ${If} $3 == ":"
    ${AndIf} $R1 == 1
      StrCpy $E6Bad 1
    ${EndIf}
    ${If} $3 == '"'
      StrCpy $3 '\"' 
    ${ElseIf} $3 == "\"
      StrCpy $3 "\\"
    ${EndIf}
    StrCpy $5 "$5$3"
    IntOp $2 $2 + 1
  ${LoopUntil} $E6Bad == 1
  StrCpy $R0 $5
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
FunctionEnd

Function E6ApiKeyLeave
  ${NSD_GetText} $E6UserField $E6User
  ${NSD_GetText} $E6KeyField $E6Key
  ${If} $E6Key != ""
  ${AndIf} $E6User == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "Please also enter the username the key belongs to, or clear the key to skip."
    Abort
  ${EndIf}
  ${If} $E6User != ""
  ${AndIf} $E6Key == ""
    MessageBox MB_ICONQUESTION|MB_YESNO "The username is only saved together with an API key, so it will not be kept. You can add both later under Settings.$\r$\n$\r$\nContinue without signing in?" IDYES +2
    Abort
    StrCpy $E6User ""
  ${EndIf}
  ${If} $E6Key != ""
    StrCpy $R0 $E6User
    StrCpy $R1 1
    Call E6Check
    ${If} $E6Bad == 1
      MessageBox MB_ICONEXCLAMATION|MB_OK "The username can only use letters, numbers and symbols: no spaces, colons or accented letters."
      Abort
    ${EndIf}
    StrCpy $R0 $E6Key
    StrCpy $R1 0
    Call E6Check
    ${If} $E6Bad == 1
      MessageBox MB_ICONEXCLAMATION|MB_OK "That API key has characters an e621 key never has (spaces or accented letters). Copy it again from your e621 account page."
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd
!macroend

!macro customInstall
  ; The app was called "e6 desktop" before: drop that name's shortcuts so only the new ones stay.
  Delete "$DESKTOP\e6 desktop.lnk"
  Delete "$SMPROGRAMS\e6 desktop.lnk"
  ${If} $E6Key != ""
    ; The installer's own code may use these registers too: keep them as they were.
    Push $0
    Push $R0
    Push $R1
    Push $R2
    CreateDirectory "$APPDATA\F-e6-tch"
    ; Escaped here (not on the page), so going Back and Next again never escapes twice.
    StrCpy $R0 $E6User
    StrCpy $R1 1
    Call E6Check
    StrCpy $R2 $R0
    StrCpy $R0 $E6Key
    StrCpy $R1 0
    Call E6Check
    FileOpen $0 "$APPDATA\F-e6-tch\pending-credentials.json" w
    FileWrite $0 '{"username":"$R2","apiKey":"$R0"}'
    FileClose $0
    Pop $R2
    Pop $R1
    Pop $R0
    Pop $0
  ${EndIf}
!macroend
!endif

; Always install for the current user only: no "for all users" choice, no admin prompt.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Version 0.1.0 ran as "e6 desktop.exe". The installer's own running-app check only knows
; the new name, so look for the old one too: files in use can't be replaced.
!macro customInit
  Push $0
  Push $1
  e6OldAppCheck:
  ; The command after /c must not start with a quote, or cmd strips the outer pair of quotes
  ; and the pipe stops working. $SYSDIR has no spaces, so the tools need none.
  nsExec::ExecToStack '"$SYSDIR\cmd.exe" /c $SYSDIR\tasklist.exe /FI "IMAGENAME eq e6 desktop.exe" /NH | $SYSDIR\find.exe /I "e6 desktop.exe"'
  Pop $0
  Pop $1
  ${If} $0 == 0
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "e6 desktop (the old name of F-e6-tch) is still running.$\r$\n$\r$\nClose it, then choose Retry." /SD IDCANCEL IDRETRY e6OldAppCheck
    Pop $1
    Pop $0
    Quit
  ${EndIf}
  Pop $1
  Pop $0
!macroend

; Uninstalling leaves settings and saved posts alone, but not a key the installer collected
; that the app never picked up (it hasn't been started since): that file is plain text.
!macro customUnInstall
  Delete "$APPDATA\F-e6-tch\pending-credentials.json"
!macroend
