#!/usr/bin/env python3
# Publication des annonces Facebook dans Safari, piloté par AppleScript (sans Claude).
# Lit le travail (~/.cami/travail-fb.json, écrit par informer-groupes-fb.command) : groupes à vérifier, publications dues.
# Chaque résultat est renvoyé AUSSITÔT au site (rapporter.py) : une publication réussie n'est jamais refaite.
# Fenêtre Safari du profil PROFIL_SAFARI, placée tout à gauche de l'écran ; navigation sans la ramener au premier plan.
# Prérequis Safari (une fois) : Réglages > Développeurs > « Autoriser JavaScript à partir des Apple Events » ;
#   le Terminal autorisé dans Réglages Système > Confidentialité > Accessibilité (clic du menu Fichier de Safari).
# Sécurité anti-doublon : dès que « Publier » a été cliqué, le résultat est « ok » (au pire « non confirmée »), jamais « échec ».
import json, os, subprocess, sys, time

DOSSIER = os.path.dirname(os.path.abspath(__file__))
TRAVAIL = os.path.expanduser('~/.cami/travail-fb.json')

# Profil Safari utilisé, TOUJOURS le même (session Facebook active) ; sert aussi à la diffusion sur les forums
PROFIL_SAFARI = 'CAMI'

APPLESCRIPT = '''
on run argv
  set action to item 1 of argv
  if action is "nouvelle" then
    tell application "Safari" to activate
    tell application "System Events" to tell process "Safari"
      set voulu to "Nouvelle fenêtre " & (item 2 of argv)
      -- Entrée directe du menu Fichier, ou sous-menu « Nouvelle fenêtre » (selon la fenêtre au premier plan)
      repeat with mi in menu items of menu 1 of menu bar item 3 of menu bar 1
        if (name of mi as text) is voulu then
          click mi
          return "ok"
        end if
        try
          repeat with si in menu items of menu 1 of mi
            if (name of si as text) is voulu then
              click si
              return "ok"
            end if
          end repeat
        end try
      end repeat
    end tell
    return "absent"
  end if
  tell application "Safari"
    if action is "ids" then
      set AppleScript's text item delimiters to ","
      return (id of every window whose visible is true) as text
    end if
    set w to window id ((item 2 of argv) as integer)
    if action is "ouvrir" then
      set URL of current tab of w to (item 3 of argv)
      return "ok"
    else if action is "gauche" then
      set {x1, y1, x2, y2} to bounds of w
      set bounds of w to {0, y1, 1000, y1 + 900}
      return "ok"
    else if action is "js" then
      return (do JavaScript (item 3 of argv) in current tab of w) as text
    else if action is "montrer" then
      set index of w to 1
      activate
      return "ok"
    else if action is "fermer" then
      close w
      return "ok"
    end if
  end tell
end run
'''


class ErreurNavigateur(Exception):
    pass


class JsDesactive(ErreurNavigateur):
    pass


ATTENTE_PHIL = 600   # secondes laissées pour cocher l'option de Safari ou se connecter à Facebook
ATTENTE_SECOND_PASSAGE = 180   # secondes avant de retenter les publications en échec


def osa(*args):
    r = subprocess.run(['osascript', '-e', APPLESCRIPT, *args], capture_output=True, text=True)
    if r.returncode != 0:
        erreur = r.stderr.strip()
        if 'JavaScript' in erreur and ('Apple' in erreur or 'désactivé' in erreur or 'turned off' in erreur):
            raise JsDesactive(erreur)
        raise ErreurNavigateur(erreur)
    return r.stdout.strip()


def nouvelle_fenetre(url):
    """Ouvre url dans une nouvelle fenêtre du profil PROFIL_SAFARI, placée tout à gauche ; renvoie l'id de cette fenêtre."""
    def ids():
        try:
            return set(filter(None, osa('ids').split(',')))
        except ErreurNavigateur:
            return set()
    avant = ids()
    if osa('nouvelle', PROFIL_SAFARI) != 'ok':
        raise ErreurNavigateur(f'Profil Safari « {PROFIL_SAFARI} » introuvable (menu Fichier de Safari).')
    fin = time.time() + 30
    while time.time() < fin:
        time.sleep(1)
        nouvelles = ids() - avant
        if nouvelles:
            fenetre = nouvelles.pop()
            osa('gauche', fenetre)
            osa('ouvrir', fenetre, url)
            return fenetre
    raise ErreurNavigateur(f'Fenêtre Safari (profil {PROFIL_SAFARI}) non ouverte.')


