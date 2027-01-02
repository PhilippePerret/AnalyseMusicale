// Cours collectif (page /cours/groupes/, Manuel/adocs/cours.adoc).
// Données et actions : /api/groupes.php. Onglets : un par type (tarif). Vues : liste, semaine, mois.
// Clic sur un cours (calendrier) : bulle à côté du cours (rejoindre → confirmation → inscription enregistrée) ;
// « Rejoindre » dans la liste : semaine du cours, bulle de confirmation ouverte.
// Lien direct : ?cours=ID. Clic sur une heure libre (semaine) : bulle « Nouveau cours ». Visiteur non identifié : inscription au site, puis retour ici.

import { initFenetreCompte, ouvrirCompte } from './fenetre-compte.js';

const MOIS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
const MOIS_COURTS = ['jan.','fév.','mars','avr.','mai','juin','juil.','aout','sept.','oct.','nov.','déc.'];
const JOURS = ['lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche'];
const HAUTEUR_HEURE = 2.4;
const DELAI_CREATION = 5 * 86400000;   // un cours se crée au moins 5 jours à l'avance
const HORIZON_CREATION_MOIS = 3;        // … et au plus 3 mois à l'avance
const horizon = () => { const d = new Date(maintenant()); d.setMonth(d.getMonth() + HORIZON_CREATION_MOIS); return d.getTime(); };
const INTERVALLE = 30;   // minutes : intervalle minimal entre deux cours, tous types (issue #57)
const PAS_CLIC = 30;   // minutes : heure de début d'un nouveau cours, arrondie à la demi-heure
const RESERVE = 'Ce cours est complet, mais tous ses élèves n’ont pas encore payé. Vous serez sur la liste de réserve : si une place se libère, vous serez prévenu par mail et pourrez la prendre en payant le cours.';

let etat = null;
let vue = localStorage.getItem('cami-groupes-affichage') || 'semaine';   // calendrier d'abord ; liste : option
let type = localStorage.getItem('cami-groupes-type') || 'A';
let niveau = null;       // niveau de cours affiché (boutons « Niveau ») : d'abord celui de l'élève, sinon Débutant
let ref = new Date();
let refPlacee = false;   // semaine d'ouverture choisie (première semaine utile) une fois
let bulle = null;        // { id, etape: info | confirmer | fait | quitter } ou { nouveau: 'AAAA-MM-JJ HH:MM' }
let enAttente = [];      // œuvres choisies avant de rejoindre (ou de créer) le cours : [{compositeur, oeuvre, mouvement, reference}]
let message = '';
const sansNiveauUser = () => connecte() && !etat.niveau;
let niveauAffiche = false; // niveau des cours choisi par le bouton « Niveau » (quel que soit celui de l'user)
// Évaluation du niveau (partie à part) : ouverte aussitôt choisie, retour ici ensuite
const EVALUATION = '/evaluation/?retour=' + encodeURIComponent('/cours/groupes/');
// Évaluation depuis une bulle (issue #67) : retour au cours à inaugurer (?nouveau=…) ou à rejoindre (?cours=…&etape=confirmer)
const evaluationDepuis = () => '/evaluation/?retour=' + encodeURIComponent(bulle?.nouveau ? `/cours/groupes/?nouveau=${bulle.nouveau}`
  : bulle?.id ? `/cours/groupes/?cours=${bulle.id}&etape=confirmer` : '/cours/groupes/');
const MESSAGE_SANS_NIVEAU = 'Vous devez définir votre niveau pour pouvoir inaugurer un nouveau cours.';
const OPTION_EVALUATION = '<option value="evaluation">Passer l’évaluation</option>';
const DEMANDE_NIVEAU = `Merci de <a href="#" data-definir-niveau>définir votre niveau</a> ou de <a href="${EVALUATION}">passer l’évaluation</a>.`;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const deux = (n) => String(n).padStart(2, '0');
const cle = (d) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
const dateDe = (k) => new Date(`${k}T12:00`);
const minutes = (h) => { const [a, b] = h.split(':').map(Number); return a * 60 + b; };
const hm = (m) => `${Math.floor(m / 60)}:${deux(m % 60)}`;
const jourIso = (d) => (d.getDay() + 6) % 7 + 1;
const lundiDe = (d) => { const l = new Date(d); l.setHours(12, 0, 0, 0); l.setDate(l.getDate() - jourIso(l) + 1); return l; };
const ajouterJours = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
const premier = (n) => n === 1 ? '1<sup>er</sup>' : String(n);
const dateLongue = (k) => { const d = dateDe(k); return `${JOURS[jourIso(d) - 1]} ${premier(d.getDate())} ${MOIS[d.getMonth()]}`; };
const horaire = (debut, duree) => { const s = minutes(debut.slice(11)); return `de ${hm(s)} à ${hm(s + duree)}`; };
const euros = (n) => `${String(n).replace('.', ',')} €`;
const places = (n) => n ? `${n} place${n > 1 ? 's' : ''}` : 'complet';
const t = (debut) => new Date(debut.replace(' ', 'T')).getTime();
const maintenant = () => t(etat.maintenant);
const infoType = (ty) => etat.types.find((x) => x.type === ty);
const groupe = (id) => etat.groupes.find((g) => g.id === id);
const connecte = () => !!etat?.user;

async function api(donnees) {
  const options = donnees === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cami': '1' }, body: JSON.stringify(donnees) };
  let rep;
  try { rep = await fetch('/api/groupes.php', { credentials: 'same-origin', ...options }); } catch { return { ok: false, erreur: 'reseau' }; }
  try { return await rep.json(); } catch { return { ok: false, erreur: 'serveur' }; }
}

const ERREURS = {
  serveur: 'Le serveur a rencontré un problème. Merci de réessayer dans un instant.',
  reseau: 'Le serveur ne répond pas. Merci de réessayer dans un instant.',
  passe: 'Cette heure est déjà passée.',
  indisponible: 'Cette heure sort des disponibilités de Philippe Perret.',
  trop_loin: 'Un cours se crée au plus trois mois à l’avance.',
  occupe: 'Cette heure chevauche un autre cours ou en est trop proche (une demi-heure au moins entre deux cours).',
  complet: 'Ce cours est complet.',
  deja: 'Vous participez déjà à ce cours.',
  statut: 'Action impossible pour ce cours.',
  choix: 'Merci de choisir entre le crédit et le remboursement.',
  limite: 'Vous avez atteint le nombre maximal d’annulations de cours payés. Merci d’écrire à Philippe Perret.',
  oeuvre: 'Le compositeur et l’œuvre sont nécessaires.',
  oeuvres_max: 'Trois œuvres au plus par élève.',
  deja_pousse: 'Vous avez déjà poussé cette œuvre.',
  propre: 'Vous ne pouvez pas pousser votre propre proposition.',
  niveau_user: 'Merci d’indiquer votre niveau.',
  delai: 'Un cours se crée au moins 5 jours à l’avance.',
  creations: 'Vous avez déjà créé quatre cours à venir : c’est le maximum.',
};
const erreur = (r) => ERREURS[r.erreur] || 'Action impossible.';

