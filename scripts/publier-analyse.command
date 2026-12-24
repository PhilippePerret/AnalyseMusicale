#!/usr/bin/env bash
# Double-clic après une séance des « Jeudis de l'analyse » (vidéo montée remplaçant le direct) :
# 1. choix de la séance (dossiers Direct-YT-AAAA-MM-JJ du dossier local des analyses, dernière par défaut) ;
# 2. dans export/ : vidéo .mp4 de plus d'une heure, PDF de l'analyse (choix si plusieurs), vignette
#    (vignette.png du dossier de l'analyse, sinon .png de export/). Élément manquant : confirmation, puis
#    traitement sans lui (sans PDF local : choix possible d'un PDF déjà déposé sur le serveur) ;
# 3. confirmation (la vidéo déjà liée à la séance sera remplacée puis supprimée de YouTube) ;
# 4. PDF déposé sur le serveur (www/analyse_musicale/analyses-en-direct/) ;
# 5. vidéo déposée sur YouTube, publication immédiate, même titre que la vidéo remplacée, description
#    site/src/content/youtube/description-direct.txt + ligne du PDF sous « Œuvre analysée », vignette.
#    Sans vidéo : description (lien du PDF) et vignette mises à jour sur la vidéo actuelle de la séance ;
# 6. lien de la séance du calendrier remplacé par celui de la vidéo ; ancienne vidéo supprimée de YouTube ;
# 7. publication-cami.txt écrit dans le dossier de l'analyse ; YouTube Studio ouvert sur la vidéo.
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
MARQUE = 'publication-cami.txt'
LIGNE_PDF = '📄 Télécharger l’analyse en direct en PDF (inachevée) : '
DUREE_MIN = 3600
MORCEAU = 16 * 1024 * 1024
VERT, ROUGE, JAUNE, BLEU, FIN = '\033[32m', '\033[31m', '\033[33m', '\033[38;5;33m', '\033[0m'

def fin(msg, code=1):
    print('\n' + msg)
    sys.exit(code)

def oui(question):
    return input(f'{JAUNE}{question} (o/n){FIN} ').strip().lower() in ('o', 'oui')

def choisir(titre, elements, libelle=lambda x: x, defaut=None, aucun=None):
    """Choix d'un élément ; `aucun` : libellé du choix 0 (renvoie None)."""
    if len(elements) == 1 and not aucun:
        return elements[0]
    print(titre)
    if aucun:
        print(f'  0. {aucun}')
    for i, x in enumerate(elements, 1):
        print(f'  {i}. {libelle(x)}')
    invite = f'Numéro (Entrée = {defaut}) : ' if defaut is not None else 'Numéro : '
    choix = input(invite).strip() or ('' if defaut is None else str(defaut))
    if aucun and choix == '0':
        return None
    if not choix.isdigit() or not 1 <= int(choix) <= len(elements):
        fin(f'{ROUGE}Numéro invalide.{FIN}')
    return elements[int(choix) - 1]

def duree(chemin):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', chemin],
                       capture_output=True, text=True)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0

def hms(s):
    s = int(s)
    return f'{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}'

def id_youtube(lien):
    m = re.search(r'(?:v=|youtu\.be/|/live/)([\w-]{11})', lien or '')
    return m.group(1) if m else None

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

# 1. Séance
analyses = sorted(d for d in os.listdir(dossier) if re.match(r'^Direct-YT-\d{4}-\d{2}-\d{2}$', d))
if not analyses:
    fin(f'Aucune analyse Direct-YT-AAAA-MM-JJ dans {dossier}', 0)
publiee = lambda a: os.path.exists(os.path.join(dossier, a, MARQUE))
analyse = choisir(f'{BLEU}Séance à traiter :{FIN}', analyses,
                  lambda a: a + (f' {VERT}(déjà publiée){FIN}' if publiee(a) else ''), defaut=len(analyses))