def js(fenetre, code):
    return osa('js', fenetre, code)


def attendre(fenetre, code, delai, pas=0.5):
    """Exécute code (qui renvoie '' tant que ce n'est pas prêt) jusqu'à un résultat non vide, ou '' au bout de delai."""
    fin = time.time() + delai
    while time.time() < fin:
        r = js(fenetre, code)
        if r and r != 'missing value':
            return r
        time.sleep(pas)
    return ''


def rapporter(*args):
    env = dict(os.environ, CAMI_SANS_SUIVI='1')
    r = subprocess.run([sys.executable, os.path.join(DOSSIER, 'rapporter.py'), *map(str, args)], capture_output=True, text=True, env=env)
    if r.returncode != 0:
        print(f'   ⚠ RÉSULTAT NON ENREGISTRÉ SUR LE SITE ({" ".join(map(str, args))}) : {(r.stdout + r.stderr).strip()[-200:]}', flush=True)


# --- Scripts exécutés dans la page ---

ETAT_PAGE = r'''(() => {
  if (document.readyState !== 'complete') return '';
  if (location.pathname.startsWith('/login') || document.querySelector('input[name="pass"]')) return 'connexion';
  const t = document.body ? document.body.innerText : '';
  if (/Ce contenu n.est pas disponible|This content isn.t available|Page introuvable/.test(t)) return 'introuvable';
  const invite = [...document.querySelectorAll('[role="button"]')].find(e => /Exprimez-vous|Écrivez quelque chose|Write something/.test(e.textContent));
  return invite ? 'invite' : (t.length > 500 ? 'chargee' : '');
})()'''

CLIC_INVITE = r'''(() => {
  const b = [...document.querySelectorAll('[role="button"]')].find(e => /Exprimez-vous|Écrivez quelque chose|Write something/.test(e.textContent));
  if (!b) return 'absent';
  b.click();
  return 'ok';
})()'''

ZONE = r'''(() => {
  const t = document.querySelector('[role="dialog"] [contenteditable="true"][role="textbox"]');
  if (!t) return '';
  t.focus();
  return 'ok';
})()'''

def coller(texte):
    # Collage simulé (l'éditeur de Facebook traite les retours à la ligne du collage)
    return r'''(() => {
  const t = document.querySelector('[role="dialog"] [contenteditable="true"][role="textbox"]');
  if (!t) return 'absent';
  t.focus();
  const d = new DataTransfer();
  d.setData('text/plain', %s);
  t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  return 'ok';
})()''' % json.dumps(texte)

def saisir_insert(texte):
    # Secours : saisie ligne à ligne
    return r'''(() => {
  const t = document.querySelector('[role="dialog"] [contenteditable="true"][role="textbox"]');
  if (!t) return 'absent';
  t.focus();
  const lignes = %s;
  lignes.forEach((l, i) => { if (i) document.execCommand('insertParagraph'); if (l) document.execCommand('insertText', false, l); });
  return 'ok';
})()''' % json.dumps(texte.split('\n'))

TEXTE_SAISI = r'''(() => {
  const t = document.querySelector('[role="dialog"] [contenteditable="true"][role="textbox"]');
  return t ? t.innerText : '';
})()'''

VIDER = r'''(() => {
  const t = document.querySelector('[role="dialog"] [contenteditable="true"][role="textbox"]');
  if (!t) return 'absent';
  t.focus();
  document.execCommand('selectAll');
  document.execCommand('delete');
  return 'ok';
})()'''

RETIRER_APERCU = r'''(() => {
  const d = [...document.querySelectorAll('[role="dialog"]')].find(x => x.querySelector('[contenteditable="true"][role="textbox"]'));
  if (!d) return '';
  // « Supprimer l’aperçu du lien… » (et surtout pas « Modifier l’aperçu »)
  const b = [...d.querySelectorAll('[role="button"][aria-label]')].find(e => /^Supprimer l.aperçu du lien|^Remove link preview/i.test(e.getAttribute('aria-label')));
  if (!b) return '';
  b.click();
  return 'retiré';
})()'''