// Visiteur non identifié : fenêtre d'inscription au site, sur cette page
const INTRO = (pour) => `Pour ${pour}, vous devez être inscrite ou inscrit sur le site de la CAMI. Merci de remplir le formulaire ci-dessous et de valider votre adresse mail.`;
const versInscription = (pour = 'rejoindre un cours') => ouvrirCompte('inscription', INTRO(pour));

// --- Données dérivées ---

function dispos(k) {
  const d = dateDe(k);
  const propres = etat.dispos.semaines[cle(lundiDe(d))];
  const liste = (propres ?? etat.dispos.generales).filter((c) => c.jour === jourIso(d)).map((c) => [minutes(c.debut), minutes(c.fin)]);
  liste.sort((a, b) => a[0] - b[0]);
  return liste.reduce((out, [a, b]) => {
    if (out.length && a <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], b);
    else out.push([a, b]);
    return out;
  }, []);
}

// État d'affichage d'un cours : ouvert | reserve | complet | moi | acheve | annule
function etatCours(g) {
  if (g.statut === 'cancelled') return 'annule';
  if (g.statut === 'complete') return 'acheve';
  if (g.moi) return 'moi';
  if (g.places > 0) return 'ouvert';
  if (g.reserve) return 'reserve';
  return 'complet';
}
const duType = () => etat.groupes.filter((g) => g.type === type && g.niveau === niveau);
const duJour = (k) => duType().filter((g) => g.debut.startsWith(k));
// Créneaux pris : cours solo/binôme, cours collectif des autres types (non annulés)
const occupesDuJour = (k) => [...etat.occupes, ...etat.groupes.filter((g) => (g.type !== type || g.niveau !== niveau) && g.statut !== 'cancelled')].filter((o) => o.debut.startsWith(k));
// Étiquette de ces cours (issue #55) : solo/binôme « Cours d'analyse musicale • Complet » ; autre groupe : niveau • état
const ETATS_AUTRE = { opened: 'Incomplet', preset: 'Complet', set: 'Programmé', running: 'En cours', complete: 'Achevé' };
const libelleAutre = (o) => o.niveau ? `${esc(etat.niveaux[o.niveau] ?? o.niveau)} • ${ETATS_AUTRE[o.statut] ?? 'Complet'}` : 'Cours d’analyse musicale • Complet';

function heureLibre(debut, duree) {
  if (t(debut) < maintenant() + DELAI_CREATION || t(debut) > horizon()) return false;
  const s = minutes(debut.slice(11)), e = s + duree;
  if (!dispos(debut.slice(0, 10)).some(([a, b]) => a <= s && e <= b)) return false;
  const t0 = t(debut), t1 = t0 + duree * 60000;
  const pris = [...etat.occupes, ...etat.groupes.filter((g) => g.statut !== 'cancelled')];
  return !pris.some((c) => { const a = t(c.debut); return a - INTERVALLE * 60000 < t1 && t0 < a + (c.duree + INTERVALLE) * 60000; });
}

// --- Chargement ---

// Première date utile (bon sens : jamais un calendrier où l'on ne peut rien faire) :
// le plus tôt entre le premier cours à rejoindre et la première heure libre où créer un cours
function premiereDateUtile() {
  const cours = duType().filter((g) => !g.moi && ['opened', 'preset'].includes(g.statut) && t(g.debut) > maintenant()).map((g) => dateDe(g.debut.slice(0, 10)));
  let libre = null;
  for (let i = 0; i < 120 && !libre; i++) {
    const d = ajouterJours(new Date(maintenant()), i), k = cle(d);
    for (const [a, b] of dispos(k)) {
      for (let m = a; m + etat.duree <= b; m += PAS_CLIC) if (heureLibre(`${k} ${deux(Math.floor(m / 60))}:${deux(m % 60)}`, etat.duree)) { libre = dateDe(k); break; }
      if (libre) break;
    }
  }
  const dates = [...cours, ...(libre ? [libre] : [])].sort((x, y) => x - y);
  return dates[0] ?? new Date();
}

async function charger() {
  const r = await api();
  $('chargement').hidden = true;
  if (!r.ok) { $('chargement').hidden = false; $('chargement').textContent = 'Les cours collectifs n’ont pas pu être chargés.'; return; }
  etat = r;
  if (!infoType(type)) type = etat.types[0].type;
  if (niveau === null || !etat.niveaux[niveau]) niveau = etat.niveau || 'debutant';
  $('contenu').hidden = false;
  // Lien direct (mails) : /cours/groupes/?cours=ID ouvre le cours dans le calendrier (une fois)
  const params = new URLSearchParams(location.search);
  const demande = groupe(Number(params.get('cours')));
  if (demande) {
    history.replaceState(null, '', location.pathname);
    type = demande.type;
    niveau = demande.niveau;
    return ouvrirBulle({ id: demande.id, etape: params.get('etape') === 'confirmer' ? 'confirmer' : 'info' });
  }
  // Lien « → Voir vos cours » (profil, issue #60) : /cours/groupes/?niveau=…&type=… règle le calendrier (une fois)
  if (params.get('niveau') && etat.niveaux[params.get('niveau')]) {
    history.replaceState(null, '', location.pathname);
    niveau = params.get('niveau');
    niveauAffiche = true;
    if (infoType(params.get('type'))) type = params.get('type');
  }
  // Retour de l'évaluation (issue #67) : /cours/groupes/?nouveau=AAAA-MM-JJ HH:MM rouvre la bulle « Nouveau cours » à cette heure
  const nouveau = params.get('nouveau');
  if (nouveau && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(nouveau)) {
    history.replaceState(null, '', location.pathname);
    ref = dateDe(nouveau.slice(0, 10)); refPlacee = true;
    vue = 'semaine';
    if (heureLibre(nouveau, etat.duree)) bulle = { nouveau };
    else window.camiMessage?.('Cette heure n’est plus libre : merci d’en choisir une autre.', true);
  }
  if (!refPlacee) { ref = premiereDateUtile(); refPlacee = true; }
  rendreTout();
}