jour = analyse[len('Direct-YT-'):]
rep = os.path.join(dossier, analyse)
print(f'\n{BLEU}Analyse : {analyse}{FIN}\n')
if publiee(analyse):
    print(f"{VERT}Analyse déjà publiée :{FIN}\n" + open(os.path.join(rep, MARQUE)).read())
    if not oui('La publier à nouveau ?'):
        fin('Opération abandonnée.', 0)

etat = json.load(urllib.request.urlopen(SITE + '/api/etat.php'))
s = etat['seances'].get(jour)
if not s:
    fin(f'{ROUGE}Aucune séance le {jour} dans le calendrier des Jeudis de l’analyse.{FIN}')
ancien = id_youtube(s.get('youtube'))

# 2. Fichiers
export = os.path.join(rep, 'export')
fichiers = sorted(f for f in os.listdir(export) if not f.startswith('.')) if os.path.isdir(export) else []

# Vidéo
videos = [(f, duree(os.path.join(export, f))) for f in fichiers if f.lower().endswith('.mp4')]
longues = [v for v in videos if v[1] > DUREE_MIN]
video = duree_video = None
if longues:
    video, duree_video = choisir(f'{BLEU}Vidéo :{FIN}', longues, lambda v: f'{v[0]} ({hms(v[1])})')
else:
    print(f'{ROUGE}✘ Aucune vidéo .mp4 de plus d’une heure dans export/.{FIN}'
          + ''.join(f'\n  {f} : {hms(d) if d else "illisible (export en cours ?)"}' for f, d in videos))
    if not ancien:
        fin(f'{ROUGE}Et la séance n’a aucune vidéo YouTube à mettre à jour.{FIN}')
    if not oui(f'Continuer sans nouvelle vidéo (mise à jour de la vidéo actuelle {s["youtube"]}) ?'):
        fin('Opération abandonnée.', 0)

# PDF
pdfs = [f for f in fichiers if f.lower().endswith('.pdf')]
nom_pdf = pdf_serveur = None
if pdfs:
    nom_pdf = choisir(f'{BLEU}PDF de l’analyse :{FIN}', pdfs)
else:
    print(f'{ROUGE}✘ Aucun PDF de l’analyse dans export/.{FIN}')
    if not oui('Continuer sans déposer de PDF ?'):
        fin('Opération abandonnée.', 0)
    r = subprocess.run(['ssh', SSH, f'ls {DISTANT}'], capture_output=True, text=True)
    deposes = sorted(f for f in r.stdout.split('\n') if f.lower().endswith('.pdf'))
    if deposes:
        pdf_serveur = choisir(f'{BLEU}PDF déjà déposé à mettre dans la description :{FIN}', deposes,
                              aucun='aucun (pas de lien PDF dans la description)')

# Vignette
vignettes = [os.path.join(r, 'vignette.png') for r, _, fs in os.walk(rep) if 'vignette.png' in fs and '/backups' not in r]
if not vignettes:
    vignettes = [os.path.join(export, f) for f in fichiers if f.lower().endswith('.png')]
vignette = None
if vignettes:
    vignette = choisir(f'{BLEU}Vignette :{FIN}', vignettes, lambda v: os.path.relpath(v, rep))
else:
    print(f'{ROUGE}✘ Aucune vignette (vignette.png ou .png dans export/).{FIN}')
    if not oui('Continuer sans vignette ?'):
        fin('Opération abandonnée.', 0)

lien_pdf = f'{SITE}/analyses-en-direct/{urllib.parse.quote(nom_pdf or pdf_serveur)}' if (nom_pdf or pdf_serveur) else None
if not (video or nom_pdf or pdf_serveur or vignette):
    fin('Rien à faire.', 0)

# 3. Confirmation
print(f'\nVidéo    : ' + (f'{video} ({hms(duree_video)})' if video else f'aucune (vidéo actuelle conservée : {s["youtube"]})'))
print(f'PDF      : ' + (nom_pdf or (f'déjà déposé ({pdf_serveur})' if pdf_serveur else 'aucun')))
print(f'Vignette : ' + (os.path.relpath(vignette, rep) if vignette else 'aucune'))
if video and s.get('youtube'):
    print(f"\n{JAUNE}La séance du {jour} contient déjà la vidéo {s['youtube']}.\n"
          f"Elle sera remplacée par cette vidéo, puis supprimée de YouTube.{FIN}")
