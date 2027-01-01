#!/usr/bin/env bash
# Double-clic : simulation LOCALE du site (cours en groupe…), totalement indépendante du site en ligne.
#   Site simulé : http://localhost:4330/   —   Mails et SMS : Mailpit, http://localhost:8025/
#   Base, sessions, site construit : ~/Library/Application Support/CAMI/simulation/
# Laisser cette fenêtre ouverte ; ⌃C pour arrêter.
RACINE="$(cd "$(dirname "$0")/.." && pwd)"
SIM="$HOME/Library/Application Support/CAMI/simulation"
PORT=4330
URL="http://localhost:$PORT"
MAILPIT="$(command -v mailpit || echo /opt/homebrew/bin/mailpit)"
mkdir -p "$SIM"
[ -f "$RACINE/iban/iban.pdf" ] && cp "$RACINE/iban/iban.pdf" "$SIM/iban.pdf"

# Environnement de la simulation (lu par l'API PHP)
export CAMI_DB="$SIM/cami.sqlite"
export CAMI_SITE="$URL"
export CAMI_SMS_MAIL=1
SENDMAIL="sendmail_path=$MAILPIT sendmail -S 127.0.0.1:1025"

PIDS=()
arreter() { kill "${PIDS[@]}" 2>/dev/null; exit 0; }
trap arreter INT TERM EXIT

# Mailpit (si pas déjà lancé)
if ! curl -s -o /dev/null http://localhost:8025/; then
  "$MAILPIT" --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025 >/dev/null 2>&1 &
  PIDS+=($!)
fi

# Construction du site simulé
cd "$RACINE/site" || exit 1
[ -d node_modules ] || npm install
echo "Construction du site simulé…"
npx astro build --outDir "$SIM/site" >/dev/null || { echo "Échec de la construction"; exit 1; }

# Serveur PHP du site simulé
php -d "$SENDMAIL" -S "127.0.0.1:$PORT" -t "$SIM/site" >/dev/null 2>&1 &
PIDS+=($!)

# Tâches périodiques (échéances, rappels…) : toutes les minutes
( while true; do php -d "$SENDMAIL" "$SIM/site/api/_taches.php"; sleep 60; done ) &
PIDS+=($!)

for i in $(seq 1 60); do curl -s -o /dev/null "$URL/" && break; sleep 0.5; done
open -a Safari "http://localhost:8025/"
open -a Safari "$URL/cours/groupes/"
echo "Simulation active : $URL   —   Mailpit : http://localhost:8025/   (⌃C pour arrêter)"
wait
