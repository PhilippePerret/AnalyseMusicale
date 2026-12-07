#!/usr/bin/env bash
# Double-clic : ouvre Google Chrome dans le profil « CAMI Diffusion » (diffusion des annonces des Jeudis de l'analyse musicale).
# Toujours ce profil, quel que soit le dernier profil utilisé. Comptes des lieux créés avec contact@analyse-musicale.fr.
# Usage : chrome-diffusion.command [URL]
open -na "Google Chrome" --args --profile-directory="CAMI Diffusion" ${1:+"$1"}