function rendreTout() {
  if (bulle?.id && !groupe(bulle.id)) bulle = null;
  rendrePanier();
  rendreOnglets();
  document.querySelectorAll('.bascule-vue').forEach((b) => b.classList.toggle('actif', b.dataset.vue === vue));
  $('navigation').hidden = vue === 'liste';
  $('liste').hidden = vue !== 'liste';
  $('cal').hidden = vue === 'liste';
  if (vue === 'liste') rendreListe();
  else if (vue === 'semaine') rendreSemaine();
  else rendreMois();
  $('legende').innerHTML = vue === 'liste' ? '' : vue === 'semaine'
    ? 'Cliquez sur un cours pour le rejoindre. Cliquez sur un créneau libre pour inaugurer un cours.'
    : 'Cliquez sur un cours pour le rejoindre. Cliquez sur un jour pour voir sa semaine.';
  // Zone des messages (confirmations, demandes…). User identifié sans niveau : demande de le définir (sauf niveau choisi
  // par le bouton « Niveau ») ; aucun cours à rejoindre (effectif et niveau affichés) : invitation, centrée
  const aucun = vue !== 'liste' && !duType().some((g) => ['opened', 'preset'].includes(g.statut));
  const genre = etat.user && etat.user.genre;
  const premier = genre === 'F' ? 'la première' : genre === 'H' ? 'le premier' : 'la première ou le premier';
  const sansNiveau = sansNiveauUser() && !niveauAffiche;
  const invitation = sansNiveau ? DEMANDE_NIVEAU
    : aucun ? `Soyez ${premier} à inaugurer un nouveau cours de niveau ${etat.niveaux[niveau].toLowerCase()}` : '';
  afficherMessage(invitation, true);
  rendreMonNiveau();
}

// --- Crédit et cours annulés payés (tous types confondus) ; le paiement d'un cours : dans sa bulle ---

// Cours à payer : seulement une fois l'effectif atteint (préprogrammé ou programmé) ; réserviste : dans les 5 derniers jours
const aPayer = (g) => g.moi && !g.moi.paye && ['preset', 'set'].includes(g.statut)
  && (g.moi.state === 1 || t(g.debut) - maintenant() <= 5 * 86400000);

function rendrePanier() {
  $('lienAPayer').hidden = !connecte() || !etat.groupes.some(aPayer);
  if (!connecte()) { $('panier').hidden = true; return; }
  const annules = etat.groupes.filter((g) => g.moi?.paye && g.statut === 'cancelled' && !g.moi.choix);
  let html = '';
  if (etat.credit > 0) html += `<table class="a-payer"><tr><td>Crédit disponible</td><td class="nb">${euros(etat.credit)}</td></tr></table>`;
  if (annules.length) {
    html += `<div class="annules">${annules.map((g) => `<div>Cours du ${dateLongue(g.debut.slice(0, 10))}, ${horaire(g.debut, g.duree)}, annulé (payé) :
      <button type="button" class="bouton" data-suite="credit" data-id="${g.id}">Garder en crédit</button>
      <button type="button" class="bouton" data-suite="remboursement" data-id="${g.id}">Être remboursé</button></div>`).join('')}</div>`;
  }
  $('panier').innerHTML = html;
  $('panier').hidden = !html;
}

// Élève identifié sans niveau : lien « Définissez votre niveau » (menu + Enregistrer à sa place)
let choixNiveau = false;
function rendreMonNiveau() {
  const el = $('monNiveau');
  el.hidden = !connecte() || !!etat.niveau;
  if (el.hidden) return;
  el.innerHTML = choixNiveau
    ? `<select id="niveauChoisi"><option value="" selected>Choisir…</option>${Object.entries(etat.niveaux).map(([n, nom]) => `<option value="${n}">${nom}</option>`).join('')}${OPTION_EVALUATION}</select> <button type="button" class="bouton" data-niveau-ok>Enregistrer</button>`
    : '<a href="#" data-definir-niveau>Définissez votre niveau</a>';
}

// Zone des messages (toujours présente : la page ne bouge pas). centre : message centré
function afficherMessage(html, centre = false) {
  const z = $('messages');
  z.innerHTML = html ? `<span>${html}</span>` : '';
  z.classList.toggle('vide', !html);
  z.classList.toggle('centre', !!html && centre);
}

// Effectif d'un type : « 3 », « 6+ » (effectif minimal, « + » si le maximum est plus grand)
const effectif = (x) => `${x.min}${x.max > x.min ? '+' : ''}`;

function rendreOnglets() {
  $('onglets').innerHTML = '<span class="tarifs"><span class="libelle">Effectif</span>' + etat.types.map((x) => `<span class="effectif"><button type="button" class="onglet${x.type === type ? ' actif' : ''}" data-type="${x.type}">Cours à ${effectif(x)}</button><small class="tarif">${euros(x.tarif)} / h</small></span>`).join('') + '</span>'
    + `<span class="niveaux"><span class="libelle">Niveau</span>${Object.entries(etat.niveaux).map(([n, nom]) => `<button type="button" class="onglet${n === niveau ? ' actif' : ''}" data-niveau="${n}">${nom}</button>`).join('')}</span>`;
}

// --- Liste ---

function boutonRejoindre(g, e) {
  if (e === 'ouvert') return `<button type="button" class="bouton rejoindre" data-rejoindre="${g.id}">Rejoindre</button>`;
  if (e === 'reserve') return `<button type="button" class="bouton rejoindre reserve" data-rejoindre="${g.id}">Rejoindre quand même</button>`;
  return '';
}

function rendreListe() {
  const lignes = duType().filter((g) => g.moi || ['opened', 'preset', 'set'].includes(g.statut)).map((g) => {
    const e = etatCours(g);
    const debut = `<td>${dateLongue(g.debut.slice(0, 10))}</td><td>${horaire(g.debut, g.duree)}</td>`;
    if (e === 'acheve' || e === 'annule') {
      return `<tr class="g-${e}">${debut}<td colspan="2" class="long"><em>Groupe ${esc(g.nom)}</em>${g.oeuvres?.length ? ` — ${esc(g.oeuvres.join(' ; '))}` : ''} — ${e === 'acheve' ? 'Achevé' : 'Annulé'}<a href="#" data-voir="${g.id}">voir</a></td></tr>`;
    }
    if (e === 'moi') return `<tr class="g-moi">${debut}<td>${g.moi.state === 2 ? 'en réserve' : 'inscrit'}</td><td><a href="#" data-voir="${g.id}">voir</a></td></tr>`;
    return `<tr class="g-${e}">${debut}<td>${places(g.places)}</td><td>${boutonRejoindre(g, e)}</td></tr>`;
  }).join('');
  $('liste').innerHTML = (lignes
    ? `<table class="liste-cours"><thead><tr><th>Date</th><th>Horaire</th><th>Places</th><th></th></tr></thead><tbody>${lignes}</tbody></table>`
    : '<p class="vide-liste">Aucun cours de ce type pour le moment.</p>')
    + '<p class="phrase-creer">Pour créer un nouveau cours à une autre heure, utilisez le <a href="#" data-vers-calendrier>calendrier</a>.</p>';
}

// --- Semaine ---

