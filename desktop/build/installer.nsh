!macro customUnInstall
  MessageBox MB_YESNO "Keep my workspace data (Groups, Accounts, Browser Profiles)? Click Yes to keep data, No to delete permanently." IDYES keep
    RMDir /r "$APPDATA\\AI Workspace Manager"
    Goto done
  keep:
    DetailPrint "Keeping user data at $APPDATA\\AI Workspace Manager as requested"
  done:
!macroend
