// Calendrier des jeudis de l'analyse (page /jeudis-analyse/).
// Données : /api/etat.php — séances, visiteur identifié, présences.
// Liens directs : ?compte=connexion, ?compte=inscription (ouvrent la fenêtre),
// avec &retour=/chemin/ : page où revenir une fois identifié (ou inscription confirmée).
// Actions : /api/compte.php, /api/presence.php, /api/seance.php (administrateur).

const MOIS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
const OEIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const DEFAUT = { compositeur: '', oeuvre: '', analyste: 'Ph. Perret', debut: '19:00', fin: '22:00', youtube: '', partition: '', vignette: '', diffusion: 'youtube' };
const HEURES = Array.from({ length: 15 }, (_, i) => `${String(9 + i).padStart(2, '0')}:00`);
const MOIS_AVANT = 1, MOIS_APRES = 4;
const STUDIO = 'https://studio.youtube.com/channel/UCX3XhJw9x1RsVx1s3GNYceA/livestreaming';   // directs de la chaîne

// Lien YouTube Studio d'une séance (administrateur) : page du direct, ou liste des directs
function lienStudio(youtube) {
  const id = (youtube || '').match(/[?&]v=([\w-]{6,})/)?.[1];
  return id ? `https://studio.youtube.com/video/${id}/livestreaming` : STUDIO;
}   // période affichée autour du mois courant

let etat = { maintenant: '', seances: {}, user: null, presences: [] };
let choisi = null, enAttente = null, message = '';
let genre = 'N';   // genre courant pour les textes : celui du visiteur, ou choisi à l'inscription

const $ = (id) => document.getElementById(id);

// --- Utilitaires ---

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Texte affiché : échappé, puis ^xxx^ (syntaxe AsciiDoc) → exposant
const txt = (s) => esc(s).replace(/\^([^\^\s]+)\^/g, '<sup>$1</sup>');
// Texte genré : [masculin|féminin] ; discret → masculin
const g = (s) => s.replace(/\[([^\[\]|]*)\|([^\[\]|]*)\]/g, (_, m, f) => genre === 'F' ? f : m);
const cle = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const jour = (n) => n === 1 ? '1<sup>er</sup>' : String(n);
const heure = (h) => { const [hh, mm] = h.split(':'); return `${Number(hh)} h${mm !== '00' ? ' ' + mm : ''}`; };
const dateLongue = (k) => { const d = new Date(k + 'T12:00'); return `Jeudi ${jour(d.getDate())} ${MOIS[d.getMonth()]} ${d.getFullYear()}`; };
const jeudisDuMois = (a, m) => { const r = []; const d = new Date(a, m, 1); while (d.getDay() !== 4) d.setDate(d.getDate() + 1); while (d.getMonth() === m) { r.push(new Date(d)); d.setDate(d.getDate() + 7); } return r; };
const aujourdhui = () => etat.maintenant.slice(0, 10);
const admin = () => !!etat.user?.admin;
// Heure du serveur à cet instant (heure reçue au chargement + temps écoulé depuis)
let chargeLe = Date.now();
const maintenant = () => new Date(new Date(etat.maintenant.replace(' ', 'T')).getTime() + Date.now() - chargeLe);
// Pastille « DIRECT » : le jour même, de 30 minutes avant le début jusqu'à la fin, si le lien du direct existe
// Lien pour suivre la séance : direct YouTube, ou salle Zoom (donnée aux seuls présents annoncés)
const lienDirect = (s) => (s.diffusion === 'zoom' ? s.zoom : s.youtube);
const pastilleDirect = (k, s) => {
  if (!lienDirect(s) || k !== aujourdhui()) return false;
  const t = maintenant().getTime();
  return t >= new Date(`${k}T${s.debut}`).getTime() - 30 * 60000 && t < new Date(`${k}T${s.fin}`).getTime();
};
const prochain = () => Object.keys(etat.seances).sort().find((k) => etat.seances[k].etat !== 'apres' && k !== aujourdhui());

async function api(script, donnees) {
  const options = donnees === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cami': '1' }, body: JSON.stringify(donnees) };
  let rep;
  try { rep = await fetch(`/api/${script}`, { credentials: 'same-origin', ...options }); } catch { return { ok: false, erreur: 'reseau' }; }
  try { return await rep.json(); } catch { return { ok: false, erreur: 'serveur' }; }
}

