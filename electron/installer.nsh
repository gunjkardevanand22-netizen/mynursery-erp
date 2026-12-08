; Custom NSIS Installer Script for My Nursery (ANM - Axiomate Nursery Management)
; Preserves customer backups and license files inside %LOCALAPPDATA%
; during both upgrades and uninstallation.

!macro customInstall
  ; Ensure permanent customer data root exists outside the installation folder
  CreateDirectory "$LOCALAPPDATA\Axiomate\MyNursery\customers\default"
  CreateDirectory "$LOCALAPPDATA\Axiomate\MyNursery\customers\default\backups"
  CreateDirectory "$LOCALAPPDATA\Axiomate\MyNursery\customers\default\updates"
!macroend

!macro customUnInstall
  ; IMPORTANT: Do NOT delete $LOCALAPPDATA\Axiomate\MyNursery during uninstall.
  ; Customer backups, audit logs, and license records remain preserved
  ; so accidental uninstall or version upgrades never cause data loss.
  DetailPrint "Preserving customer database and backups in $LOCALAPPDATA\Axiomate\MyNursery"
!macroend