APERCU_PRESENT = r'''(() => {
  const d = [...document.querySelectorAll('[role="dialog"]')].find(x => x.querySelector('[contenteditable="true"][role="textbox"]'));
  return d && [...d.querySelectorAll('[role="button"][aria-label]')].some(e => /^Supprimer l.aperçu du lien|^Remove link preview/i.test(e.getAttribute('aria-label'))) ? 'oui' : 'non';
})()'''

CLIC_PUBLIER = r'''(() => {
  const d = [...document.querySelectorAll('[role="dialog"]')].find(x => x.querySelector('[contenteditable="true"][role="textbox"]'));
  if (!d) return 'absent';
  const p = [...d.querySelectorAll('[role="button"]')].find(e => e.getAttribute('aria-label') === 'Publier' || e.textContent.trim() === 'Publier' || e.textContent.trim() === 'Post');
  if (!p) return 'absent';
  if (p.getAttribute('aria-disabled') === 'true') return 'inactif';
  p.click();
  return 'ok';
})()'''

FENETRE_FERMEE = r'''(() => {
  const ouverte = [...document.querySelectorAll('[role="dialog"]')].some(x => x.querySelector('[contenteditable="true"][role="textbox"]'));
  return ouverte ? '' : 'ok';
})()'''


def montrer(fenetre):
    try:
        osa('montrer', fenetre)
    except ErreurNavigateur:
        pass


def notifier(texte):
    subprocess.run(['osascript', '-e', 'display notification %s with title "Annonces Facebook" sound name "Glass"' % json.dumps(texte)],
                   capture_output=True)


def js_actif(fenetre):
    """Attend que Safari accepte le JavaScript d'AppleScript (option cochée par Phil pendant l'attente)."""
    signale = False
    fin = time.time() + ATTENTE_PHIL
    while True:
        try:
            js(fenetre, '"ok"')
            if signale:
                print('   Option activée : envoi repris.', flush=True)
            return
        except JsDesactive:
            if time.time() > fin:
                raise ErreurNavigateur('Option « Autoriser JavaScript à partir des Apple Events » toujours désactivée dans Safari.')
            if not signale:
                signale = True
                montrer(fenetre)
                print('⏸ Safari : Réglages > Développeurs > cocher « Autoriser JavaScript à partir des Apple Events » (envoi en attente).', flush=True)
                notifier('Safari : cocher « Autoriser JavaScript à partir des Apple Events »')
            time.sleep(3)


def connecte(fenetre):
    """Facebook demande la connexion : fenêtre montrée, attente que Phil se connecte."""
    print('⏸ Facebook demande la connexion dans Safari (envoi en attente).', flush=True)
    montrer(fenetre)
    notifier('Se connecter à Facebook dans Safari')
    fin = time.time() + ATTENTE_PHIL
    while time.time() < fin:
        time.sleep(3)
        try:
            etat = js(fenetre, ETAT_PAGE)
        except JsDesactive:
            js_actif(fenetre)
            continue
        if etat and etat != 'missing value' and etat != 'connexion':
            print('   Connecté : envoi repris.', flush=True)
            time.sleep(3)
            return
    raise ErreurNavigateur('Connexion à Facebook non faite dans Safari.')


def normal(t):
    return ' '.join(t.split())


def ouvrir(fenetre, url):
    # Navigation par la page elle-même : la fenêtre reste à sa place, sans passer au premier plan
    for _ in range(2):
        js(fenetre, 'location.href = %s; "ok"' % json.dumps(url))
        time.sleep(1.5)
        etat = attendre(fenetre, ETAT_PAGE, 20)
        if etat != 'connexion':
            return etat
        connecte(fenetre)
    return etat


def verifier(fenetre, g):
    etat = ouvrir(fenetre, g['url'])
    resultat = 'introuvable' if etat == 'introuvable' else 'existant'
    rapporter(g['id'], 'verification', resultat)
    return resultat