async function charger() {
  const r = await api('etat.php');
  if (!r.ok) { $('cal').innerHTML = '<p class="vide">Le calendrier n’a pas pu être chargé.</p>'; return; }
  etat = r;
  chargeLe = Date.now();
  if (r.user) genre = r.user.genre;
  appliquerGenre();
  rendreCompte();
  choisi ? afficherDetail(choisi) : rendreCalendrier();
}

function appliquerGenre() {
  document.querySelectorAll('[data-g]').forEach((e) => { e.innerHTML = g(e.dataset.g); });
}

// --- Barre du compte ---

function rendreCompte() {
  const u = etat.user;
  $('barreCompte').innerHTML = u
    ? `${g('Identifié[|e]')}${u.pseudo ? ` : ${esc(u.pseudo)}` : ''}${u.admin ? ' (administration)' : ''} — <a href="#" id="deconnexion">Se déconnecter</a>`
    : '<a href="#" id="identification">S’identifier</a>';
}

// --- Calendrier ---

function periode() {
  const [a, m] = etat.maintenant.split('-').map(Number);
  return Array.from({ length: MOIS_AVANT + MOIS_APRES + 1 }, (_, i) => {
    const d = new Date(a, m - 1 - MOIS_AVANT + i, 1);
    return [d.getFullYear(), d.getMonth()];
  });
}

function caseJeudi(d) {
  const k = cle(d), s = etat.seances[k];
  const libelle = `<span class="num">Jeudi ${jour(d.getDate())}</span>`;
  if (!s) return admin() ? `<div class="jeudi editable" role="button" tabindex="0" data-k="${k}">${libelle}</div>` : `<div class="jeudi">${libelle}</div>`;
  const direct = pastilleDirect(k, s);
  // Du jour (toute la journée) ; sinon passée ou à venir
  const moment = k === aujourdhui() ? 'courant' : s.etat === 'apres' ? 'passe' : 'avenir';
  const cls = ['jeudi', 'seance', moment, k === prochain() ? 'prochain' : '', direct ? 'endirect' : ''].join(' ');
  if (direct) return `<div class="${cls}" role="button" tabindex="0" data-k="${k}">${libelle}<span class="piece">${txt(s.vignette || s.compositeur || 'à venir')}</span><a class="pastille-direct" href="${esc(lienDirect(s))}" target="_blank" rel="noopener" title="Rejoindre l’analyse en direct"><i>●</i> DIRECT</a></div>`;
  let oeil = '';
  if (s.youtube && s.etat === 'apres') oeil = `<a class="oeil" href="${esc(s.youtube)}" target="_blank" rel="noopener" title="Revoir l’analyse">${OEIL}</a>`;
  if (s.youtube && s.etat === 'direct' && s.diffusion !== 'zoom') oeil = `<a class="oeil" href="${esc(s.youtube)}" target="_blank" rel="noopener" title="Suivre l’analyse en direct">${OEIL}</a>`;
  return `<div class="${cls}" role="button" tabindex="0" data-k="${k}">${libelle}<span class="piece">${txt(s.vignette || s.compositeur || 'à venir')}</span>${oeil}</div>`;
}

function rendreCalendrier() {
  let h = '', annee = null;
  for (const [a, m] of periode()) {
    if (a !== annee) {
      if (annee !== null) h += '</table>';
      h += `<h2 class="annee">${a}</h2><table class="grille">`;
      annee = a;
    }
    const js = jeudisDuMois(a, m);
    h += `<tr><th class="mois">${MOIS[m].toUpperCase()}</th>` + [0, 1, 2, 3, 4].map((i) => `<td>${js[i] ? caseJeudi(js[i]) : ''}</td>`).join('') + '</tr>';
  }
  $('cal').innerHTML = h + '</table>';
  if (choisi) document.querySelector(`.jeudi[data-k="${choisi}"]`)?.classList.add('choisi');
}

// --- Fiche d'un jeudi ---

