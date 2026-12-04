#!/usr/bin/env bash
# Double-clic : rend téléchargeable le PDF d'une analyse des « Jeudis de l'analyse » et le signale sous la vidéo YouTube.
# 1. Dossier des analyses (hors projet) : vérifié au départ ; déplacé → choisir son nouvel emplacement (retenu dans ~/.cami/dossier-analyses).
# 2. Choix de l'analyse (dossiers Direct-YT-AAAA-MM-JJ) et du PDF (dossier export/).
# 3. PDF déposé sur le serveur : www/analyse_musicale/analyses-en-direct/analyse-jeudi-AAAA-MM-JJ.pdf
#    (dossier protégé du --delete du déploiement : jamais renvoyé ni effacé à la mise en ligne).
# 4. Vidéo de la séance (lien enregistré dans le calendrier) : ligne « Télécharger l'analyse… » ajoutée à sa description,
#    après la ligne « Œuvre analysée » (remplacée si déjà présente). Jeton YouTube lu sur le serveur.
cd "$(dirname "$0")/.." || exit 1
clear; clear
PROGRAMME=$(cat <<'PYTHON'
import json, os, re, subprocess, sys, urllib.parse, urllib.request

SITE = 'https://www.analyse-musicale.fr'
SSH = 'icare@ssh-icare.alwaysdata.net'
DISTANT = 'www/analyse_musicale/analyses-en-direct'
MEMO = os.path.expanduser('~/.cami/dossier-analyses')
DEFAUT = os.path.expanduser('~/Documents/Musique/CAMI/Jeudis-de-lanalyse/Analyses')
LIGNE = '📄 Télécharger l’analyse en direct en PDF (inachevée) : '

def fin(msg, code=1):
    print('\n' + msg)
    sys.exit(code)

# 1. Dossier des analyses
dossier = open(MEMO).read().strip() if os.path.exists(MEMO) else DEFAUT
if not os.path.isdir(dossier):
    print(f"Dossier des analyses introuvable : {dossier}\nChoisir son nouvel emplacement (dossier contenant les Direct-YT-…).")
    r = subprocess.run(['osascript', '-e', 'POSIX path of (choose folder with prompt "Nouvel emplacement du dossier des analyses")'],
                       capture_output=True, text=True)
    dossier = r.stdout.strip().rstrip('/')
    if not dossier:
        fin('Aucun dossier choisi.', 0)
    os.makedirs(os.path.dirname(MEMO), exist_ok=True)
    open(MEMO, 'w').write(dossier)
    print(f'Emplacement retenu : {dossier}')

# 2. Analyse et PDF
analyses = sorted((d for d in os.listdir(dossier) if re.match(r'^Direct-YT-\d{4}-\d{2}-\d{2}$', d)
                   and os.path.isdir(os.path.join(dossier, d, 'export'))), reverse=True)
if not analyses:
    fin(f'Aucune analyse avec dossier export/ dans {dossier}', 0)
for i, a in enumerate(analyses, 1):
    print(f'{i}. {a}')
choix = input('Numéro de l’analyse (Entrée = 1) : ').strip() or '1'
if not choix.isdigit() or not 1 <= int(choix) <= len(analyses):
    fin('Numéro invalide.')
analyse = analyses[int(choix) - 1]
jour = analyse[len('Direct-YT-'):]
export = os.path.join(dossier, analyse, 'export')
pdfs = sorted(f for f in os.listdir(export) if f.lower().endswith('.pdf'))
if not pdfs:
    fin(f'Aucun PDF dans {export}', 0)
if len(pdfs) == 1:
    pdf = pdfs[0]
else:
    for i, f in enumerate(pdfs, 1):
        print(f'{i}. {f} ({os.path.getsize(os.path.join(export, f)) / 1e6:.1f} Mo)')
    choix = input('Numéro du PDF : ').strip()
    if not choix.isdigit() or not 1 <= int(choix) <= len(pdfs):
        fin('Numéro invalide.')
    pdf = pdfs[int(choix) - 1]
source = os.path.join(export, pdf)

# Vidéo de la séance
seance = json.load(urllib.request.urlopen(SITE + '/api/etat.php'))['seances'].get(jour)
m = re.search(r'(?:v=|youtu\.be/|/live/)([\w-]{11})', (seance or {}).get('youtube') or '')
if not m:
    fin(f'Aucune vidéo YouTube enregistrée dans la séance du {jour}.')
video = m.group(1)
nom = f'analyse-jeudi-{jour}.pdf'
lien = f'{SITE}/analyses-en-direct/{nom}'
print(f'\nPDF : {source}\nEn ligne : {lien}\nVidéo : https://www.youtube.com/watch?v={video}')
if input('Procéder ? (o/n) ').strip().lower() != 'o':
    fin('Abandonné.', 0)

# 3. Dépôt sur le serveur
subprocess.run(['ssh', SSH, f'mkdir -p {DISTANT}'], check=True)
subprocess.run(['scp', '-q', source, f'{SSH}:{DISTANT}/{nom}'], check=True)
try:
    urllib.request.urlopen(urllib.request.Request(lien, method='HEAD'))
except Exception as err:
    fin(f'PDF déposé mais inaccessible ({err}) : {lien}')
print('PDF en ligne.')

# 4. Description de la vidéo
cles = json.loads(subprocess.run(['ssh', SSH, 'cat data/analyse_musicale/youtube.json'], capture_output=True, text=True, check=True).stdout)
jeton = json.load(urllib.request.urlopen('https://oauth2.googleapis.com/token', urllib.parse.urlencode({
    'client_id': cles['client_id'], 'client_secret': cles['client_secret'],
    'refresh_token': cles['refresh_token'], 'grant_type': 'refresh_token'}).encode()))['access_token']
entete = {'Authorization': f'Bearer {jeton}', 'Content-Type': 'application/json; charset=UTF-8'}
items = json.load(urllib.request.urlopen(urllib.request.Request(
    f'https://www.googleapis.com/youtube/v3/videos?part=snippet&id={video}', headers=entete)))['items']
if not items:
    fin(f'Vidéo {video} introuvable sur la chaîne.')
snippet = items[0]['snippet']

def avec_lien(description):
    lignes = description.split('\n')
    lignes = [l for l in lignes if not l.startswith(LIGNE)]
    nouvelle = LIGNE + lien
    for i, l in enumerate(lignes):
        if l.startswith('Œuvre analysée'):
            return '\n'.join(lignes[:i + 1] + [nouvelle] + lignes[i + 1:])
    return '\n'.join([nouvelle, ''] + lignes)   # sans ligne « Œuvre analysée » : en tête

snippet['description'] = avec_lien(snippet.get('description', ''))
garder = {k: snippet[k] for k in ('title', 'description', 'categoryId', 'tags', 'defaultLanguage', 'defaultAudioLanguage') if k in snippet}
urllib.request.urlopen(urllib.request.Request('https://www.googleapis.com/youtube/v3/videos?part=snippet',
    json.dumps({'id': video, 'snippet': garder}).encode(), entete, method='PUT'))
print('Description de la vidéo mise à jour.')
PYTHON
)
python3 -c "$PROGRAMME"
read -n 1 -s -r -p "Appuyer sur une touche pour fermer…"
