// Quiz des connaissances théoriques (/evaluation/theorie/) : 20 questions du stock au hasard (toutes s'il y en a moins),
// réponses mélangées, une par ligne, « Vous ne savez pas » en dernier ; un clic sur une réponse y répond.
// Bonne réponse +1, mauvaise −1, « Vous ne savez pas » 0. Jauge : segment vert (bonne), rouge (mauvaise), gris (ne sait pas) ;
// note sur 20 (arrondie) au fur et à mesure. Temps limité par question (R.duree secondes) : sans réponse, neutre (0) et question suivante.
import { NOMS_NIVEAUX, enregistrerResultat, lienEvaluation, lienArreter, reglerSuite } from './resultats.js';
lienArreter();

const NB_QUESTIONS = 20, SUR = 20;
const $ = (id) => document.getElementById(id);
const R = JSON.parse($('test').dataset.reglages);
const melange = (t) => { t = [...t]; for (let i = t.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [t[i], t[j]] = [t[j], t[i]]; } return t; };
// Textes des questions (fichier de Philippe) : HTML accepté (<sup>e</sup>…), ^xxx^ → exposant (comme ailleurs sur le site)
const html = (s) => String(s).replace(/\^([^\^\s]+)\^/g, '<sup>$1</sup>');

export function niveauTheorie(points, seuils) {
  if (points >= seuils.avance) return 'avance';
  if (points >= seuils.intermediaire) return 'intermediaire';
  if (points >= seuils.debutant) return 'debutant';
  return 'padawan';
}
// Note sur 20, arrondie (jamais négative), d'après les points et le nombre de questions du quiz
export const noteSur20 = (points, nb) => Math.max(0, Math.round((points * SUR) / nb));

let questions = melange(JSON.parse($('test').dataset.stock)).slice(0, NB_QUESTIONS);
let i = -1, points = 0, minuteur = null;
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
  $('enonce').innerHTML = html(q.question);
  // Image : { url, largeur } (largeur en pixels : SVG agrandi, même échelle pour tous)
  $('image').hidden = !q.image;
  if (q.image) { $('image').src = q.image.url; $('image').style.width = q.image.largeur ? `${q.image.largeur}px` : ''; }
  else $('image').removeAttribute('src');
  const choix = [...melange([q.bonne, ...q.autres]).map((c) => [c, c === q.bonne ? 1 : -1]), [R.neSaitPas, 0]];
  $('choix').innerHTML = choix.map(([c, v]) => `<li><button type="button" data-valeur="${v}">${html(c)}</button></li>`).join('');
  demarrerMinuteur();
}

// Temps restant de la question (secondes entières) ; à zéro : question neutre, suivante
function demarrerMinuteur() {
  clearInterval(minuteur);
  const limite = performance.now() + R.duree * 1000;
  const afficher = () => {
    const reste = Math.max(0, Math.ceil((limite - performance.now()) / 1000));
    $('tempsRestant').textContent = `${R.temps} ${reste} s`;
    if (reste === 0) repondre(0);
  };
  afficher();
  minuteur = setInterval(afficher, 100);
}

function repondre(v) {
  clearInterval(minuteur);
  points += v;
  $('jauge').children[i].className = v > 0 ? 'bon' : v < 0 ? 'faux' : 'neutre';
  suivante();
}

$('choix').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  repondre(Number(b.dataset.valeur));
});

function fin() {
  clearInterval(minuteur);
  const niveau = niveauTheorie(points, R.seuils);
  enregistrerResultat('theorie', { niveau, points, sur: questions.length });
  $('points').textContent = `${R.resultat} ${noteSur20(points, questions.length)} / ${SUR}`;
  $('bande').textContent = `${R.votreNiveau} ${NOMS_NIVEAUX[niveau]}`;
  $('bande').classList.toggle('mauvais', niveau === 'padawan');
  $('question').hidden = true;
  reglerSuite('theorie', R.suite);
  $('victoire').hidden = false;
}

$('commencer').addEventListener('click', commencer);
// « Recommencer tout de suite » : nouveau tirage de questions, quiz repris aussitôt
$('recommencerAussitot').addEventListener('click', () => {
  questions = melange(JSON.parse($('test').dataset.stock)).slice(0, NB_QUESTIONS);
  i = -1; points = 0;
  $('victoire').hidden = true;
  commencer();
});
