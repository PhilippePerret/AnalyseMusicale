// Résultats de l'évaluation du niveau (localStorage « cami-evaluation ») : { lecture: {…}, theorie: {…} }.
export const NOMS_NIVEAUX = { padawan: 'padawan', debutant: 'débutant', intermediaire: 'intermédiaire', avance: 'avancé' };

export function lireResultats() {
  try { return JSON.parse(localStorage.getItem('cami-evaluation') || '{}'); } catch { return {}; }
}
export function enregistrerResultat(test, resultat) {
  const r = lireResultats();
  r[test] = { ...resultat, le: new Date().toISOString() };
  try { localStorage.setItem('cami-evaluation', JSON.stringify(r)); } catch {}
  envoyerResultats();
}
// Résultats enregistrés sur le compte du visiteur identifié (aussi repris par Base.astro à chaque page : évaluation passée avant l'identification)
export function envoyerResultats() {
  const r = lireResultats();
  if (!r.lecture && !r.theorie) return;
  fetch('/api/evaluation.php', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Cami': '1' }, body: JSON.stringify({ resultats: r }) })
    .then((rep) => { if (rep.ok) try { localStorage.setItem('cami-evaluation-envoye', JSON.stringify(r)); } catch {} })
    .catch(() => {});
}
// Page /evaluation/ (avec le retour demandé, transmis tel quel)
export function lienEvaluation() {
  const retour = new URLSearchParams(location.search).get('retour');
  return '/evaluation/' + (retour && /^\/(?!\/)/.test(retour) ? '?retour=' + encodeURIComponent(retour) : '');
}
// « Arrêter l'évaluation » : retour à la page d'origine (?retour=), sinon à l'accueil
export function lienArreter() {
  const retour = new URLSearchParams(location.search).get('retour');
  const lien = document.querySelector('.annuler a.bouton');
  if (lien && retour && /^\/(?!\/)/.test(retour)) lien.href = retour;
}
