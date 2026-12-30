; NeoX Code Studio - custom NSIS hooks
;
; electron-builder removes the ProgID registered for .nxc on uninstall, but
; its stock APP_UNASSOCIATE macro does not remove the extension's default
; value. Clean it up only when it still points at our own ProgID, so an
; association deliberately re-assigned by the user is never touched.

!macro customUnInstall
  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\.nxc" ""
  ${if} $0 == "NeoX Code Source"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.nxc" ""
    ; DeleteRegKey only removes the key when it has no remaining values/subkeys.
    DeleteRegKey SHELL_CONTEXT "Software\Classes\.nxc"
  ${endif}
!macroend
