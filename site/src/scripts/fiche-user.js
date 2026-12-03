// Fiche flottante d'un user (administrateur) : ouverte par un clic sur un nom
// (<a class="nom-user" data-fiche-email="…"> ou data-fiche-eleve="<id student>"), bouton « Éditer » :
// formulaire unique des données d'un user. API : /api/fiche.php.
// Après enregistrement : évènement « fiche-user » sur document (detail : user), pour actualiser la page.

const NOTES_MAX = 1000;
const ERREURS = {
  email: 'Adresse e-mail invalide.',
  email_pris: 'Cette adresse appartient déjà à un autre compte.',
  phone: 'Numéro de téléphone invalide.',
  sms: 'Les alertes par SMS demandent un numéro de téléphone.',
  notes: `Notes : ${NOTES_MAX} caractères au plus.`,
  admin: 'Session expirée : identifiez-vous de nouveau.',
};
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// « 2026-11-12 10:00:00 » → « 12 novembre 2026 »
const dateFr = (d) => (d ? `${Number(d.slice(8, 10)) === 1 ? '1er' : Number(d.slice(8, 10))} ${MOIS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '');
// Marques genrées [masculin|féminin]
const g = (texte, genre) => texte.replace(/\[([^[\]|]*)\|([^[\]|]*)\]/g, (_, m, f) => (genre === 'F' ? f : m));

const dialog = document.createElement('dialog');
dialog.className = 'fiche-user';
dialog.innerHTML = `
  <div class="vue">
    <div class="entete"><span class="nom"></span><a href="#" class="editer">Éditer</a></div>
    <div class="coord"></div>
    <div class="badges"></div>
    <div class="bloc-notes"></div>
    <div class="dates"></div>
    <div class="boutons"><span></span><button type="button" class="bouton fermer">Fermer</button></div>
  </div>
  <form hidden>
    <h3></h3>
    <fieldset><legend>Identité</legend>
      <div class="ligne"><label>Adresse e-mail <input type="email" name="email" required maxlength="200" size="30"></label></div>
      <div class="ligne"><label>Prénom <input type="text" name="prenom" maxlength="60" size="12"></label><label>Nom <input type="text" name="nom" maxlength="60" size="14"></label></div>
      <div class="ligne"><label>Pseudo <input type="text" name="pseudo" maxlength="60" size="14"></label>
        <label>en tant que <select name="genre"><option value="F">une femme</option><option value="H">un homme</option><option value="N">non précisé</option></select></label></div>
      <label class="notes-champ">Notes <textarea name="notes" rows="3" maxlength="${NOTES_MAX}"></textarea></label>
      <div class="compteur"></div>
    </fieldset>
    <fieldset><legend>SMS</legend>
      <div class="ligne"><label>Téléphone <input type="tel" name="phone" maxlength="30"></label>
        <label class="case-sms"><input type="checkbox" name="sms"> alertes par SMS</label></div>
    </fieldset>
    <fieldset><legend>Jeudis de l’analyse</legend>
      <div class="ligne"><label><input type="checkbox" name="avertir"> à avertir des prochains jeudis</label>
        <label><input type="checkbox" name="auditeur"> <span class="libelle-auditeur"></span></label></div>
    </fieldset>
    <fieldset class="cours"><legend>Cours</legend>
      <div class="ligne"><label>Élève <select name="actif"><option value="1">actif</option><option value="0">inactif</option></select></label></div>
    </fieldset>
    <p class="message" hidden></p>
    <div class="boutons"><button type="button" class="bouton annuler">Annuler</button><button class="bouton">Enregistrer</button></div>
  </form>`;
document.body.append(dialog);

const vue = dialog.querySelector('.vue');
const form = dialog.querySelector('form');
let user = null;

// « Prénom Nom », sinon pseudo, sinon adresse
const identite = (u) => [u.prenom, u.nom].filter(Boolean).join(' ');
const nomAffiche = (u) => identite(u) || u.pseudo || u.email;

function rendreVue() {
  const u = user;
  const genre = u.genre;
  // « Marie Dupont (Zaza) » : pseudo à côté du prénom et du nom
  vue.querySelector('.nom').innerHTML = esc(nomAffiche(u)) + (identite(u) && u.pseudo ? `<span class="pseudo">(${esc(u.pseudo)})</span>` : '');
  vue.querySelector('.coord').innerHTML = [(identite(u) || u.pseudo) && u.email, u.phone].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join('');
  const badges = [];
  if (u.confirme) badges.push(['bleu', g('Inscrit[|e]', genre)]);
  else if (u.source === 'main') badges.push(['orange', g('Ajouté[|e]', genre)]);
  else badges.push(['gris', 'Inscription non confirmée']);
  if (u.eleve) badges.push(u.eleve.actif ? ['plein', g('Élève acti[f|ve]', genre)] : ['gris', g('Élève inacti[f|ve]', genre)]);
  if (u.sms) badges.push(['orange', 'Alertes SMS']);
  if (u.avertir) badges.push(['bleu', g('Averti[|e] des jeudis', genre)]);
  if (u.auditeur) badges.push(['bleu', g('Audit[eur|rice] libre', genre)]);
  vue.querySelector('.badges').innerHTML = badges.map(([c, t]) => `<span class="badge ${c}">${esc(t)}</span>`).join('');
  const notes = vue.querySelector('.bloc-notes');
  notes.textContent = u.notes;
  notes.hidden = !u.notes;
  vue.querySelector('.dates').textContent = [
    u.cree_le && `${g(u.source === 'main' ? 'Ajouté[|e]' : 'Inscrit[|e]', genre)} le ${dateFr(u.cree_le)}`,
    u.vu_le && `vu[|e] le ${dateFr(u.vu_le)}`,
  ].filter(Boolean).map((t) => g(t, genre)).join(' — ');
}

function majCompteur() {
  const n = form.elements.notes.value.length;
  const c = form.querySelector('.compteur');
  c.textContent = `${n} / ${NOTES_MAX}`;
  c.classList.toggle('trop', n > NOTES_MAX);
}
function majSms() {
  const sansNumero = !form.elements.phone.value.trim();
  form.elements.sms.disabled = sansNumero;
  if (sansNumero) form.elements.sms.checked = false;
  form.querySelector('.case-sms').classList.toggle('desactive', sansNumero);
}
function majGenre() {
  form.querySelector('.libelle-auditeur').textContent = g('audit[eur|rice] libre', form.elements.genre.value);
}

function message(texte) {
  const m = form.querySelector('.message');
  m.textContent = texte;
  m.hidden = !texte;
}

function editer() {
  const u = user;
  const el = form.elements;
  form.querySelector('h3').textContent = `Éditer ${nomAffiche(u)}`;
  el.email.value = u.email;
  el.prenom.value = u.prenom;
  el.nom.value = u.nom;
  el.pseudo.value = u.pseudo;
  el.genre.value = u.genre;
  el.notes.value = u.notes;
  el.phone.value = u.phone;
  el.sms.checked = u.sms;
  el.avertir.checked = u.avertir;
  el.auditeur.checked = u.auditeur;
  form.querySelector('fieldset.cours').hidden = !u.eleve;
  if (u.eleve) el.actif.value = u.eleve.actif ? '1' : '0';
  majCompteur();
  majSms();
  majGenre();
  message('');
  vue.hidden = true;
  form.hidden = false;
  el.email.focus();
}

function afficherVue() {
  rendreVue();
  form.hidden = true;
  vue.hidden = false;
}

// cle : {email} ou {eleve} ; editer : ouverture directe du formulaire
export async function ouvrirFiche(cle, { editer: enEdition = false } = {}) {
  const params = new URLSearchParams(cle.eleve ? { eleve: cle.eleve } : { email: cle.email });
  const rep = await fetch(`/api/fiche.php?${params}`, { credentials: 'same-origin' });
  const r = await rep.json().catch(() => ({ ok: false }));
  if (!r.ok) return;
  user = r.user;
  afficherVue();
  if (enEdition) editer();
  if (!dialog.open) dialog.showModal();
}

form.elements.notes.addEventListener('input', majCompteur);
form.elements.phone.addEventListener('input', majSms);
form.elements.genre.addEventListener('change', majGenre);
dialog.addEventListener('cancel', (e) => e.preventDefault());
vue.querySelector('.fermer').addEventListener('click', () => dialog.close());
vue.querySelector('.editer').addEventListener('click', (e) => { e.preventDefault(); editer(); });
form.querySelector('.annuler').addEventListener('click', afficherVue);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const el = form.elements;
  const donnees = {
    action: 'enregistrer', id: user.id, email: el.email.value, prenom: el.prenom.value, nom: el.nom.value, pseudo: el.pseudo.value, genre: el.genre.value,
    notes: el.notes.value, phone: el.phone.value, sms: el.sms.checked, avertir: el.avertir.checked, auditeur: el.auditeur.checked,
  };
  if (user.eleve) donnees.actif = el.actif.value === '1';
  const rep = await fetch('/api/fiche.php', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Cami': '1' }, body: JSON.stringify(donnees),
  });
  const r = await rep.json().catch(() => ({ ok: false, erreur: 'serveur' }));
  if (!r.ok) return message(ERREURS[r.erreur] || 'Enregistrement impossible.');
  user = r.user;
  afficherVue();
  document.dispatchEvent(new CustomEvent('fiche-user', { detail: user }));
});

// Clic sur un nom : ouverture de la fiche (sans autre effet sur la page)
document.addEventListener('click', (e) => {
  const a = e.target.closest('a.nom-user');
  if (!a) return;
  e.preventDefault();
  e.stopPropagation();
  ouvrirFiche(a.dataset.ficheEleve ? { eleve: a.dataset.ficheEleve } : { email: a.dataset.ficheEmail });
}, true);