function afficherDetail(k) {
  choisi = k;
  rendreCalendrier();
  const s = etat.seances[k];
  const lienEditer = admin() ? '<a href="#" class="editer" data-action="editer">Éditer</a>' : '';
  const msg = message ? `<p class="message">${message}</p>` : '';
  message = '';
  if (!s) {
    $('detail').innerHTML = `${lienEditer}<div class="date">${dateLongue(k)}</div><div class="vide">Pas de séance prévue ce jeudi.</div>${msg}`;
    return;
  }
  const actions = [];
  if (s.diffusion === 'zoom' && s.etat !== 'apres') {
    // Séance Zoom : lien de la salle montré aux seuls présents annoncés (issue #28)
    if (!s.zoom) {
      actions.push('<button class="bouton" data-action="present">J’assisterai à cette session</button>');
      actions.push('<span class="vide">Cliquez pour obtenir le lien Zoom.</span>');
    } else {
      if (etat.presences.includes(k)) actions.push(`<span class="inscrit-ok">${g('✓ Vous serez présent[|e]')}</span>`);
      actions.push(s.etat === 'direct'
        ? `<a class="direct actif" href="${esc(s.zoom)}" target="_blank" rel="noopener">Rejoindre l’analyse sur Zoom</a>`
        : '<span class="direct inactif" title="Disponible le jour et à l’heure de la séance">Rejoindre l’analyse sur Zoom</span>');
    }
  } else if (s.etat === 'avant') {
    actions.push(etat.presences.includes(k)
      ? `<span class="inscrit-ok">${g('✓ Vous serez présent[|e]')}</span>`
      : `<button class="bouton" data-action="present">J’assisterai à cette session</button>`);
    actions.push('<span class="direct inactif" title="Disponible le jour et à l’heure de la séance">Rejoindre l’analyse en direct</span>');
  } else if (s.etat === 'direct') {
    actions.push(s.youtube
      ? `<a class="direct actif" href="${esc(s.youtube)}" target="_blank" rel="noopener">Rejoindre l’analyse en direct</a>`
      : '<span class="direct inactif">Lien du direct non encore défini</span>');
  } else if (s.youtube) {
    actions.push(`<a href="${esc(s.youtube)}" target="_blank" rel="noopener">▶ Revoir l’analyse</a>`);
  }
  const piece = s.compositeur || s.oeuvre
    ? `<strong>${txt(s.compositeur)}</strong>${s.compositeur && s.oeuvre ? ' — ' : ''}${txt(s.oeuvre)}`
    : `<span class="vide">${s.diffusion === 'zoom' ? 'Œuvre choisie pendant la séance' : 'Pièce à venir'}</span>`;
  $('detail').innerHTML =
    `${lienEditer}<div class="date">${dateLongue(k)}, ${heure(s.debut)} – ${heure(s.fin)}</div>
     <div>${piece}</div>
     <div>Analyste principal : ${txt(s.analyste)}</div>
     ${s.partition ? `<div><a href="${esc(s.partition)}" target="_blank" rel="noopener">Télécharger la partition</a></div>` : ''}
     ${admin() && s.diffusion !== 'zoom' ? `<div class="studio"><a href="${esc(lienStudio(s.youtube))}" target="_blank" rel="noopener">${s.youtube ? 'Ce direct dans YouTube Studio' : 'Les directs dans YouTube Studio'}</a></div>` : ''}
     <div class="actions">${actions.join('')}</div>${msg}`;
}

function montrerDetail() {
  const r = $('detail').getBoundingClientRect();
  const manque = r.bottom - window.innerHeight + 40;
  if (manque > 0) window.scrollBy({ top: Math.min(manque, r.top - 16), behavior: 'smooth' });
}

// --- Édition (administrateur) ---

function menuHeures(nom, libelle, valeur, derniere) {
  const options = HEURES.filter((h) => h <= derniere).map((h) => `<option value="${h}"${h === valeur ? ' selected' : ''}>${h}</option>`).join('');
  return `<label class="en-ligne">${libelle}<select name="${nom}" required>${options}</select></label>`;
}