function rendreSemaine() {
  const lundi = lundiDe(ref);
  const jours = Array.from({ length: 7 }, (_, i) => ajouterJours(lundi, i));
  const dim = jours[6];
  $('periode').textContent = lundi.getMonth() === dim.getMonth()
    ? `${lundi.getDate()} – ${dim.getDate()} ${MOIS_COURTS[dim.getMonth()]} ${dim.getFullYear()}`
    : `${lundi.getDate()} ${MOIS_COURTS[lundi.getMonth()]} – ${dim.getDate()} ${MOIS_COURTS[dim.getMonth()]} ${dim.getFullYear()}`;
  let h0 = 9 * 60, h1 = 21 * 60;
  for (const d of jours) {
    const k = cle(d);
    for (const [a, b] of dispos(k)) { h0 = Math.min(h0, a); h1 = Math.max(h1, b); }
    for (const c of [...duJour(k), ...occupesDuJour(k)]) { const s = minutes(c.debut.slice(11)); h0 = Math.min(h0, s); h1 = Math.max(h1, s + c.duree); }
  }
  h0 = Math.floor(h0 / 60) * 60; h1 = Math.min(24 * 60, Math.ceil(h1 / 60) * 60);
  const auj = etat.maintenant.slice(0, 10);
  const entetes = jours.map((d) => `<div class="jour-entete${cle(d) === auj ? ' aujourdhui' : ''}">${JOURS[jourIso(d) - 1].slice(0, 3)}. ${premier(d.getDate())}</div>`).join('');
  const heures = Array.from({ length: (h1 - h0) / 60 }, (_, i) => `<div class="heure">${(h0 / 60) + i}:00</div>`).join('');
  const colonnes = jours.map((d, i) => {
    const k = cle(d);
    // Disponibilités ; avant le délai de création (5 jours) : grisées, inaccessibles
    const lim = Math.ceil((maintenant() + DELAI_CREATION - t(`${k} 00:00`)) / 60000 / PAS_CLIC) * PAS_CLIC;
    const zone = (a, b, tot) => b > a ? `<div class="dispo${tot ? ' trop-tot' : ''}" style="--debut:${a};--duree:${b - a}"></div>` : '';
    // Au-delà de l'horizon de création (3 mois) : grisées, inaccessibles
    const fin = Math.floor((horizon() - t(`${k} 00:00`)) / 60000 / PAS_CLIC) * PAS_CLIC;
    const zones = dispos(k).map(([a, b]) => {
      const x = Math.max(a, Math.min(b, lim)), y = Math.max(x, Math.min(b, fin));
      return zone(a, x, true) + zone(x, y, false) + zone(y, b, true);
    }).join('');
    const occ = occupesDuJour(k).map((o) => `<div class="bloc g-complet autre" style="--debut:${minutes(o.debut.slice(11))};--duree:${o.duree}">${horaire(o.debut, o.duree)}<span class="o">${libelleAutre(o)}</span></div>`).join('');
    const blocs = duJour(k).map((g) => {
      const e = etatCours(g);
      const texte = e === 'acheve' || e === 'annule' ? `Groupe ${esc(g.nom)}<span class="o">${e === 'acheve' ? 'Achevé' : 'Annulé'}</span>`
        : `${horaire(g.debut, g.duree)}<span class="o">${e === 'moi' ? (g.moi.state === 2 ? 'en réserve' : 'inscrit') : places(g.places)}</span>`;
      return `<div class="bloc g-${e}${bulle?.id === g.id ? ' choisi' : ''}" data-cours="${g.id}" style="--debut:${minutes(g.debut.slice(11))};--duree:${g.duree}">${texte}</div>`;
    }).join('');
    // Zone interdite après chaque cours (issue #57)
    const pauses = [...duJour(k).filter((g) => g.statut !== 'cancelled'), ...occupesDuJour(k)]
      .map((c) => `<div class="intervalle" style="--debut:${minutes(c.debut.slice(11)) + c.duree};--duree:${INTERVALLE}" title="Une demi-heure entre deux cours"></div>`).join('');
    const nouveau = bulle?.nouveau?.startsWith(k) ? `<div class="bloc nouveau" style="--debut:${minutes(bulle.nouveau.slice(11))};--duree:${etat.duree}">${horaire(bulle.nouveau, etat.duree)}</div>` : '';
    const laBulle = bulleDuJour(k, i >= 4);
    return `<div class="col-jour${k < auj ? ' passe' : ''}" data-k="${k}">${zones}${pauses}${occ}${blocs}${nouveau}${laBulle}</div>`;
  }).join('');
  $('cal').innerHTML = `<div class="semaine" style="--h0:${h0};--h1:${h1};--hh:${HAUTEUR_HEURE}rem">
    <div class="entetes"><div class="mois-coin">${moisDeLaSemaine(jours)}</div>${entetes}</div>
    <div class="corps"><div class="heures">${heures}</div>${colonnes}</div></div>`;
}

// Mois de la semaine affichée (coin haut gauche) : « janv. », ou « déc. / janv. » à cheval sur deux mois
function moisDeLaSemaine(jours) {
  const a = jours[0].getMonth(), b = jours[6].getMonth();
  return a === b ? MOIS_COURTS[a] : `${MOIS_COURTS[a]}<br>${MOIS_COURTS[b]}`;
}

// --- Mois ---

function rendreMois() {
  const a = ref.getFullYear(), m = ref.getMonth();
  $('periode').textContent = `${MOIS_COURTS[m]} ${a}`;
  const debut = lundiDe(new Date(a, m, 1, 12));
  const auj = etat.maintenant.slice(0, 10);
  let h = `<table class="mois"><thead><tr>${JOURS.map((j) => `<th>${j.slice(0, 3)}.</th>`).join('')}</tr></thead><tbody>`;
  for (let d = new Date(debut); d.getMonth() === m || d < new Date(a, m, 1); ) {
    h += '<tr>';
    for (let i = 0; i < 7; i++, d = ajouterJours(d, 1)) {
      const k = cle(d);
      const cls = [d.getMonth() !== m ? 'hors' : '', k === auj ? 'aujourdhui' : '', dispos(k).length ? 'dispo' : '', k < auj ? 'passe' : ''].join(' ');
      const autres = occupesDuJour(k).map((o) => ({ debut: o.debut, html: `<span class="puce autre">${horaire(o.debut, o.duree)} · ${libelleAutre(o)}</span>` }));
      const puces = duJour(k).map((g) => {
        const e = etatCours(g);
        const texte = e === 'acheve' || e === 'annule' ? `Groupe ${esc(g.nom)} — ${e === 'acheve' ? 'Achevé' : 'Annulé'}`
          : `${horaire(g.debut, g.duree)} · ${e === 'moi' ? (g.moi.state === 2 ? 'en réserve' : 'inscrit') : places(g.places)}`;
        return { debut: g.debut, html: `<a href="#" class="puce g-${e}" data-cours="${g.id}" draggable="false">${texte}</a>` };
      }).concat(autres).sort((x, y) => x.debut.localeCompare(y.debut)).map((x) => x.html).join('');
      h += `<td class="${cls}" data-k="${k}"><span class="num">${premier(d.getDate())}</span>${puces}</td>`;
    }
    h += '</tr>';
  }
  $('cal').innerHTML = h + '</tbody></table>';
}

