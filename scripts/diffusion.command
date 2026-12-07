#!/usr/bin/env bash
# Double-clic : ouvre la section locale « Diffusion » (messages, lieux, envois) dans Safari.
# Lance le serveur local du site s'il ne tourne pas déjà. Données : ~/Library/Application Support/CAMI/diffusion.sqlite
cd "$(dirname "$0")/../site" || exit 1
[ -d node_modules ] || npm install
URL="http://localhost:4321/diffusion/"
curl -s -o /dev/null "$URL" || npx astro dev --port 4321 >/dev/null 2>&1
for i in $(seq 1 60); do curl -s -o /dev/null "$URL" && break; sleep 0.5; done
open -a Safari "$URL"