function editer(k, erreur = '') {
  const existe = !!etat.seances[k];
  const s = etat.seances[k] || DEFAUT;
  const d = new Date(k + 'T12:00');
  $('detail').innerHTML =
    `<div class="date">${existe ? 'Modifier' : 'Créer'} la séance du jeudi ${jour(d.getDate())} ${MOIS[d.getMonth()]} ${d.getFullYear()}</div>
     <form class="edition" id="formEdition">
       <div class="rang">
         <label class="petit">Compositeur <input name="compositeur" value="${esc(s.compositeur)}" maxlength="80" placeholder="Chopin"></label>
         <label class="grand">Œuvre <input name="oeuvre" value="${esc(s.oeuvre)}" maxlength="200" placeholder="Sonate K. 545, 1^er^ mouvement"></label>
         <label class="petit vignette">Vignette calendrier <input name="vignette" value="${esc(s.vignette)}" maxlength="40" required placeholder="Chopin"></label>
       </div>
       <div class="rang une-ligne diffusion"><span>Diffusion</span>
         <label class="en-ligne"><input type="radio" name="diffusion" value="youtube"${s.diffusion === 'zoom' ? '' : ' checked'}> Direct YouTube</label>
         <label class="en-ligne"><input type="radio" name="diffusion" value="zoom"${s.diffusion === 'zoom' ? ' checked' : ''}> Zoom</label>
       </div>
       <div class="rang une-ligne">
         <label class="en-ligne">Analyste principal <input class="analyste" name="analyste" value="${esc(s.analyste)}" maxlength="80" required></label>
         ${menuHeures('debut', 'Début', s.debut, '21:00')}
         ${menuHeures('fin', 'Fin', s.fin, '23:00')}
       </div>
       <label class="en-ligne lien"><span class="libelle-youtube">${s.diffusion === 'zoom' ? 'Lien de la vidéo YouTube' : 'Lien du direct YouTube'}</span> <input type="url" name="youtube" value="${esc(s.youtube)}" maxlength="300" placeholder="https://www.youtube.com/live/…"></label>
       <label class="en-ligne lien">URL de la partition <input type="url" name="partition" value="${esc(s.partition)}" maxlength="300" placeholder="https://…"></label>
       ${s.youtube ? '' : `<label class="case-direct${s.diffusion === 'zoom' ? ' inactive' : ''}"><input type="checkbox" name="creer_direct"${s.diffusion === 'zoom' ? ' disabled' : ''}> Créer le direct YouTube (programmé à l’heure de début)</label>`}
       ${erreur ? `<p class="erreur">${erreur}</p>` : ''}
       <div class="boutons">
         <button type="button" class="bouton annuler" data-action="annuler">Annuler</button>
         <button class="bouton">Enregistrer</button>
       </div>
     </form>
     ${existe ? '<div class="zone-suppression" id="zoneSuppr"><button type="button" class="supprimer" data-action="demander-suppression">Supprimer cette séance…</button></div>' : ''}`;
}

const ERREURS_SEANCE = {
  vignette: 'Le titre vignette est obligatoire.',
  heures: 'L’heure de fin doit être après l’heure de début.',
  youtube: 'Le lien YouTube doit commencer par https://',
  partition: 'L’URL de la partition doit commencer par https:// (ou http://)',
  admin: 'Action réservée à l’administration.',
};

const ERREURS_DIRECT = {
  youtube_non_autorise: 'le site n’est pas encore autorisé à créer des directs (scripts/youtube-autoriser.command)',
  youtube_api: 'YouTube a refusé la création',
  debut: 'l’heure de début de la séance n’est pas réglée',
};

async function enregistrer(k, form) {
  const champs = Object.fromEntries(new FormData(form));
  // Message d'attente (la création du direct prend quelques secondes)
  form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  const attente = document.createElement('p');
  attente.className = 'attente';
  attente.textContent = champs.creer_direct
    ? 'Enregistrement de la séance et création du direct sur YouTube… (quelques secondes)'
    : 'Enregistrement…';
  form.querySelector('.boutons').before(attente);
  const r = await api('seance.php', { action: 'enregistrer', jour: k, ...champs, creer_direct: !!champs.creer_direct });
  if (!r.ok) return editer(k, ERREURS_SEANCE[r.erreur] || 'Enregistrement impossible.');
  message = 'Séance enregistrée.';
  if (r.direct) {
    message += ` Direct YouTube créé : <a href="${esc(r.direct)}" target="_blank" rel="noopener">${esc(r.direct)}</a>`;
    if (r.flux?.cle) message += `<br><small>Logiciel de diffusion — serveur : ${esc(r.flux.serveur)} · clé du flux : <code>${esc(r.flux.cle)}</code></small>`;
  }
  if (r.avertissement) message += ` <span class="erreur">Direct YouTube non créé : ${ERREURS_DIRECT[r.avertissement] || r.avertissement}.</span>`;
  await charger();
}

function demanderSuppression(k) {
  $('zoneSuppr').innerHTML =
    `<span class="confirmer">Supprimer définitivement la séance du ${dateLongue(k).toLowerCase()} ?</span>
     <button type="button" data-action="supprimer">Oui, supprimer</button>
     <button type="button" class="non" data-action="editer">Non</button>`;
}

