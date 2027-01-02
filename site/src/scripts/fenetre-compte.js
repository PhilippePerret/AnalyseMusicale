// Fenêtre d'identification / inscription au site (src/components/FenetreCompte.astro).
// initFenetreCompte(options) une fois par page, puis ouvrirCompte('connexion' | 'inscription', intro).
// options :
//   retour        page où revenir une fois identifié (ou inscription confirmée) ; null : rester ici
//   jeudis        cases des Jeudis de l'analyse (avertissement, auditeur libre) affichées
//   niveau        menu du niveau (cours en groupe) affiché et obligatoire
//   extra()       données ajoutées aux requêtes de connexion et d'inscription (ex. { jour })
//   suffixeMail() texte ajouté au message « Un mail vient de vous être envoyé… »
//   apresConnexion()  identifié, sans retour : actions de la page
//   onFermer()    fenêtre fermée
//   onGenre(g)    genre choisi dans le formulaire d'inscription
//   messageInscription(html)  inscription envoyée : fenêtre fermée, message « Un mail vient de vous être envoyé… » dans la page
//                 (par défaut : bandeau en haut de la page)

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const ERREURS_COMPTE = {
  email: 'Adresse e-mail invalide.',
  mdp: 'Merci d’indiquer un mot de passe.',
  identifiants: 'Adresse ou mot de passe incorrect.',
  non_confirme: 'Adresse pas encore confirmée : cliquez sur le lien du mail reçu à l’inscription (ou inscrivez-vous de nouveau pour le recevoir encore).',
  existe: 'Cette adresse est déjà inscrite : identifiez-vous.',
  genre: 'Merci d’indiquer en tant que qui le site doit s’adresser à vous.',
  cgu: 'L’acceptation des conditions générales d’utilisation est nécessaire.',
};

let opts = {};
// Textes genrés de la fenêtre : [masculin|féminin] ; discret → masculin
export function genrerFenetre(genre = 'N') {
  document.querySelectorAll('#voile [data-g]').forEach((e) => {
    e.innerHTML = e.dataset.g.replace(/\[([^\[\]|]*)\|([^\[\]|]*)\]/g, (_, m, f) => (genre === 'F' ? f : m));
  });
}
let introCourante = '';   // gardée au passage connexion ↔ inscription

async function api(donnees) {
  let rep;
  try {
    rep = await fetch('/api/compte.php', { credentials: 'same-origin', method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cami': '1' }, body: JSON.stringify(donnees) });
  } catch { return { ok: false, erreur: 'reseau' }; }
  try { return await rep.json(); } catch { return { ok: false, erreur: 'serveur' }; }
}

function messageFenetre(form, texte, ok = false) {
  const m = form.querySelector('.message');
  m.innerHTML = texte;
  m.classList.toggle('ok', ok);
  m.hidden = false;
}

export function ouvrirCompte(quoi, intro = '') {
  introCourante = intro;
  $('fConnexion').hidden = quoi !== 'connexion';
  $('fInscription').hidden = quoi !== 'inscription';
  const bouton = $('formInscription').querySelector('button.bouton');
  bouton.hidden = false; bouton.disabled = false;
  $('formInscription').querySelector('.bascule').hidden = false;
  $('introInscription').textContent = intro;
  $('introInscription').hidden = !intro;
  document.querySelectorAll('.fenetre .message').forEach((m) => { m.hidden = true; });
  $('voile').classList.add('ouvert');
}

export function fermerCompte() {
  $('voile').classList.remove('ouvert');
  opts.onFermer?.();
}

async function seConnecter(form) {
  const f = Object.fromEntries(new FormData(form));
  const r = await api({ action: 'connexion', email: f.email, mdp: f.mdp, ...(opts.extra?.() || {}) });
  if (!r.ok) return messageFenetre(form, ERREURS_COMPTE[r.erreur] || 'Identification impossible.');
  if (opts.retour && opts.retour !== location.pathname) { location.href = opts.retour; return; }
  await opts.apresConnexion?.();
  fermerCompte();
}

async function sInscrire(form) {
  const f = Object.fromEntries(new FormData(form));
  const bouton = form.querySelector('button.bouton');
  bouton.disabled = true;   // un seul envoi à la fois
  const r = await api({
    action: 'inscription', email: f.email, mdp: f.mdp, pseudo: f.pseudo, genre: f.genre,
    avertir: !!f.avertir, auditeur: !!f.auditeur, cgu: !!f.cgu, niveau: f.niveau || '', site_web: f.site_web,
    // Page où revenir après le clic sur le lien de confirmation (gardée avec l'inscription, quel que soit le navigateur du mail)
    // « Passer l'évaluation » : évaluation du niveau juste après la confirmation, puis retour à la page d'origine
    retour: f.niveau === 'evaluation' ? '/evaluation/?retour=' + encodeURIComponent(opts.retour || location.pathname) : (opts.retour || location.pathname),
    ...(opts.extra?.() || {}),
  });
  if (!r.ok) { bouton.disabled = false; return messageFenetre(form, ERREURS_COMPTE[r.erreur] || 'Inscription impossible.'); }
  // Inscription envoyée : fenêtre fermée, message dans la page
  const html = `Un mail vient de vous être envoyé à <strong>${esc(f.email)}</strong>. Cliquez sur le lien qu’il contient pour confirmer votre inscription${opts.suffixeMail?.() || ''}.`;
  fermerCompte();
  if (opts.messageInscription) opts.messageInscription(html);
  else bandeau(html);
}

// Message en haut de la page (jusqu'au premier clic)
function bandeau(html) {
  document.querySelector('.bandeau-confirmation')?.remove();
  const b = document.createElement('div');
  b.className = 'row bandeau-confirmation';
  b.innerHTML = html;
  const main = document.querySelector('main') || document.body;
  main.insertBefore(b, main.firstChild);
  b.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  setTimeout(() => document.addEventListener('click', () => b.remove(), { once: true }));
}

export function initFenetreCompte(options = {}) {
  opts = options;
  genrerFenetre();
  document.querySelectorAll('#formInscription label.jeudis').forEach((l) => { l.hidden = !opts.jeudis; });
  document.querySelector('#formInscription label.niveau').hidden = !opts.niveau;
  document.querySelector('#formInscription select[name=niveau]').required = !!opts.niveau;
  $('formConnexion').addEventListener('submit', (e) => { e.preventDefault(); seConnecter(e.target); });
  $('formInscription').addEventListener('submit', (e) => { e.preventDefault(); sInscrire(e.target); });
  $('formInscription').addEventListener('change', (e) => { if (e.target.name === 'genre') { genrerFenetre(e.target.value || 'N'); opts.onGenre?.(e.target.value || 'N'); } });
  // Passage connexion ↔ inscription : l'adresse et le mot de passe déjà saisis sont repris
  document.querySelectorAll('.fenetre .bascule').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const [de, vers] = a.dataset.vers === 'inscription' ? [$('formConnexion'), $('formInscription')] : [$('formInscription'), $('formConnexion')];
    for (const champ of ['email', 'mdp']) if (de.elements[champ].value) vers.elements[champ].value = de.elements[champ].value;
    ouvrirCompte(a.dataset.vers, introCourante);
  }));
  $('fermer').addEventListener('click', fermerCompte);
}
