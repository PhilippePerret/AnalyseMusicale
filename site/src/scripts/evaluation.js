// Page /evaluation/ : résultat de chaque test (enregistré à la fin du test) affiché dans son cadre
// (bande au bas du cadre, couleur du niveau : « Votre niveau : avancé »).
// localStorage « cami-evaluation » : { lecture: { niveau }, theorie: { niveau } } ; niveau : debutant | intermediaire | avance.
// Paramètre ?retour=/chemin/ transmis aux tests (retour à la page d'origine une fois l'évaluation passée).
const NOMS = { padawan: 'padawan', debutant: 'débutant', intermediaire: 'intermédiaire', avance: 'avancé' };
// Résultats lus après la vérification de leur propriétaire (Base.astro : jamais ceux d'un autre compte)
await window.camiEvaluationPrete;
let resultats = {};
try { resultats = JSON.parse(localStorage.getItem('cami-evaluation') || '{}'); } catch {}
const retour = new URLSearchParams(location.search).get('retour');
document.querySelectorAll('.evaluation-page a[data-test]').forEach((a) => {
  if (retour && /^\/(?![\/\\])[^\\]*$/.test(retour)) a.href += '?retour=' + encodeURIComponent(retour);
  const r = resultats[a.dataset.test];
  if (!r || !NOMS[r.niveau]) return;
  const bloc = a.querySelector('.resultat');
  bloc.querySelector('.niveau').textContent = NOMS[r.niveau];
  bloc.dataset.niveau = r.niveau;
  bloc.hidden = false;
  a.classList.add('avec-resultat');
});
// « Annuler l'évaluation » : seulement une fois un test passé
// « Arrêter l'évaluation » : retour à la page d'origine
const arreter = document.querySelector('.evaluation-page .annuler');
if (retour && /^\/(?![\/\\])[^\\]*$/.test(retour) && arreter.querySelector) arreter.querySelector('a').href = retour;
arreter.hidden = !document.querySelector('.evaluation-page a.avec-resultat');
// « < Retour » vers la page d'origine, dès l'arrivée (issue #66)
const lienRetour = document.querySelector('.evaluation-page .retour-origine');
if (retour && /^\/(?![\/\\])[^\\]*$/.test(retour)) { lienRetour.querySelector('a').href = retour; lienRetour.hidden = false; }
