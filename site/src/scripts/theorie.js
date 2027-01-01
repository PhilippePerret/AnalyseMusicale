// Quiz des connaissances théoriques (/evaluation/theorie/) : 20 questions du stock au hasard (toutes s'il y en a moins),
// réponses mélangées, une par ligne, lettre à cocher (A, B, C…), « Vous ne savez pas » en dernier, puis « Valider ».
// Bonne réponse +1, mauvaise −1, « Vous ne savez pas » 0. Jauge : segment vert (bonne), rouge (mauvaise), gris (ne sait pas) ;
// note sur 20 (arrondie) au fur et à mesure.
import { NOMS_NIVEAUX, enregistrerResultat, lienEvaluation } from './resultats.js';

const NB_QUESTIONS = 20, SUR = 20;
const LETTRES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const $ = (id) => document.getElementById(id);
const R = JSON.parse($('test').dataset.reglages);
const melange = (t) => { t = [...t]; for (let i = t.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [t[i], t[j]] = [t[j], t[i]]; } return t; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function niveauTheorie(points, seuils) {
  if (points >= seuils.avance) return 'avance';
  if (points >= seuils.intermediaire) return 'intermediaire';
  if (points >= seuils.debutant) return 'debutant';
  return 'padawan';
}
// Note sur 20, arrondie (jamais négative), d'après les points et le nombre de questions du quiz
export const noteSur20 = (points, nb) => Math.max(0, Math.round((points * SUR) / nb));

const questions = melange(JSON.parse($('test').dataset.stock)).slice(0, NB_QUESTIONS);
let i = -1, points = 0;
$('revenir').href = lienEvaluation();

function commencer() {
  $('depart').hidden = true;
  $('question').hidden = false;
  $('jauge').innerHTML = questions.map(() => '<i></i>').join('');
  suivante();
}

function suivante() {
  i++;
  if (i >= questions.length) return fin();
  const q = questions[i];
  $('numero').textContent = `${R.question} ${i + 1} / ${questions.length}`;
  $('noteCourante').textContent = `${R.note} ${noteSur20(points, questions.length)} / ${SUR}`;
  $('enonce').textContent = q.question;
  $('image').hidden = !q.image;
  if (q.image) $('image').src = q.image; else $('image').removeAttribute('src');
  const choix = [...melange([q.bonne, ...q.autres]).map((c) => [c, c === q.bonne ? 1 : -1]), [R.neSaitPas, 0]];
  $('choix').innerHTML = choix.map(([c, v], k) =>
    `<li><label><input type="radio" name="reponse" value="${v}"><span class="lettre">${LETTRES[k]}</span><span class="texte">${esc(c)}</span></label></li>`).join('');
  $('valider').disabled = true;
}

$('choix').addEventListener('change', () => { $('valider').disabled = false; });
$('valider').addEventListener('click', () => {
  const coche = $('choix').querySelector('input:checked');
  if (!coche) return;
  const v = Number(coche.value);
  points += v;
  $('jauge').children[i].className = v > 0 ? 'bon' : v < 0 ? 'faux' : 'neutre';
  suivante();
});

function fin() {
  const niveau = niveauTheorie(points, R.seuils);
  enregistrerResultat('theorie', { niveau, points, sur: questions.length });
  $('points').textContent = `${R.resultat} ${noteSur20(points, questions.length)} / ${SUR}`;
  $('bande').textContent = `${R.votreNiveau} ${NOMS_NIVEAUX[niveau]}`;
  $('bande').classList.toggle('mauvais', niveau === 'padawan');
  $('question').hidden = true;
  $('victoire').hidden = false;
}

$('commencer').addEventListener('click', commencer);