// --- Bulle ---

function lienOeuvres(g) {
  const n = (g?.moi?.oeuvres ?? 0) + (g?.moi ? 0 : enAttente.length);
  // Membre : aussi tant qu'il reste une œuvre d'un autre élève à pousser (hors limite, issue #63)
  const aPousser = g?.moi && (g.propositions ?? []).some((p) => !p.moi && !p.pousse);
  return n < etat.oeuvres_max || aPousser ? '<button type="button" class="discret" data-proposer>Proposez des œuvres…</button>' : '';
}
const listeAttente = () => enAttente.length ? `<ul class="propositions">${enAttente.map((o) => `<li>${esc(texteOeuvre(o))}</li>`).join('')}</ul>` : '';
const texteOeuvre = (o) => `${o.compositeur}, ${o.oeuvre}${o.mouvement ? ', ' + o.mouvement : ''}${o.reference ? ` (${o.reference})` : ''}`;
const ligneMessage = () => { const m = message; message = ''; return m ? `<p class="message">${m}</p>` : ''; };
const tablePaiement = (g) => `<table class="paiement"><tr><td>Tarif</td><td>${euros(g.tarif)}</td></tr>
  <tr><td>Code</td><td><span class="code">${g.moi.code}</span><button type="button" class="copier" data-copier="${g.moi.code}">Copier</button></td></tr></table>
  <div>Code à indiquer dans la description du virement.${etat.iban ? ' <a href="/api/groupes.php?iban" download>Télécharger l’IBAN</a>' : ''}</div>`;

function bulleDuJour(k, gauche) {
  if (!bulle) return '';
  let debut, contenu;
  if (bulle.nouveau) {
    if (!bulle.nouveau.startsWith(k)) return '';
    debut = bulle.nouveau;
    const ty = infoType(type);
    const tete = `<div class="titre">Nouveau cours (type ${type}, ${effectif(ty)} pers.)</div>
      <div>${dateLongue(k)}, ${horaire(debut, etat.duree)}</div>`;
    // User sans niveau : jamais de création ; panneau au créneau cliqué, niveau à choisir ou à évaluer (issue #70)
    contenu = sansNiveauUser()
      ? `<div class="erreur-niveau">${MESSAGE_SANS_NIVEAU}</div>
      <button type="button" class="bouton valider evaluer" data-evaluer>Évaluez votre niveau</button>
      ${ligneMessage()}<div class="ligne-boutons"><button type="button" class="bouton annuler" data-fermer>Renoncer</button><select name="niveau_user"><option value="" selected>Choisir…</option>${Object.entries(etat.niveaux).map(([n, nom]) => `<option value="${n}">${nom}</option>`).join('')}</select></div>`
      : `${tete}${listeAttente()}${lienOeuvres(null)}${ligneMessage()}
      <div class="ligne-boutons"><button type="button" class="bouton annuler" data-fermer>Annuler</button><button type="button" class="bouton valider" data-creer>Créer le cours</button></div>`;
  } else {
    const g = groupe(bulle.id);
    if (!g || !g.debut.startsWith(k)) return '';
    debut = g.debut;
    contenu = contenuBulle(g);
  }
  return `<div class="bulle${gauche ? ' gauche' : ''}" style="--debut:${minutes(debut.slice(11))}">${contenu}</div>`;
}

function contenuBulle(g) {
  const e = etatCours(g);
  const tete = `<div>${dateLongue(g.debut.slice(0, 10))}</div><div>${horaire(g.debut, g.duree)}</div>`;
  if (g.moi || e === 'acheve' || e === 'annule') return contenuMembre(g, tete);
  if (bulle.etape === 'confirmer') {
    return `${tete}${e === 'reserve' ? `<p class="texte-reserve">${RESERVE}</p>` : ''}${listeAttente()}${lienOeuvres(g)}${ligneMessage()}
      <div class="ligne-boutons"><button type="button" class="bouton annuler" data-fermer>Annuler</button><button type="button" class="bouton valider" data-confirmer="${g.id}">Confirmer</button></div>`;
  }
  return `${tete}<div>${places(g.places)}</div>${ligneMessage()}${boutonRejoindre(g, e)}`;
}

function contenuMembre(g, tete) {
  const avenir = ['opened', 'preset', 'set'].includes(g.statut);
  let h = `<span class="nom-groupe">Groupe ${esc(g.nom ?? '')}</span>${tete}`;
  if (bulle.etape === 'fait') h += `<p class="ok">${g.moi.state === 2 ? 'Vous êtes sur la liste de réserve. Vous serez prévenu par mail si une place se libère.' : 'Inscription enregistrée.'}</p>`;
  if (g.eleves?.length) h += `<div>Élèves : ${esc(g.eleves.join(', '))}</div>`;
  if (g.oeuvres?.length) h += `<div>Œuvres : ${esc(g.oeuvres.join(' ; '))}</div>`;
  if (g.statut === 'cancelled') h += `<div>Annulé${g.raison ? ` : ${esc(g.raison)}` : ''}.</div>`;
  if (g.moi && avenir) {
    h += lienOeuvres(g);
    if (g.moi.paye) h += `<div>Payé.${g.visio ? ` Visio : <a href="${esc(g.visio)}" target="_blank" rel="noopener">${esc(g.visio)}</a>` : ''}</div>`;
    else if (aPayer(g)) h += tablePaiement(g);
    h += ligneMessage();
    if (bulle.etape === 'quitter') {
      h += g.moi.paye ? `<div class="choix"><label><input type="radio" name="choix" value="credit" checked> Garder le paiement en crédit</label>
        <label><input type="radio" name="choix" value="remboursement"> Être remboursé</label></div>` : '';
      h += `<div class="ligne-boutons"><button type="button" class="bouton annuler" data-voir="${g.id}">Retour</button><button type="button" class="bouton supprimer" data-quitter-ok="${g.id}">Confirmer l’annulation</button></div>`;
    } else {
      h += `<div class="ligne-boutons"><button type="button" class="bouton" data-inviter="${g.id}">Inviter…</button><button type="button" class="discret" data-quitter="${g.id}">Annulez votre participation…</button></div>`;
    }
  }
  return h;
}

