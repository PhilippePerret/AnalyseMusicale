// Quiz des connaissances théoriques (/evaluation/theorie/) : 20 questions du stock au hasard (toutes s'il y en a moins),
// réponses mélangées, « Vous ne savez pas. » en dernier. Bonne réponse +1, mauvaise −1, « Vous ne savez pas. » 0.
import { NOMS_NIVEAUX, enregistrerResultat, lienEvaluation } from './resultats.js';

const NB_QUESTIONS = 20;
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

const questions = melange(JSON.parse($('test').dataset.stock)).slice(0, NB_QUESTIONS);
let i = -1, points = 0;
$('revenir').href = lienEvaluation();

function suivante() {
  i++;
  if (i >= questions.length) return fin();
  const q = questions[i];
  $('numero').textContent = `${R.question} ${i + 1} / ${questions.length}`;
  $('avancee').style.width = `${(i / questions.length) * 100}%`;
  $('enonce').textContent = q.question;
  $('image').hidden = !q.image;
  if (q.image) $('image').src = q.image; else $('image').removeAttribute('src');
  const choix = [...melange([q.bonne, ...q.autres]).map((c) => [c, c === q.bonne ? 1 : -1]), [R.neSaitPas, 0]];
  $('choix').innerHTML = choix.map(([c, v]) => `<button type="button" data-valeur="${v}">${esc(c)}</button>`).join('');
}

$('choix').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  points += Number(b.dataset.valeur);
  suivante();
});

function fin() {
  const niveau = niveauTheorie(points, R.seuils);
  enregistrerResultat('theorie', { niveau, points, sur: questions.length });
  $('avancee').style.width = '100%';
  $('points').textContent = `${R.resultat} ${points} / ${questions.length}`;
  $('bande').textContent = `${R.votreNiveau} ${NOMS_NIVEAUX[niveau]}`;
  $('bande').classList.toggle('mauvais', niveau === 'padawan');
  $('question').hidden = true;
  $('victoire').hidden = false;
}

if (questions.length) suivante();