async function supprimer(k) {
  await api('seance.php', { action: 'supprimer', jour: k });
  message = 'Séance supprimée.';
  await charger();
}

// --- Présence / identification ---

async function jeSeraiPresent(k) {
  if (!etat.user) { enAttente = k; ouvrir('connexion'); return; }
  await api('presence.php', { jour: k, present: true });
  await charger();
}

function ouvrir(quoi) {
  $('fConnexion').hidden = quoi !== 'connexion';
  $('fInscription').hidden = quoi !== 'inscription';
  document.querySelectorAll('.fenetre .message').forEach((m) => { m.hidden = true; });
  $('voile').classList.add('ouvert');
}
function fermer() { $('voile').classList.remove('ouvert'); enAttente = null; }

function messageFenetre(form, texte, ok = false) {
  const m = form.querySelector('.message');
  m.innerHTML = texte;
  m.classList.toggle('ok', ok);
  m.hidden = false;
}

const ERREURS_COMPTE = {
  email: 'Adresse e-mail invalide.',
  mdp: 'Le mot de passe doit faire au moins 8 caractères.',
  identifiants: 'Adresse ou mot de passe incorrect.',
  non_confirme: 'Adresse pas encore confirmée : cliquez sur le lien du mail reçu à l’inscription (ou inscrivez-vous de nouveau pour le recevoir encore).',
  existe: 'Cette adresse est déjà inscrite : identifiez-vous.',
  genre: 'Merci d’indiquer en tant que qui le site doit s’adresser à vous.',
  cgu: 'L’acceptation des conditions générales d’utilisation est nécessaire.',
};

async function seConnecter(form) {
  const f = Object.fromEntries(new FormData(form));
  const r = await api('compte.php', { action: 'connexion', email: f.email, mdp: f.mdp, jour: enAttente });
  if (!r.ok) return messageFenetre(form, ERREURS_COMPTE[r.erreur] || 'Identification impossible.');
  if (retour) { location.href = retour; return; }
  if (enAttente) choisi = enAttente;
  fermer();
  await charger();
}

async function sInscrire(form) {
  const f = Object.fromEntries(new FormData(form));
  const r = await api('compte.php', {
    action: 'inscription', email: f.email, mdp: f.mdp, pseudo: f.pseudo, genre: f.genre,
    avertir: !!f.avertir, auditeur: !!f.auditeur, cgu: !!f.cgu, niveau: f.niveau || '', site_web: f.site_web, jour: enAttente,
  });
  if (!r.ok) return messageFenetre(form, ERREURS_COMPTE[r.erreur] || 'Inscription impossible.');
  const presence = enAttente ? ` et votre présence au ${dateLongue(enAttente).toLowerCase()}` : '';
  messageFenetre(form, `Un mail vient de vous être envoyé à <strong>${esc(f.email)}</strong>. Cliquez sur le lien qu’il contient pour confirmer votre inscription${presence}.`, true);
  form.querySelector('button.bouton').disabled = true;
  // Page où revenir après le clic sur le lien de confirmation (ouvert depuis le mail)
  try { if (retour) localStorage.setItem('cami-retour', retour); } catch {}
}

// --- Événements ---

$('cal').addEventListener('click', (e) => {
  if (e.target.closest('.oeil, .pastille-direct')) return;
  const j = e.target.closest('.jeudi[data-k]');
  if (j) { afficherDetail(j.dataset.k); montrerDetail(); }
});
$('cal').addEventListener('keydown', (e) => {
  const j = e.target.closest('.jeudi[data-k]');
  if (j && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); afficherDetail(j.dataset.k); montrerDetail(); }
});

$('detail').addEventListener('click', (e) => {
  const a = e.target.closest('[data-action]');
  if (!a) return;
  e.preventDefault();
  const actions = {
    editer: () => { editer(choisi); montrerDetail(); },
    annuler: () => afficherDetail(choisi),
    present: () => jeSeraiPresent(choisi),
    'demander-suppression': () => demanderSuppression(choisi),
    supprimer: () => supprimer(choisi),
  };
  actions[a.dataset.action]?.();
});
$('detail').addEventListener('submit', (e) => { e.preventDefault(); enregistrer(choisi, e.target); });