def publier(fenetre, p):
    """Renvoie (statut, détail). Statut « ok » dès que « Publier » a été cliqué."""
    # Page mal chargée (ex. HTTP_TRANSPORT_ERROR de Facebook) : rechargée jusqu'à 2 fois
    for essai in range(3):
        etat = ouvrir(fenetre, p['url'])
        if etat != 'invite':
            time.sleep(2)
        if js(fenetre, CLIC_INVITE) == 'ok':
            break
        time.sleep(5)
    else:
        return 'echec', 'invite de rédaction absente'
    if not attendre(fenetre, ZONE, 10):
        return 'echec', 'fenêtre de publication absente'
    voulu = normal(p['texte'])
    for saisie in (coller, saisir_insert):
        js(fenetre, VIDER)
        js(fenetre, saisie(p['texte']))
        time.sleep(1)
        if normal(js(fenetre, TEXTE_SAISI)) == voulu:
            break
    else:
        js(fenetre, VIDER)
        return 'echec', 'texte non saisi correctement'
    # Aperçu de lien : apparaît quelques secondes après la saisie d'une adresse ; publication en texte seul
    if 'http' in p['texte']:
        if attendre(fenetre, RETIRER_APERCU, 8):
            time.sleep(1)
            if js(fenetre, APERCU_PRESENT) == 'oui':
                js(fenetre, RETIRER_APERCU)
                time.sleep(1)
        if js(fenetre, APERCU_PRESENT) == 'oui':
            js(fenetre, VIDER)
            return 'echec', 'aperçu du lien impossible à supprimer'
    clic = js(fenetre, CLIC_PUBLIER)
    if clic != 'ok':
        js(fenetre, VIDER)
        return 'echec', f'bouton Publier {clic}'
    # « Publier » cliqué : plus jamais « échec » (risque de doublon)
    if attendre(fenetre, FENETRE_FERMEE, 20):
        return 'ok', ''
    return 'ok', 'publication non confirmée — à vérifier dans le groupe'


def main():
    travail = json.load(open(TRAVAIL))
    verifier_liste, publier_liste = travail.get('verifier', []), travail.get('publier', [])
    introuvables = set()
    garder_fenetre = False
    fenetre = None
    try:
        fenetre = nouvelle_fenetre('https://www.facebook.com/')
        time.sleep(2)
        js_actif(fenetre)
        if attendre(fenetre, ETAT_PAGE, 20) == 'connexion':
            connecte(fenetre)
        for i, g in enumerate(verifier_liste, 1):
            debut = time.time()
            r = verifier(fenetre, g)
            if r == 'introuvable':
                introuvables.add(g['id'])
            print(f"{'✓' if r == 'existant' else '✗'} [{i}/{len(verifier_liste)}] {g['nom']} : groupe {r} ({time.time() - debut:.0f} s)", flush=True)
        echecs = []
        for i, p in enumerate(publier_liste, 1):
            if p['id'] in introuvables:
                continue
            debut = time.time()
            statut, detail = publier(fenetre, p)
            rapporter(p['id'], 'publication', p['annonce'], statut, *([detail] if detail else []))
            if statut != 'ok':
                echecs.append(p)
            print(f"{'✓' if statut == 'ok' else '✗'} [{i}/{len(publier_liste)}] {p['nom']} (annonce {p['annonce']}) : "
                  f"{'publiée' if statut == 'ok' else 'ÉCHEC'}{' — ' + detail if detail else ''} ({time.time() - debut:.0f} s)", flush=True)
        # Second passage, quelques minutes plus tard : ce qui échoue encore est abandonné (signalé, jamais retenté)
        if echecs:
            print(f'⏳ Second passage dans {ATTENTE_SECOND_PASSAGE // 60} min ({len(echecs)} échec(s))…', flush=True)
            time.sleep(ATTENTE_SECOND_PASSAGE)
            for i, p in enumerate(echecs, 1):
                debut = time.time()
                statut, detail = publier(fenetre, p)
                statut = 'ok' if statut == 'ok' else 'abandon'
                rapporter(p['id'], 'publication', p['annonce'], statut, *([detail] if detail else []))
                print(f"{'✓' if statut == 'ok' else '✗'} [second passage {i}/{len(echecs)}] {p['nom']} (annonce {p['annonce']}) : "
                      f"{'publiée' if statut == 'ok' else 'ABANDONNÉE'}{' — ' + detail if detail else ''} ({time.time() - debut:.0f} s)", flush=True)
    except ErreurNavigateur as e:
        print(f'ARRÊT : {e}', flush=True)
        garder_fenetre = True   # laissée ouverte (connexion ou réglage en cours)
        if fenetre:
            montrer(fenetre)
        return 1
    finally:
        if fenetre and not garder_fenetre:
            try:
                osa('fermer', fenetre)
            except ErreurNavigateur:
                pass
    return 0


if __name__ == '__main__':
    sys.exit(main())