print()
if input(f'{JAUNE}Dois-je procéder à l’opération ? (oui => on fait tout, non => on renonce){FIN} ').strip().lower() not in ('oui', 'o'):
    fin('Opération abandonnée.', 0)

compositeur = s['compositeur'] or input('Compositeur : ').strip()
oeuvre = s['oeuvre'] or input('Œuvre : ').strip()
piece = ', '.join(x for x in (brut(compositeur), brut(oeuvre)) if x)

# Jeton YouTube
cles = json.loads(subprocess.run(['ssh', SSH, 'cat data/analyse_musicale/youtube.json'], capture_output=True, text=True, check=True).stdout)
jeton = json.load(urllib.request.urlopen('https://oauth2.googleapis.com/token', urllib.parse.urlencode({
    'client_id': cles['client_id'], 'client_secret': cles['client_secret'],
    'refresh_token': cles['refresh_token'], 'grant_type': 'refresh_token'}).encode()))['access_token']
auth = {'Authorization': f'Bearer {jeton}'}

# Vidéo actuelle de la séance (titre repris)
nom = ' '.join(x for x in (brut(compositeur), brut(oeuvre)) if x)
titre = ('Analyse Musicale en Direct' + (f' — {nom}' if nom else ''))[:100]
snippet_ancien = None
if ancien:
    try:
        items = json.load(urllib.request.urlopen(urllib.request.Request(
            f'https://www.googleapis.com/youtube/v3/videos?part=snippet&id={ancien}', headers=auth)))['items']
        if items:
            snippet_ancien = items[0]['snippet']
            titre = snippet_ancien['title']
        else:
            print(f'{JAUNE}Vidéo {ancien} introuvable sur YouTube.{FIN}')
            ancien = None
    except Exception as err:
        print(f'{JAUNE}Vidéo {ancien} illisible ({err}).{FIN}')
if not video and not snippet_ancien:
    fin(f'{ROUGE}Sans nouvelle vidéo ni vidéo actuelle lisible, rien ne peut être mis à jour sur YouTube.{FIN}')
print(f'Titre : {titre}')

# 4. PDF sur le serveur
if nom_pdf:
    subprocess.run(['ssh', SSH, f'mkdir -p {DISTANT}'], check=True)
    subprocess.run(['scp', '-q', os.path.join(export, nom_pdf), f'{SSH}:{DISTANT}/{nom_pdf}'], check=True)
if lien_pdf:
    try:
        urllib.request.urlopen(urllib.request.Request(lien_pdf, method='HEAD'))
    except Exception as err:
        fin(f'{ROUGE}PDF inaccessible ({err}) : {lien_pdf}{FIN}')
    print(f'{VERT}✔{FIN} PDF en ligne : {lien_pdf}')

# 5. Description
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
    if lien_pdf and ligne.startswith('Œuvre analysée'):
        lignes.append(LIGNE_PDF + lien_pdf)
if lien_pdf and not any(l.startswith(LIGNE_PDF) for l in lignes):
    lignes = [LIGNE_PDF + lien_pdf, ''] + lignes
description = '\n'.join(lignes).strip()