function ouvrirBulle(b) {
  bulle = b;
  if (b.id) {
    const g = groupe(b.id);
    ref = dateDe(g.debut.slice(0, 10));
  }
  if (vue !== 'semaine') { vue = 'semaine'; localStorage.setItem('cami-groupes-affichage', vue); }
  rendreTout();
  document.querySelector('.bulle')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function envoyerAttente(id) {
  for (const o of enAttente) await api({ action: 'oeuvre_proposer', id, ...o });
  enAttente = [];
}

async function confirmer(id) {
  if (!connecte()) return versInscription();
  const r = await api({ action: 'rejoindre', id });
  if (!r.ok) { message = erreur(r); await charger(); return; }
  await envoyerAttente(id);
  bulle = { id, etape: 'fait' };
  await charger();
}

async function creer() {
  if (!connecte()) return versInscription();
  const r = await api({ action: 'creer', type, niveau, debut: bulle.nouveau });
  if (!r.ok) { message = erreur(r); rendreTout(); return; }
  await envoyerAttente(r.id);
  bulle = { id: r.id, etape: 'fait' };
  await charger();
}

async function quitter(id) {
  const choix = document.querySelector('.bulle input[name=choix]:checked')?.value ?? '';
  const r = await api({ action: 'quitter', id, choix });
  if (!r.ok) { message = erreur(r); rendreTout(); return; }
  bulle = null;
  await charger();
}

// --- Fenêtre « Proposer une œuvre » : un champ par donnée, liste filtrée (saisie libre = nouvelle valeur) ---

const sansAccents = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Correspondance floue : lettres de la saisie dans l'ordre ; score (début de mot d'abord)
function score(texte, saisie) {
  const a = sansAccents(texte), q = sansAccents(saisie.trim());
  if (!q) return 1;
  const i = a.indexOf(q);
  if (i === 0) return 100;
  if (i > 0) return 50 - Math.min(i, 40);
  let j = 0;
  for (const c of a) if (c === q[j]) j++;
  return j === q.length ? 5 : 0;
}
function surligner(texte, saisie) {
  const q = sansAccents(saisie.trim());
  const i = sansAccents(texte).indexOf(q);
  if (!q || i < 0) return esc(texte);
  return esc(texte.slice(0, i)) + '<b>' + esc(texte.slice(i, i + q.length)) + '</b>' + esc(texte.slice(i + q.length));
}
// Valeur existante écrite autrement (casse, accents) : celle du catalogue
const canonique = (valeurs, v) => valeurs.find((x) => sansAccents(x) === sansAccents(v.trim())) ?? v.trim();

const fenetre = $('fenetreOeuvre');
const champ = (n) => fenetre.querySelector(`[name=${n}]`);
const compositeurChoisi = () => etat.catalogue.find((c) => sansAccents(c.nom) === sansAccents(champ('compositeur').value.trim()));
const oeuvreChoisie = () => compositeurChoisi()?.oeuvres.find((o) => sansAccents(o.titre) === sansAccents(champ('oeuvre').value.trim()));
const valeursDe = (n) => n === 'compositeur' ? etat.catalogue.map((c) => c.nom)
  : n === 'oeuvre' ? (compositeurChoisi()?.oeuvres.map((o) => o.titre) ?? [])
  : (oeuvreChoisie()?.mouvements ?? []);

function montrerListe(input) {
  const ul = input.nextElementSibling;
  const saisie = input.value;
  const trouves = valeursDe(input.name).map((v) => [v, score(v, saisie)]).filter(([, s]) => s > 0)
    .filter(([v]) => sansAccents(v) !== sansAccents(saisie.trim())).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12);
  ul.innerHTML = trouves.map(([v], i) => `<li data-valeur="${esc(v)}"${i === 0 ? ' class="actif"' : ''}>${surligner(v, saisie)}</li>`).join('');
  ul.hidden = !trouves.length || document.activeElement !== input;
}
function choisir(input, valeur) {
  input.value = valeur;
  input.nextElementSibling.hidden = true;
  apresChoix(input.name);
}
function apresChoix(n) {
  if (n === 'compositeur') { champ('oeuvre').value = ''; champ('mouvement').value = ''; }
  if (n === 'oeuvre') { const o = oeuvreChoisie(); if (o?.reference && !champ('reference').value) champ('reference').value = o.reference; }
}

function ouvrirFenetre() {
  if (!connecte()) return versInscription();
  fenetre.querySelector('form').reset();
  fenetre.querySelector('.message').hidden = true;
  fenetre.showModal();
  champ('compositeur').focus();
}

fenetre.addEventListener('input', (e) => { if (e.target.closest('.combo')) montrerListe(e.target); });
fenetre.addEventListener('focusin', (e) => { if (e.target.closest('.combo')) montrerListe(e.target); });
fenetre.addEventListener('focusout', (e) => {
  if (!e.target.closest('.combo')) return;
  setTimeout(() => { e.target.nextElementSibling.hidden = true; }, 150);
});
fenetre.addEventListener('mousedown', (e) => {
  const li = e.target.closest('.liste-combo li');
  if (li) { e.preventDefault(); choisir(li.closest('.combo').querySelector('input'), li.dataset.valeur); }
});
fenetre.addEventListener('keydown', (e) => {
  const input = e.target.closest('.combo input');
  if (!input) return;
  const ul = input.nextElementSibling;
  const items = [...ul.querySelectorAll('li')];
  const i = items.findIndex((li) => li.classList.contains('actif'));
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length && !ul.hidden) {
    e.preventDefault();
    const j = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((li, k) => li.classList.toggle('actif', k === j));
  }
  if (e.key === 'Enter' && !ul.hidden && i >= 0) { e.preventDefault(); choisir(input, items[i].dataset.valeur); }
});
fenetre.addEventListener('change', (e) => { if (e.target.closest('.combo')) apresChoix(e.target.name); });
fenetre.querySelector('[data-oeuvre=annuler]').addEventListener('click', () => fenetre.close());
fenetre.querySelector('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const o = {
    compositeur: canonique(valeursDe('compositeur'), champ('compositeur').value),
    oeuvre: '', mouvement: '', reference: champ('reference').value.trim(),
  };
  champ('compositeur').value = o.compositeur;
  o.oeuvre = canonique(valeursDe('oeuvre'), champ('oeuvre').value);
  champ('oeuvre').value = o.oeuvre;
  o.mouvement = canonique(valeursDe('mouvement'), champ('mouvement').value);
  if (!o.compositeur || !o.oeuvre) { const m = fenetre.querySelector('.message'); m.textContent = ERREURS.oeuvre; m.hidden = false; return; }
  const g = bulle?.id ? groupe(bulle.id) : null;
  if (g?.moi) {
    const r = await api({ action: 'oeuvre_proposer', id: g.id, ...o });
    if (!r.ok) { const m = fenetre.querySelector('.message'); m.textContent = erreur(r); m.hidden = false; return; }
    fenetre.close();
    await charger();
  } else {
    enAttente.push(o);
    fenetre.close();
    rendreTout();
  }
  // Œuvre ajoutée (issue #69) : liste des œuvres du cours (« Ajouter… », « Finir ») ; maximum atteint : retour au cours
  if (nbMesOeuvres() < etat.oeuvres_max) ouvrirPousser();
});
// Œuvres de l'user pour le cours de la bulle : proposées (membre) ou en attente (avant de rejoindre ou de créer)
const nbMesOeuvres = () => { const g = bulle?.id ? groupe(bulle.id) : null; return g?.moi ? (g.moi.oeuvres ?? 0) : enAttente.length; };

