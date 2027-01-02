// Résultats de l'évaluation du niveau (localStorage « cami-evaluation ») : { lecture: {…}, theorie: {…} }.
export const NOMS_NIVEAUX = { padawan: 'padawan', debutant: 'débutant', intermediaire: 'intermédiaire', avance: 'avancé' };

export function lireResultats() {
  try { return JSON.parse(localStorage.getItem('cami-evaluation') || '{}'); } catch { return {}; }
}
// Envoi en cours (window.camiEnvoiEvaluation) : attendu avant de quitter la page (niveau du compte fixé, issue #67)
export function enregistrerResultat(test, resultat) {
  const r = lireResultats();
  r[test] = { ...resultat, le: new Date().toISOString() };
  try { localStorage.setItem('cami-evaluation', JSON.stringify(r)); } catch {}
  window.camiEnvoiEvaluation = envoyerResultats();
}
// Résultats enregistrés sur le compte du visiteur identifié (aussi repris par Base.astro à chaque page : évaluation passée avant l'identification)
export function envoyerResultats() {
  const r = lireResultats();
  if (!r.lecture && !r.theorie) return Promise.resolve();
  return fetch('/api/evaluation.php', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Cami': '1' }, body: JSON.stringify({ resultats: r }) })
    .then((rep) => { if (rep.ok) try { localStorage.setItem('cami-evaluation-envoye', JSON.stringify(r)); } catch {} })
    .catch(() => {});
}
// Page /evaluation/ (avec le retour demandé, transmis tel quel)
export function lienEvaluation() {
  const retour = new URLSearchParams(location.search).get('retour');
  return '/evaluation/' + (retour && /^\/(?![\/\\])[^\\]*$/.test(retour) ? '?retour=' + encodeURIComponent(retour) : '');
}
// Fin d'un test (issue #67) : premier bouton = l'autre test s'il n'a pas été passé (retour transmis) ;
// sinon retour à la page d'origine (?retour=) ; sinon null (seul « Revenir à l'évaluation »).
// textes : {evaluerLecture, evaluerTheorie, coursCollectif, coursCollectifs, profil, origine}
export function suiteEvaluation(test, resultats, retour, textes) {
  const sur = retour && /^\/(?![\/\\])[^\\]*$/.test(retour) ? retour : '';
  const autre = test === 'lecture' ? 'theorie' : 'lecture';
  if (!resultats[autre]) {
    return { href: `/evaluation/${autre}/` + (sur ? '?retour=' + encodeURIComponent(sur) : ''), texte: autre === 'lecture' ? textes.evaluerLecture : textes.evaluerTheorie };
  }
  if (!sur) return null;
  const texte = sur.startsWith('/cours/groupes/') ? (/[?&](nouveau|cours)=/.test(sur) ? textes.coursCollectif : textes.coursCollectifs)
    : sur.startsWith('/profil/') ? textes.profil : textes.origine;
  return { href: sur, texte };
}
// Bouton « suite » de l'écran de fin (lien #suite) : réglé d'après les résultats ; l'envoi des résultats est attendu avant de partir
export function reglerSuite(test, textes) {
  const lien = document.getElementById('suite');
  const s = suiteEvaluation(test, lireResultats(), new URLSearchParams(location.search).get('retour'), textes);
  lien.hidden = !s;
  if (!s) return;
  lien.href = s.href;
  lien.textContent = s.texte;
  lien.onclick = async (e) => {
    e.preventDefault();
    try { await window.camiEnvoiEvaluation; } catch {}
    location.href = s.href;
  };
}

// « Arrêter l'évaluation » : retour à la page d'origine (?retour=), sinon à l'accueil
export function lienArreter() {
  const retour = new URLSearchParams(location.search).get('retour');
  const lien = document.querySelector('.annuler a.bouton');
  if (lien && retour && /^\/(?![\/\\])[^\\]*$/.test(retour)) lien.href = retour;
}
