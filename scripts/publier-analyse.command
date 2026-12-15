#!/usr/bin/env bash
# Double-clic après une séance des « Jeudis de l'analyse » (dernière analyse du dossier local des analyses) :
# 1. vérifie export/direct.mp4 (vidéo finale montée) et export/analyse-direct-….pdf ;
# 2. dépose le PDF sur le serveur (www/analyse_musicale/analyses-en-direct/, protégé du --delete du déploiement) ;
# 3. dépose la vidéo sur YouTube (publication immédiate, titre « Analyse Musicale en Direct — <compositeur> <œuvre> »,
#    description site/src/content/youtube/description-direct.txt + ligne du PDF sous « Œuvre analysée ») ;
# 4. remplace le lien de la séance du calendrier (direct YouTube) par celui de la vidéo ;
# 5. succès : fichier publication-cami.txt écrit dans le dossier de l'analyse (analyse jamais retraitée).
# Dossier local des analyses déplacé : son nouvel emplacement est demandé (retenu dans ~/.cami/dossier-analyses).
# Jeton YouTube lu sur le serveur (data/analyse_musicale/youtube.json), jamais gardé sur ce Mac.
cd "$(dirname "$0")/.." || exit 1
clear; clear
PROGRAMME=$(cat <<'PYTHON'
import json, os, re, subprocess, sys, urllib.parse, urllib.request, http.client
from datetime import datetime

SITE = 'https://www.analyse-musicale.fr'
SSH = 'icare@ssh-icare.alwaysdata.net'
DISTANT = 'www/analyse_musicale/analyses-en-direct'
MEMO = os.path.expanduser('~/.cami/dossier-analyses')
DEFAUT = os.path.expanduser('~/Documents/Musique/CAMI/Jeudis-de-lanalyse/Analyses')
MODELE = 'site/src/content/youtube/description-direct.txt'
MINIATURE = 'site/public/miniature-direct.jpg'
MARQUE = 'publication-cami.txt'
LIGNE_PDF = '📄 Télécharger l’analyse en direct en PDF (inachevée) : '
MORCEAU = 16 * 1024 * 1024
VERT, ROUGE, JAUNE, BLEU, FIN = '\033[32m', '\033[31m', '\033[33m', '\033[38;5;33m', '\033[0m'

def fin(msg, code=1):
    print('\n' + msg)
    sys.exit(code)

brut = lambda t: re.sub(r'\^([^\^\s]+)\^', r'\1', t or '')

# Dossier local des analyses
dossier = open(MEMO).read().strip() if os.path.exists(MEMO) else DEFAUT
if not os.path.isdir(dossier):
    print(f"{ROUGE}Dossier des analyses introuvable : {dossier}{FIN}\nChoisir son nouvel emplacement (dossier contenant les Direct-YT-…).")
    r = subprocess.run(['osascript', '-e', 'POSIX path of (choose folder with prompt "Nouvel emplacement du dossier des analyses")'],
                       capture_output=True, text=True)
    dossier = r.stdout.strip().rstrip('/')
    if not dossier:
        fin('Aucun dossier choisi.', 0)
    os.makedirs(os.path.dirname(MEMO), exist_ok=True)
    open(MEMO, 'w').write(dossier)
    print(f'Emplacement retenu : {dossier}\n')

# Dernière analyse
analyses = sorted(d for d in os.listdir(dossier) if re.match(r'^Direct-YT-\d{4}-\d{2}-\d{2}$', d))
if not analyses:
    fin(f'Aucune analyse Direct-YT-AAAA-MM-JJ dans {dossier}', 0)
analyse = analyses[-1]
jour = analyse[len('Direct-YT-'):]
rep = os.path.join(dossier, analyse)
print(f'{BLEU}Analyse : {analyse}{FIN}\n')
if os.path.exists(os.path.join(rep, MARQUE)):
    fin(f"{VERT}Analyse déjà publiée :{FIN}\n" + open(os.path.join(rep, MARQUE)).read(), 0)

# Vérifications
export = os.path.join(rep, 'export')
video = os.path.join(export, 'direct.mp4')
pdfs = sorted(f for f in os.listdir(export) if f.startswith('analyse-direct-') and f.lower().endswith('.pdf')) if os.path.isdir(export) else []
ok_video, ok_pdf = os.path.isfile(video), len(pdfs) == 1
coche = lambda ok: f'{VERT}✔{FIN}' if ok else f'{ROUGE}✘{FIN}'
print('Pour fonctionner ce script a besoin :')
print(f"{coche(ok_video)} d'une vidéo 'export/direct.mp4' contenant la vidéo finale (montée) du direct")
print(f"{coche(ok_pdf)} d'un fichier PDF de l'analyse 'export/analyse-direct-<id oeuvre>.pdf' (avec texte avertissement)"
      + (f" {ROUGE}— {len(pdfs)} fichiers trouvés, un seul attendu{FIN}" if len(pdfs) > 1 else ''))
if not (ok_video and ok_pdf):
    fin(f'{JAUNE}Préparer les fichiers manquants et relancer l’opération.{FIN}', 0)
pdf = os.path.join(export, pdfs[0])

etat = json.load(urllib.request.urlopen(SITE + '/api/etat.php'))
s = etat['seances'].get(jour)
if not s:
    fin(f'{ROUGE}Aucune séance le {jour} dans le calendrier des Jeudis de l’analyse.{FIN}')

print()
if input(f'{JAUNE}Dois-je procéder à l’opération ? (oui => on fait tout, non => on renonce){FIN} ').strip().lower() not in ('oui', 'o'):
    fin('Opération abandonnée.', 0)

compositeur = s['compositeur'] or input('Compositeur : ').strip()
oeuvre = s['oeuvre'] or input('Œuvre : ').strip()
piece = ', '.join(x for x in (brut(compositeur), brut(oeuvre)) if x)

# 1. PDF sur le serveur
lien_pdf = f'{SITE}/analyses-en-direct/{pdfs[0]}'
subprocess.run(['ssh', SSH, f'mkdir -p {DISTANT}'], check=True)
subprocess.run(['scp', '-q', pdf, f'{SSH}:{DISTANT}/{pdfs[0]}'], check=True)
try:
    urllib.request.urlopen(urllib.request.Request(lien_pdf, method='HEAD'))
except Exception as err:
    fin(f'{ROUGE}PDF déposé mais inaccessible ({err}) : {lien_pdf}{FIN}')
print(f'{VERT}✔{FIN} PDF en ligne : {lien_pdf}')

# 2. Vidéo sur YouTube (description avec le lien du PDF)
nom = ' '.join(x for x in (brut(compositeur), brut(oeuvre)) if x)
titre = ('Analyse Musicale en Direct' + (f' — {nom}' if nom else ''))[:100]
valeurs = {
    '{analyste}': 'Philippe Perret' if s['analyste'] == 'Ph. Perret' else brut(s['analyste']),
    '{oeuvre}': piece, '{partition}': s['partition'], '{site}': SITE,
}
lignes = []
for ligne in open(MODELE, encoding='utf-8').read().replace('\r', '').split('\n'):
    if any(v == '' and k in ligne for k, v in valeurs.items()):
        continue
    for k, v in valeurs.items():
        ligne = ligne.replace(k, v)
    lignes.append(ligne)
    if ligne.startswith('Œuvre analysée'):
        lignes.append(LIGNE_PDF + lien_pdf)
if not any(l.startswith(LIGNE_PDF) for l in lignes):
    lignes = [LIGNE_PDF + lien_pdf, ''] + lignes
description = '\n'.join(lignes).strip()

cles = json.loads(subprocess.run(['ssh', SSH, 'cat data/analyse_musicale/youtube.json'], capture_output=True, text=True, check=True).stdout)
jeton = json.load(urllib.request.urlopen('https://oauth2.googleapis.com/token', urllib.parse.urlencode({
    'client_id': cles['client_id'], 'client_secret': cles['client_secret'],
    'refresh_token': cles['refresh_token'], 'grant_type': 'refresh_token'}).encode()))['access_token']
taille = os.path.getsize(video)
meta = json.dumps({'snippet': {'title': titre, 'description': description},
                   'status': {'privacyStatus': 'public', 'selfDeclaredMadeForKids': False}}).encode()
cx = http.client.HTTPSConnection('www.googleapis.com', timeout=300)
cx.request('POST', '/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', meta, {
    'Authorization': f'Bearer {jeton}', 'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Length': str(taille), 'X-Upload-Content-Type': 'video/*'})
r = cx.getresponse(); corps = r.read()
if r.status != 200:
    fin(f'{ROUGE}YouTube a refusé l’envoi ({r.status}) : {corps.decode(errors="replace")}{FIN}')
adresse = urllib.parse.urlparse(r.getheader('Location'))
chemin = adresse.path + '?' + adresse.query
with open(video, 'rb') as f:
    debut = 0
    while debut < taille:
        bloc = f.read(MORCEAU)
        fin_bloc = debut + len(bloc) - 1
        cx = http.client.HTTPSConnection(adresse.netloc, timeout=600)
        cx.request('PUT', chemin, bloc, {'Authorization': f'Bearer {jeton}', 'Content-Range': f'bytes {debut}-{fin_bloc}/{taille}'})
        r = cx.getresponse(); corps = r.read()
        if r.status not in (200, 201, 308):
            fin(f'{ROUGE}Envoi interrompu ({r.status}) : {corps.decode(errors="replace")}{FIN}')
        debut = fin_bloc + 1
        print(f'\rEnvoi de la vidéo : {debut * 100 // taille} %', end='', flush=True)
lien_video = f'https://www.youtube.com/watch?v={json.loads(corps)["id"]}'
print(f'\n{VERT}✔{FIN} Vidéo sur YouTube : {lien_video}')
try:
    urllib.request.urlopen(urllib.request.Request(
        f'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId={json.loads(corps)["id"]}',
        open(MINIATURE, 'rb').read(), {'Authorization': f'Bearer {jeton}', 'Content-Type': 'image/jpeg'}))
except Exception as err:
    print(f'{JAUNE}Miniature refusée : {err}{FIN}')

# 3. Lien de la vidéo dans la séance du calendrier (remplace celui du direct)
r = subprocess.run(['ssh', SSH, 'php www/analyse_musicale/api/_video_zoom.php'], input=json.dumps(
    {'jour': jour, 'youtube': lien_video, 'compositeur': compositeur, 'oeuvre': oeuvre}), capture_output=True, text=True)
if r.returncode != 0:
    fin(f'{ROUGE}Lien à mettre à la main dans la séance du {jour} : {lien_video}\n{r.stderr}{FIN}')
print(f'{VERT}✔{FIN} Lien enregistré dans le calendrier des Jeudis de l’analyse.')

# 4. Analyse marquée comme publiée
open(os.path.join(rep, MARQUE), 'w').write(
    f"Publiée le {datetime.now():%d/%m/%Y à %H:%M}\nVidéo : {lien_video}\nPDF : {lien_pdf}\n")
print(f'\n{VERT}Opération réussie.{FIN}')
PYTHON
)
python3 -c "$PROGRAMME"
read -n 1 -s -r -p "Appuyer sur une touche pour fermer…"