$('barreCompte').addEventListener('click', async (e) => {
  if (e.target.id === 'identification') { e.preventDefault(); ouvrir('connexion'); }
  if (e.target.id === 'deconnexion') { e.preventDefault(); await api('compte.php', { action: 'deconnexion' }); genre = 'N'; await charger(); }
});

$('formConnexion').addEventListener('submit', (e) => { e.preventDefault(); seConnecter(e.target); });
$('formInscription').addEventListener('submit', (e) => { e.preventDefault(); sInscrire(e.target); });
// Édition : choix de la diffusion (Zoom : case « Créer le direct » inactive, libellé du lien adapté)
$('detail').addEventListener('change', (e) => {
  if (e.target.name !== 'diffusion') return;
  const zoom = e.target.value === 'zoom', form = e.target.form;
  form.querySelector('.libelle-youtube').textContent = zoom ? 'Lien de la vidéo YouTube' : 'Lien du direct YouTube';
  const caseDirect = form.elements.creer_direct;
  if (caseDirect) { caseDirect.disabled = zoom; if (zoom) caseDirect.checked = false; caseDirect.closest('label').classList.toggle('inactive', zoom); }
});
$('formInscription').addEventListener('change', (e) => { if (e.target.name === 'genre') { genre = e.target.value || 'N'; appliquerGenre(); } });
// Passage connexion ↔ inscription : l'adresse et le mot de passe déjà saisis sont repris
document.querySelectorAll('.fenetre .bascule').forEach((a) => a.addEventListener('click', (e) => {
  e.preventDefault();
  const [de, vers] = a.dataset.vers === 'inscription' ? [$('formConnexion'), $('formInscription')] : [$('formInscription'), $('formConnexion')];
  for (const champ of ['email', 'mdp']) if (de.elements[champ].value) vers.elements[champ].value = de.elements[champ].value;
  ouvrir(a.dataset.vers);
}));
$('fermer').addEventListener('click', fermer);

// Lien direct vers la fenêtre : /jeudis-analyse/?compte=connexion ou ?compte=inscription
const params = new URLSearchParams(location.search);
const compte = params.get('compte');
const retourDemande = params.get('retour');
// Seulement une page de ce site
let retour = retourDemande && /^\/(?!\/)/.test(retourDemande) ? retourDemande : null;
// Cases des Jeudis de l’analyse (avertissement, auditeur libre) : seulement pour un visiteur venu des Jeudis de l’analyse
document.querySelectorAll('#formInscription label.jeudis').forEach((l) => { l.hidden = !!retour && !retour.startsWith('/jeudis-analyse'); });
// Niveau (cours en groupe) : seulement pour un visiteur venu des cours en groupe, alors obligatoire
const depuisGroupes = !!retour && retour.startsWith('/cours/groupes');
document.querySelector('#formInscription label.niveau').hidden = !depuisGroupes;
document.querySelector('#formInscription select[name=niveau]').required = depuisGroupes;
if (compte === 'connexion' || compte === 'inscription') {
  history.replaceState(null, '', location.pathname);
  ouvrir(compte);
}

// Retour du lien de confirmation
const confirmation = new URLSearchParams(location.search).get('confirmation');
if (confirmation) {
  history.replaceState(null, '', location.pathname);
  let apres = null;
  try { apres = localStorage.getItem('cami-retour'); localStorage.removeItem('cami-retour'); } catch {}
  if (confirmation === 'ok' && apres) location.replace(apres);
  $('detail').innerHTML = confirmation === 'ok'
    ? '<p class="message">Inscription confirmée, bienvenue !</p>'
    : '<p class="erreur">Ce lien de confirmation n’est pas (ou plus) valide.</p>';
}

// Retour d'un lien de refus des alertes (mail d'alerte des directs)
const alertes = new URLSearchParams(location.search).get('alertes');
if (alertes) {
  history.replaceState(null, '', location.pathname);
  $('detail').innerHTML = {
    session: '<p class="message">C’est noté : vous ne recevrez plus d’alerte pour cette session.</p>',
    jamais: '<p class="message">C’est noté : vous ne recevrez plus aucune alerte pour les « Jeudis de l’analyse ».</p>',
  }[alertes] || '<p class="erreur">Ce lien n’est pas (ou plus) valide.</p>';
}

appliquerGenre();
charger();
// Calendrier redessiné chaque minute (apparition / disparition de la pastille « DIRECT »)
setInterval(() => { if (etat.maintenant) rendreCalendrier(); }, 60000);
