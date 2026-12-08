#!/usr/bin/env bash
# Double-clic : ouvre une fenêtre Safari du profil « CAMI Diffusion », placée tout à gauche de l'écran
# (annonces Facebook et diffusion des Jeudis de l'analyse musicale sur les forums, agendas…).
# Usage : safari-diffusion.command [URL]   (aussi appelé par la section Diffusion du site local)
# Prérequis : le Terminal (ou l'appli qui lance ce script) autorisé dans Réglages Système > Confidentialité > Accessibilité.
PROFIL="CAMI Diffusion"
osascript - "$PROFIL" "${1:-}" <<'APPLESCRIPT'
on run argv
  set voulu to "Nouvelle fenêtre " & (item 1 of argv)
  set adresse to item 2 of argv
  tell application "Safari"
    activate
    set avant to id of every window
  end tell
  tell application "System Events" to tell process "Safari"
    set trouve to false
    repeat with mi in menu items of menu 1 of menu bar item 3 of menu bar 1
      if (name of mi as text) is voulu then
        click mi
        set trouve to true
        exit repeat
      end if
    end repeat
  end tell
  if not trouve then
    display notification ("Profil Safari « " & (item 1 of argv) & " » introuvable.") with title "Diffusion CAMI"
    return
  end if
  tell application "Safari"
    repeat 30 times
      delay 0.5
      repeat with w in every window
        if (id of w) is not in avant then
          set {x1, y1, x2, y2} to bounds of w
          set bounds of w to {0, y1, x2 - x1, y2}
          if adresse is not "" then set URL of current tab of w to adresse
          return
        end if
      end repeat
    end repeat
  end tell
end run
APPLESCRIPT