// --- Fenêtre « Œuvres proposées pour ce cours » : « + » pour pousser une œuvre, « Ajouter… » (issue #63) ---
// Aucune œuvre proposée : fenêtre « Proposer une œuvre » directement (cf. data-proposer)
const fenetrePousser = $('fenetrePousser');

// Cours de la bulle (membre : œuvres du cours ; sinon : œuvres en attente de l'user, cours à rejoindre ou à créer)
function remplirPousser() {
  const g = bulle?.id ? groupe(bulle.id) : null;
  const debut = g ? g.debut : bulle.nouveau, duree = g ? g.duree : etat.duree;
  $('pousserCours').textContent = `${g ? 'Cours' : 'Nouveau cours'} du ${dateLongue(debut.slice(0, 10))}, ${horaire(debut, duree)}`;
  const lignes = g?.moi ? g.propositions : enAttente.map((o) => ({ texte: texteOeuvre(o), par: 'Vous', soutiens: 0, moi: true }));
  $('pousserListe').innerHTML = lignes.map((p) => `<tr class="${p.moi || p.pousse ? 'fait' : ''}">
    <td>${esc(p.texte)}</td><td>${esc(p.par)}</td><td class="nb">${p.soutiens}</td>
    <td>${p.moi || p.pousse ? '✓' : `<button type="button" class="plus" data-pousser-oeuvre="${p.id}" title="Pousser cette œuvre">+</button>`}</td></tr>`).join('');
  fenetrePousser.querySelector('[data-pousser=ajouter]').hidden = nbMesOeuvres() >= etat.oeuvres_max;
}

function ouvrirPousser() {
  fenetrePousser.querySelector('.message').hidden = true;
  remplirPousser();
  if (!fenetrePousser.open) fenetrePousser.showModal();
}

fenetrePousser.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.pousser === 'fermer') return fenetrePousser.close();
  if (b.dataset.pousser === 'ajouter') { fenetrePousser.close(); return ouvrirFenetre(); }
  if (b.dataset.pousserOeuvre) {
    b.disabled = true;
    const r = await api({ action: 'oeuvre_pousser', id: bulle.id, proposition: Number(b.dataset.pousserOeuvre) });
    if (!r.ok) { const m = fenetrePousser.querySelector('.message'); m.textContent = erreur(r); m.hidden = false; b.disabled = false; return; }
    await charger();
    if (groupe(bulle.id) && fenetrePousser.open) remplirPousser();
  }
});

// --- Événements ---

async function copier(bouton) {
  try { await navigator.clipboard.writeText(bouton.dataset.copier); } catch { return; }
  const avant = bouton.textContent;
  bouton.classList.add('fait');
  bouton.textContent = 'Copié';
  setTimeout(() => { bouton.classList.remove('fait'); bouton.textContent = avant; }, 1500);
}

document.querySelector('.groupes-page').addEventListener('change', (e) => {
  if (e.target.matches('#niveauChoisi') && e.target.value === 'evaluation') location.href = evaluationDepuis();
  // Panneau « sans niveau » (issue #70) : niveau choisi → enregistré, le panneau devient celui de la création
  if (e.target.matches('.bulle select[name=niveau_user]') && e.target.value) {
    api({ action: 'niveau', niveau_user: e.target.value }).then((r) => {
      if (!r.ok) { message = erreur(r); return rendreTout(); }
      niveau = r.niveau;
      return charger();
    });
  }
});
document.querySelector('.groupes-page').addEventListener('click', async (e) => {
  const b = e.target.closest('button, a');
  if (b?.closest('dialog')) return;
  // Visiteur non identifié : tout clic dans le calendrier (ou la liste) → inscription au site, puis retour ici
  if (!connecte() && e.target.closest('#cal, #liste')) {
    e.preventDefault();
    return versInscription(e.target.closest('[data-cours], [data-rejoindre], [data-voir]') ? 'rejoindre un cours' : 'inaugurer un nouveau cours');
  }
  if (b?.dataset.copier) return copier(b);
  if (b?.hasAttribute('data-definir-niveau')) { e.preventDefault(); choixNiveau = true; return rendreMonNiveau(); }
  if (b?.hasAttribute('data-niveau-ok')) {
    if (!$('niveauChoisi').value) return;
    const r = await api({ action: 'niveau', niveau_user: $('niveauChoisi').value });
    if (r.ok) { choixNiveau = false; niveau = r.niveau; await charger(); }
    return;
  }
  if (b?.dataset.niveau) { niveau = b.dataset.niveau; niveauAffiche = true; bulle = null; enAttente = []; ref = premiereDateUtile(); return rendreTout(); }
  if (b?.dataset.type) { type = b.dataset.type; localStorage.setItem('cami-groupes-type', type); bulle = null; enAttente = []; ref = premiereDateUtile(); return rendreTout(); }
  if (b?.dataset.vue) { vue = b.dataset.vue; localStorage.setItem('cami-groupes-affichage', vue); bulle = null; return rendreTout(); }
  if (b?.dataset.pas !== undefined) {
    const p = Number(b.dataset.pas);
    if (p === 0) ref = new Date();
    else if (vue === 'semaine') ref = ajouterJours(ref, 7 * p);
    else ref = new Date(ref.getFullYear(), ref.getMonth() + p, 1, 12);
    bulle = null;
    return rendreTout();
  }
  if (b?.hasAttribute('data-vers-calendrier')) { e.preventDefault(); vue = 'semaine'; localStorage.setItem('cami-groupes-affichage', vue); return rendreTout(); }
  if (b?.dataset.rejoindre) {
    if (!connecte()) return versInscription();
    enAttente = [];
    return ouvrirBulle({ id: Number(b.dataset.rejoindre), etape: 'confirmer' });
  }
  if (b?.dataset.voir) { e.preventDefault(); return ouvrirBulle({ id: Number(b.dataset.voir), etape: 'info' }); }
  if (b?.dataset.confirmer) return confirmer(Number(b.dataset.confirmer));
  if (b?.hasAttribute('data-creer')) return creer();
  if (b?.hasAttribute('data-evaluer')) { location.href = evaluationDepuis(); return; }
  if (b?.hasAttribute('data-fermer')) { bulle = null; enAttente = []; return rendreTout(); }
  if (b?.hasAttribute('data-proposer')) {
    const g = bulle?.id ? groupe(bulle.id) : null;
    return (g?.moi && g.propositions?.length) || (!g?.moi && enAttente.length) ? ouvrirPousser() : ouvrirFenetre();
  }
  if (b?.dataset.inviter) return ouvrirInvitation(Number(b.dataset.inviter));
  if (b?.id === 'lienAPayer') { e.preventDefault(); return ouvrirPaiement(); }
  if (b?.dataset.quitter) { bulle = { id: Number(b.dataset.quitter), etape: 'quitter' }; return rendreTout(); }
  if (b?.dataset.quitterOk) return quitter(Number(b.dataset.quitterOk));
  if (b?.dataset.suite) {
    const r = await api({ action: 'suite', id: Number(b.dataset.id), choix: b.dataset.suite });
    await charger();
    if (!r.ok) $('panier').insertAdjacentHTML('beforeend', `<p class="message">${erreur(r)}</p>`);
    return;
  }
  if (e.target.closest('.bulle')) return;
  // Panneau « sans niveau » (issue #70) : fermé par un clic ailleurs que sur un créneau libre
  if (bulle?.nouveau && sansNiveauUser() && !e.target.closest('.col-jour .dispo:not(.trop-tot)')) { bulle = null; return rendreTout(); }
  // Calendrier
  const c = e.target.closest('[data-cours]');
  if (c) {
    e.preventDefault();
    const g = groupe(Number(c.dataset.cours));
    if (etatCours(g) === 'complet') return;
    enAttente = [];
    return ouvrirBulle({ id: g.id, etape: 'info' });
  }
  const col = e.target.closest('.col-jour');
  if (col && e.target.closest('.dispo:not(.trop-tot)')) {
    const r = col.getBoundingClientRect();
    const sem = col.closest('.semaine');
    const h0 = Number(sem.style.getPropertyValue('--h0'));
    const parMinute = r.height / (Number(sem.style.getPropertyValue('--h1')) - h0);
    const m = h0 + Math.floor((e.clientY - r.top) / parMinute / PAS_CLIC) * PAS_CLIC;
    const debut = `${col.dataset.k} ${deux(Math.floor(m / 60))}:${deux(m % 60)}`;
    if (!heureLibre(debut, etat.duree)) { bulle = null; return rendreTout(); }
    enAttente = [];
    bulle = { nouveau: debut };
    return rendreTout();
  }
  const td = e.target.closest('table.mois td[data-k]');
  if (td) { ref = dateDe(td.dataset.k); vue = 'semaine'; localStorage.setItem('cami-groupes-affichage', vue); bulle = null; return rendreTout(); }
});

