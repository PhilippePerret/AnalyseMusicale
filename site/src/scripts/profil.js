// Page /profil/ : lecture et enregistrement du profil (api/profil.php) ; mot de passe changé avec le profil ;
// messages dans la bande des messages généraux (window.camiMessage, Base.astro).
const $ = (id) => document.getElementById(id);
const form = $('formProfil');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ERREURS = {
  genre: 'Merci d’indiquer pour qui sont les messages.',
  telephone: 'Merci d’indiquer un numéro de téléphone pour les alertes par SMS.',
  email: 'Adresse e-mail invalide.',
  existe: 'Cette adresse est déjà celle d’un autre compte.',
  mdp_actuel: 'Mot de passe actuel incorrect.',
  mdp: 'Merci d’indiquer le nouveau mot de passe.',
};

async function api(donnees) {
  const rep = await fetch('/api/profil.php', donnees
    ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Cami': '1' }, body: JSON.stringify(donnees) }
    : { credentials: 'same-origin' });
  try { return await rep.json(); } catch { return { ok: false }; }
}

function auditeur() { $('auditeur').textContent = `Vous comptez venir en ${form.elements.genre.value === 'F' ? 'auditrice' : 'auditeur'} libre`; }

function remplir(p, niveaux) {
  if (niveaux) $('niveau').innerHTML = '<option value="">—</option>' + Object.entries(niveaux).map(([n, nom]) => `<option value="${n}">${nom}</option>`).join('');
  for (const c of ['pseudo', 'prenom', 'nom', 'genre', 'email', 'niveau', 'phone']) form.elements[c].value = p[c] ?? '';
  for (const c of ['avertir', 'auditeur', 'sms']) form.elements[c].checked = !!p[c];
  form.querySelectorAll('input[name=alerte]').forEach((c) => { c.checked = (p.alertes ?? []).includes(c.value); });
  // Niveau déjà estimé : « Estimez à nouveau… » ; sinon « Estimez votre niveau » (issue #59)
  $('lienEvaluation').textContent = p.niveau ? 'Estimez à nouveau votre niveau d’analyste' : 'Estimez votre niveau';
  $('emailAttente').hidden = !p.email_attente;
  $('emailAttente').innerHTML = p.email_attente ? `Nouvelle adresse <strong>${esc(p.email_attente)}</strong> en attente de confirmation (lien du mail envoyé à cette adresse).` : '';
  auditeur();
}

function erreur(texte) {
  const m = form.querySelector('.message');
  m.textContent = texte;
  m.hidden = !texte;
}

const r = await api();
$('chargement').hidden = true;
if (!r.ok) location.href = '/jeudis-analyse/?compte=connexion&retour=' + encodeURIComponent('/profil/');
else {
  remplir(r.profil, r.niveaux);
  // User ayant des cours : « → Voir vos cours », calendrier réglé sur le niveau (et l'effectif) de ses cours (issue #60)
  if (r.cours) {
    $('voirCours').querySelector('a').href = r.cours.niveau ? `/cours/groupes/?niveau=${encodeURIComponent(r.cours.niveau)}&type=${encodeURIComponent(r.cours.type)}` : '/cours/student/';
    $('voirCours').hidden = false;
  }
  form.hidden = false;
}

form.elements.genre.addEventListener('change', auditeur);
$('changerMdp').addEventListener('click', (e) => { e.preventDefault(); $('blocMdp').hidden = false; form.elements.actuel.focus(); });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  erreur('');
  const f = form.elements;
  if (!$('blocMdp').hidden && (f.actuel.value || f.nouveau.value)) {
    const m = await api({ action: 'mdp', actuel: f.actuel.value, nouveau: f.nouveau.value });
    if (!m.ok) return erreur(ERREURS[m.erreur] || 'Enregistrement impossible.');
    f.actuel.value = ''; f.nouveau.value = ''; $('blocMdp').hidden = true;
  }
  const s = await api({
    action: 'enregistrer', pseudo: f.pseudo.value, prenom: f.prenom.value, nom: f.nom.value, genre: f.genre.value, email: f.email.value,
    niveau: f.niveau.value, avertir: f.avertir.checked, auditeur: f.auditeur.checked, sms: f.sms.checked, phone: f.phone.value,
    alertes: [...form.querySelectorAll('input[name=alerte]:checked')].map((c) => c.value),
  });
  if (!s.ok) return erreur(ERREURS[s.erreur] || 'Enregistrement impossible.');
  remplir(s.profil);
  window.camiMessage(s.mail
    ? `Profil enregistré. Un mail vient d’être envoyé à <strong>${esc(s.profil.email_attente)}</strong> : cliquez sur le lien qu’il contient pour confirmer votre nouvelle adresse.`
    : 'Profil enregistré.');
});
