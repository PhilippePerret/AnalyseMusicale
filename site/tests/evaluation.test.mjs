// Évaluation du niveau (/evaluation/) : page générale, pages des tests, stock des questions. Lancer avec : npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(RACINE, 'dist');
const page = (p) => readFileSync(join(DIST, p, 'index.html'), 'utf-8');

test('évaluation : page générale et pages des deux tests construites, hors des cours', () => {
  for (const p of ['evaluation', 'evaluation/lecture', 'evaluation/theorie']) assert.ok(existsSync(join(DIST, p, 'index.html')), p);
  assert.ok(!existsSync(join(DIST, 'cours', 'evaluation')));
});

test('évaluation : « Estimez… » au-dessus des deux cadres, liens vers les tests, zone du résultat', () => {
  const h = page('evaluation').replace(/ data-astro-cid-\w+/g, '');
  assert.match(h, /class="estimez"[^>]*>Estimez…</);
  assert.match(h, /<a href="\/evaluation\/lecture\/" data-test="lecture"><span>Votre vitesse de lecture<\/span><span class="resultat" hidden>/);
  assert.match(h, /<a href="\/evaluation\/theorie\/" data-test="theorie"><span>Vos connaissances théoriques<\/span><span class="resultat" hidden>/);
  assert.ok(h.indexOf('class="estimez"') < h.indexOf('data-test="lecture"'));
});

test('évaluation : résultat de chaque test affiché dans son cadre, retour transmis aux tests', () => {
  const src = readFileSync(join(RACINE, 'src', 'scripts', 'evaluation.js'), 'utf-8');
  const liens = ['lecture', 'theorie'].map((t) => {
    const bloc = { hidden: true, dataset: {}, niveau: { textContent: '' }, querySelector: () => bloc.niveau };
    return { dataset: { test: t }, href: `/evaluation/${t}/`, bloc, querySelector: () => bloc, classList: { add: (c) => { bloc.classe = c; } } };
  });
  const stockage = { 'cami-evaluation': JSON.stringify({ theorie: { niveau: 'intermediaire' } }) };
  new Function('localStorage', 'location', 'document', src)(
    { getItem: (k) => stockage[k] ?? null },
    { search: '?retour=%2Fcours%2Fgroupes%2F' },
    { querySelectorAll: () => liens },
  );
  assert.equal(liens[0].bloc.hidden, true);
  assert.equal(liens[1].bloc.hidden, false);
  assert.equal(liens[1].bloc.niveau.textContent, 'intermédiaire');
  assert.equal(liens[1].bloc.dataset.niveau, 'intermediaire');
  assert.equal(liens[1].bloc.classe, 'avec-resultat');
  assert.equal(liens[0].href, '/evaluation/lecture/?retour=%2Fcours%2Fgroupes%2F');
});

test('évaluation : stock des questions (YAML) dans le dossier des textes, champs complets', () => {
  const chemin = join(RACINE, 'src', 'content', 'pages', 'evaluation', 'questions.yaml');
  const questions = parse(readFileSync(chemin, 'utf-8'));
  assert.ok(Array.isArray(questions) && questions.length > 0);
  for (const q of questions) {
    assert.ok(q.question && q.bonne, JSON.stringify(q));
    assert.ok(Array.isArray(q.autres) && q.autres.length > 0, q.question);
    if (q.image) assert.ok(existsSync(join(dirname(chemin), 'images', q.image)), `image manquante : ${q.image}`);
  }
});

test('niveau : choix « Passer l’évaluation » dans les menus, menant à /evaluation/', () => {
  const fenetre = readFileSync(join(RACINE, 'src', 'components', 'FenetreCompte.astro'), 'utf-8');
  assert.match(fenetre, /Niveau d’analyse/);
  assert.match(fenetre, /<option value="evaluation">Passer l’évaluation<\/option>/);
  const groupes = readFileSync(join(RACINE, 'src', 'scripts', 'groupes.js'), 'utf-8');
  assert.match(groupes, /const EVALUATION = '\/evaluation\/\?retour='/);
  assert.equal((groupes.match(/\$\{OPTION_EVALUATION\}/g) || []).length, 2);
});