// --- Panneau « Vos cours à payer » (D3) : un code par cours ; plusieurs cours : total et code unique (lot) ---

async function ouvrirPaiement() {
  const dus = etat.groupes.filter(aPayer).sort((a, b) => a.debut.localeCompare(b.debut));
  const copier = (c, cls) => `<span class="${cls}">${c}</span><button type="button" class="copier" data-copier="${c}">Copier</button>`;
  let h = dus.map((g) => `<tr><td>${dateLongue(g.debut.slice(0, 10)).replace(/^./, (c) => c.toUpperCase())}, ${horaire(g.debut, g.duree)}<br>
    <span class="gris">Cours à ${effectif(infoType(g.type))} — Niveau ${esc(etat.niveaux[g.niveau] ?? g.niveau).toLowerCase()}</span></td>
    <td class="nb">${copier(g.moi.code, dus.length > 1 ? 'codep' : 'code')}</td><td class="nb">${euros(g.tarif)}</td></tr>`).join('');
  if (dus.length > 1) {
    const r = await api({ action: 'lot', codes: dus.map((g) => g.moi.code) });
    const total = dus.reduce((s, g) => s + Number(g.tarif), 0);
    if (r.ok) h += `<tr class="total"><td>Payer tous ces cours</td><td class="nb">${copier(r.code, 'code')}</td><td class="nb">${euros(total)}</td></tr>`;
  }
  $('tablePaiement').innerHTML = h;
  $('fenetrePaiement').showModal();
}
$('fenetrePaiement').addEventListener('click', (e) => { const b = e.target.closest('button.copier'); if (b) { e.preventDefault(); copier(b); } });

// --- Fenêtre « Inviter… » : adresses (une par ligne), jamais mémorisées ; invitation aux cours collectifs depuis ce cours ---

const invitation = $('fenetreInvitation');
let coursInvitation = null;
function ouvrirInvitation(id) {
  coursInvitation = id;
  invitation.querySelector('form').reset();
  invitation.querySelector('.message').hidden = true;
  invitation.showModal();
  invitation.querySelector('textarea').focus();
}
invitation.querySelector('[data-invitation=renoncer]').addEventListener('click', () => invitation.close());
invitation.querySelector('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const adresses = invitation.querySelector('textarea').value.split(/[\s,;]+/).map((a) => a.trim()).filter(Boolean);
  const m = invitation.querySelector('.message');
  const r = await api({ action: 'inviter', id: coursInvitation, adresses });
  if (!r.ok) {
    m.textContent = r.erreur === 'adresse' ? `Adresse invalide : ${r.adresse}` : r.erreur === 'quota' ? (r.restant > 0 ? `Vous pouvez encore inviter ${r.restant} personne${r.restant > 1 ? 's' : ''} aujourd’hui.` : 'Vous avez atteint les dix invitations du jour.') : r.erreur === 'membre' ? 'Seuls les participants d’un cours à venir peuvent inviter.' : r.erreur === 'trop' ? 'Dix adresses au plus.' : 'Merci d’indiquer au moins une adresse.';
    m.hidden = false;
    return;
  }
  invitation.close();
  window.camiMessage(r.envoyees > 1 ? `${r.envoyees} invitations envoyées.` : 'Invitation envoyée.');
});

initFenetreCompte({ retour: '/cours/groupes/', niveau: true, apresConnexion: () => charger() });
charger();

// Survol d'une heure libre (semaine) : rectangle « de 9:30 à 10:30 » à l'endroit du futur cours
const survol = document.createElement('div');
survol.className = 'bloc survol-heure';
document.querySelector('.groupes-page').addEventListener('mousemove', (e) => {
  const col = e.target.closest('.col-jour');
  if (!col || !e.target.closest('.dispo:not(.trop-tot)') || e.target.closest('.bloc:not(.survol-heure), .bulle') || bulle?.nouveau) { survol.remove(); return; }
  const r = col.getBoundingClientRect();
  const sem = col.closest('.semaine');
  const h0 = Number(sem.style.getPropertyValue('--h0'));
  const parMinute = r.height / (Number(sem.style.getPropertyValue('--h1')) - h0);
  const m = h0 + Math.floor((e.clientY - r.top) / parMinute / PAS_CLIC) * PAS_CLIC;
  const debut = `${col.dataset.k} ${deux(Math.floor(m / 60))}:${deux(m % 60)}`;
  if (!heureLibre(debut, etat.duree)) { survol.remove(); return; }
  survol.style.setProperty('--debut', m);
  survol.style.setProperty('--duree', etat.duree);
  survol.textContent = horaire(debut, etat.duree);
  if (survol.parentNode !== col) col.append(survol);
});
document.querySelector('.groupes-page').addEventListener('mouseleave', () => survol.remove());
