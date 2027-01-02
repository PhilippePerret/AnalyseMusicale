// Test de lecture (/evaluation/lecture/) : départ (A2), décompte 3-2-1 (B2), 15 notes (C1, réponses C5, D3),
// victoire (E1 : temps en toutes lettres, niveau) ou échec à la troisième erreur (F1).
// Temps compté : du début de la première note au dernier clic, sans les pauses d'affichage des réponses.
import { tirerNote, reponses, svgPortee, duree, niveauLecture } from './portee.js';
import { NOMS_NIVEAUX, enregistrerResultat, lienEvaluation, lienArreter, reglerSuite } from './resultats.js';
lienArreter();

const NB_NOTES = 15, ERREURS_MAX = 3, PAUSE = 700, PAUSE_ERREUR = 4000;   // pauses hors du temps compté
const $ = (id) => document.getElementById(id);
const R = JSON.parse($('test').dataset.reglages);
const ecrans = ['depart', 'decompte', 'question', 'victoire', 'echec'];
const montrer = (e) => ecrans.forEach((x) => { $(x).hidden = x !== e; });
const pastille = () => { $('nbErreurs').textContent = erreurs; $('nbErreurs').hidden = !erreurs; };

let numero = 0, erreurs = 0, points = 0, note = null, bonne = '', debut = 0, cumul = 0, minuterie = null;

const ecoule = () => cumul + (debut ? (performance.now() - debut) / 1000 : 0);
const chrono = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')},${Math.floor((t * 10) % 10)}`;
function demarrer() { debut = performance.now(); minuterie ??= setInterval(() => { $('chrono').textContent = chrono(ecoule()); }, 100); }
function arreter() { cumul = ecoule(); debut = 0; }

$('porteeVide').innerHTML = svgPortee({ cle: 'sol', armure: 0, p: null });
$('revenir').href = lienEvaluation();

function decompte() {
  montrer('decompte');
  const cercle = document.querySelector('.anneau circle.plein'), chiffre = document.querySelector('.anneau span');
  let n = 3;
  cercle.style.transition = 'none'; cercle.style.strokeDashoffset = '0';
  const pas = () => {
    if (n === 0) return commencer();
    chiffre.textContent = n;
    cercle.style.transition = 'none'; cercle.style.strokeDashoffset = '0';
    requestAnimationFrame(() => requestAnimationFrame(() => { cercle.style.transition = ''; cercle.style.strokeDashoffset = '440'; }));
    n--;
    setTimeout(pas, 1000);
  };
  pas();
}

function commencer() {
  numero = 0; erreurs = 0; points = 0; cumul = 0;
  pastille();
  montrer('question');
  suivante();
}

function suivante() {
  numero++;
  note = tirerNote({ armureMax: R.armureMax, alterations: R.alterations });
  const r = reponses(note);
  bonne = r.bonne;
  $('numero').textContent = `${R.note} ${numero} / ${NB_NOTES}`;
  $('avancee').style.width = `${((numero - 1) / NB_NOTES) * 100}%`;
  $('portee').innerHTML = svgPortee(note);
  $('choix').classList.remove('attente');
  $('choix').innerHTML = r.choix.map((c) => `<button type="button">${c}</button>`).join('');
  demarrer();
}

$('choix').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || $('choix').classList.contains('attente')) return;
  arreter();
  $('choix').classList.add('attente');
  const juste = b.textContent === bonne;
  if (juste) points++; else { points--; erreurs++; b.classList.add('faux'); pastille(); }
  [...$('choix').children].find((x) => x.textContent === bonne)?.classList.add('bon');
  setTimeout(() => {
    if (erreurs >= ERREURS_MAX) return montrer('echec');
    if (numero >= NB_NOTES) return fin();
    suivante();
  }, juste ? PAUSE : PAUSE_ERREUR);
});

function fin() {
  const t = cumul;
  const niveau = niveauLecture(t, R.seuils);
  enregistrerResultat('lecture', { niveau, secondes: t, points });
  $('avancee').style.width = '100%';
  $('temps').textContent = `${R.resultat} ${duree(t)}`;
  $('bande').textContent = `${R.votreNiveau} ${NOMS_NIVEAUX[niveau]}`;
  $('bande').classList.toggle('mauvais', niveau === 'padawan');
  reglerSuite('lecture', R.suite);
  montrer('victoire');
}

$('commencer').addEventListener('click', decompte);
// Site local (essais automatiques) : bonne réponse de la note affichée
if (import.meta.env.DEV) window.camiBonneReponse = () => bonne;
$('recommencer').addEventListener('click', decompte);
$('recommencerAussitot').addEventListener('click', decompte);