if video:
    # Nouvelle vidéo
    chemin_video = os.path.join(export, video)
    taille = os.path.getsize(chemin_video)
    meta = json.dumps({'snippet': {'title': titre, 'description': description},
                       'status': {'privacyStatus': 'public', 'selfDeclaredMadeForKids': False}}).encode()
    cx = http.client.HTTPSConnection('www.googleapis.com', timeout=300)
    cx.request('POST', '/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', meta, {
        **auth, 'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': str(taille), 'X-Upload-Content-Type': 'video/*'})
    r = cx.getresponse(); corps = r.read()
    if r.status != 200:
        fin(f'{ROUGE}YouTube a refusé l’envoi ({r.status}) : {corps.decode(errors="replace")}{FIN}')
    adresse = urllib.parse.urlparse(r.getheader('Location'))
    chemin = adresse.path + '?' + adresse.query
    with open(chemin_video, 'rb') as f:
        debut = 0
        while debut < taille:
            bloc = f.read(MORCEAU)
            fin_bloc = debut + len(bloc) - 1
            cx = http.client.HTTPSConnection(adresse.netloc, timeout=600)
            cx.request('PUT', chemin, bloc, {**auth, 'Content-Range': f'bytes {debut}-{fin_bloc}/{taille}'})
            r = cx.getresponse(); corps = r.read()
            if r.status not in (200, 201, 308):
                fin(f'{ROUGE}Envoi interrompu ({r.status}) : {corps.decode(errors="replace")}{FIN}')
            debut = fin_bloc + 1
            print(f'\rEnvoi de la vidéo : {debut * 100 // taille} %', end='', flush=True)
    cible = json.loads(corps)['id']
    print(f'\n{VERT}✔{FIN} Vidéo sur YouTube : https://www.youtube.com/watch?v={cible}')
else:
    # Vidéo actuelle : description mise à jour si un PDF est en jeu
    cible = ancien
    if lien_pdf:
        snippet = {k: snippet_ancien[k] for k in ('title', 'categoryId', 'tags', 'defaultLanguage') if k in snippet_ancien}
        snippet['description'] = description
        try:
            urllib.request.urlopen(urllib.request.Request(
                'https://www.googleapis.com/youtube/v3/videos?part=snippet',
                json.dumps({'id': cible, 'snippet': snippet}).encode(),
                {**auth, 'Content-Type': 'application/json; charset=UTF-8'}, method='PUT'))
            print(f'{VERT}✔{FIN} Description de la vidéo actuelle mise à jour.')
        except Exception as err:
            print(f'{JAUNE}Description non mise à jour ({err}).{FIN}')
lien_video = f'https://www.youtube.com/watch?v={cible}'

if vignette:
    try:
        urllib.request.urlopen(urllib.request.Request(
            f'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId={cible}',
            open(vignette, 'rb').read(), {**auth, 'Content-Type': 'image/png'}))
        print(f'{VERT}✔{FIN} Vignette posée.')
    except Exception as err:
        print(f'{JAUNE}Vignette refusée : {err}{FIN}')

# 6. Lien de la séance du calendrier, puis suppression de l'ancienne vidéo
if video:
    r = subprocess.run(['ssh', SSH, 'php www/analyse_musicale/api/_video_zoom.php'], input=json.dumps(
        {'jour': jour, 'youtube': lien_video, 'compositeur': compositeur, 'oeuvre': oeuvre}), capture_output=True, text=True)
    if r.returncode != 0:
        fin(f'{ROUGE}Lien à mettre à la main dans la séance du {jour} : {lien_video}\n{r.stderr}\n'
            f'Ancienne vidéo non supprimée : {s.get("youtube")}{FIN}')
    print(f'{VERT}✔{FIN} Lien enregistré dans le calendrier des Jeudis de l’analyse.')
    if ancien and ancien != cible:
        try:
            urllib.request.urlopen(urllib.request.Request(
                f'https://www.googleapis.com/youtube/v3/videos?id={ancien}', headers=auth, method='DELETE'))
            print(f'{VERT}✔{FIN} Ancienne vidéo supprimée de YouTube ({ancien}).')
        except Exception as err:
            print(f'{JAUNE}Ancienne vidéo non supprimée ({err}) : {s.get("youtube")}{FIN}')

# 7. Analyse marquée comme publiée, YouTube Studio ouvert
open(os.path.join(rep, MARQUE), 'w').write(
    f"Publiée le {datetime.now():%d/%m/%Y à %H:%M}\nVidéo : {lien_video}\nPDF : {lien_pdf or 'aucun'}\n")
subprocess.run(['open', '-na', 'Google Chrome', '--args', '--profile-directory=Profile 5',
                f'https://studio.youtube.com/video/{cible}/edit'])
print(f'\n{VERT}Opération réussie.{FIN}')
PYTHON
)
python3 -c "$PROGRAMME"
read -n 1 -s -r -p "Appuyer sur une touche pour fermer…"
