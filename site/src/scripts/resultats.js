// Résultats de l'évaluation du niveau (localStorage « cami-evaluation ») : { lecture: {…}, theorie: {…} }.
export const NOMS_NIVEAUX = { padawan: 'padawan', debutant: 'débutant', intermediaire: 'intermédiaire', avance: 'avancé' };

export function lireResultats() {
  try { return JSON.parse(localStorage.getItem('cami-evaluation') || '{}'); } catch { return {}; }
}
export function enregistrerResultat(test, resultat) {
  const r = lireResultats();
  r[test] = { ...resultat, le: new Date().toISOString() };
  try { localStorage.setItem('cami-evaluation', JSON.stringify(r)); } catch {}
}
// Page /evaluation/ (avec le retour demandé, transmis tel quel)
export function lienEvaluation() {
  const retour = new URLSearchParams(location.search).get('retour');
  return '/evaluation/' + (retour && /^\/(?!\/)/.test(retour) ? '?retour=' + encodeURIComponent(retour) : '');
}
