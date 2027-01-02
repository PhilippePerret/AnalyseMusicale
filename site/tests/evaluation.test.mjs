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

test('évaluation : « Estimez… » dans chaque cadre, liens vers les tests, zone du résultat, « Arrêter l’évaluation » caché', () => {
  const h = page('evaluation').replace(/ data-astro-cid-\w+/g, '');
  assert.ok(!h.includes('class="estimez"'));
  assert.match(h, /<a href="\/evaluation\/lecture\/" data-test="lecture"><span>Estimez votre vitesse de lecture<\/span><span class="resultat" hidden>/);
  assert.match(h, /<a href="\/evaluation\/theorie\/" data-test="theorie"><span>Estimez vos connaissances théoriques<\/span><span class="resultat" hidden>/);
  assert.match(h, /<p class="annuler" hidden>/);
});

test('évaluation : résultat de chaque test affiché dans son cadre, retour transmis aux tests', async () => {
  const src = readFileSync(join(RACINE, 'src', 'scripts', 'evaluation.js'), 'utf-8');
  const liens = ['lecture', 'theorie'].map((t) => {
    const bloc = { hidden: true, dataset: {}, niveau: { textContent: '' }, querySelector: () => bloc.niveau };
    return { dataset: { test: t }, href: `/evaluation/${t}/`, bloc, querySelector: () => bloc, classList: { add: (c) => { bloc.classe = c; } } };
  });
  const stockage = { 'cami-evaluation': JSON.stringify({ theorie: { niveau: 'intermediaire' } }) };
  const annuler = { hidden: true };
  const lienRetour = { hidden: true, a: { href: '/' }, querySelector: () => lienRetour.a };
  const AsyncFunction = (async () => {}).constructor;
  await new AsyncFunction('localStorage', 'location', 'document', 'window', src)(
    { getItem: (k) => stockage[k] ?? null },
    { search: '?retour=%2Fcours%2Fgroupes%2F' },
    { querySelectorAll: () => liens, querySelector: (sel) => sel.includes('avec-resultat') ? (liens.some((l) => l.bloc.classe) ? {} : null) : sel.includes('retour-origine') ? lienRetour : annuler },
    { camiEvaluationPrete: Promise.resolve() },
  );
  assert.equal(annuler.hidden, false);   // un test passé : « Annuler l'évaluation » affiché
  assert.equal(liens[0].bloc.hidden, true);
  assert.equal(liens[1].bloc.hidden, false);
  assert.equal(liens[1].bloc.niveau.textContent, 'intermédiaire');
  assert.equal(liens[1].bloc.dataset.niveau, 'intermediaire');
  assert.equal(liens[1].bloc.classe, 'avec-resultat');
  assert.equal(liens[0].href, '/evaluation/lecture/?retour=%2Fcours%2Fgroupes%2F');
  assert.deepEqual([lienRetour.hidden, lienRetour.a.href], [false, '/cours/groupes/']);   // « < Retour » dès l'arrivée (issue #66)
});

test('évaluation : stock des questions (YAML) dans le dossier des textes, lisible', () => {
  const chemin = join(RACINE, 'src', 'content', 'pages', 'evaluation', 'questions.yaml');
  const questions = parse(readFileSync(chemin, 'utf-8'));
  assert.ok(Array.isArray(questions) && questions.length > 0);
  assert.ok(questions.some((q) => q && q.question && q.bonne));
  // Verrou : aucune contradiction (bonne réponse aussi parmi les mauvaises, réponse en double)
  const norm = (t) => String(t ?? '').replace(/<[^>]+>|\^/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  for (const q of questions.filter((x) => x && x.question)) {
    const autres = (q.autres || []).map(norm);
    assert.ok(!autres.includes(norm(q.bonne)), `bonne réponse aussi parmi les mauvaises : ${q.question}`);
    assert.equal(new Set(autres).size, autres.length, `mauvaise réponse en double : ${q.question}`);
  }
});

test('niveau : choix « Passer l’évaluation » dans les menus, menant à /evaluation/', () => {
  const fenetre = readFileSync(join(RACINE, 'src', 'components', 'FenetreCompte.astro'), 'utf-8');
  assert.match(fenetre, /Niveau d’analyse/);
  assert.match(fenetre, /<option value="evaluation">Passer l’évaluation<\/option>/);
  const groupes = readFileSync(join(RACINE, 'src', 'scripts', 'groupes.js'), 'utf-8');
  assert.match(groupes, /const EVALUATION = '\/evaluation\/\?retour='/);
  assert.equal((groupes.match(/\$\{OPTION_EVALUATION\}/g) || []).length, 1);
});

test('cours en groupe : user sans niveau, jamais de cadre « Nouveau cours » (issue #70)', () => {
  const groupes = readFileSync(join(RACINE, 'src', 'scripts', 'groupes.js'), 'utf-8');
  assert.match(groupes, /if \(sansNiveauUser\(\)\) \{ bulle = null; niveauDemande = true; signalerSansNiveau\(\); return rendreTout\(\); \}/);
  assert.match(groupes, /'Vous devez définir votre niveau pour pouvoir inaugurer un nouveau cours\.'/);
  assert.match(groupes, /camiMessage\?\.\(MESSAGE_SANS_NIVEAU, true, \d+\)/);
  assert.doesNotMatch(groupes, /data-niveau-bulle/);
});

test('test de lecture : nom exact des notes (clés, armures, altérations en toutes lettres)', async () => {
  const P = await import('../src/scripts/portee.js');
  assert.equal(P.nomExact({ cle: 'sol', armure: 0, p: 0, accident: null }), 'Mi');
  assert.equal(P.nomExact({ cle: 'sol', armure: 0, p: -2, accident: null }), 'Do');
  assert.equal(P.nomExact({ cle: 'fa', armure: 0, p: 0, accident: null }), 'Sol');
  assert.equal(P.nomExact({ cle: 'fa', armure: 0, p: 10, accident: null }), 'Do');
  assert.equal(P.nomExact({ cle: 'sol', armure: 2, p: 1, accident: null }), 'Fa dièse');
  assert.equal(P.nomExact({ cle: 'sol', armure: 2, p: 1, accident: 2 }), 'Fa double-dièse');
  assert.equal(P.nomExact({ cle: 'sol', armure: 2, p: 1, accident: 0 }), 'Fa');
  assert.equal(P.nomExact({ cle: 'fa', armure: -3, p: 2, accident: -2 }), 'Si double-bémol');
  assert.equal(P.nomExact({ cle: 'fa', armure: -3, p: 2, accident: null }), 'Si bémol');
  assert.equal(P.nomExact({ cle: 'fa', armure: -3, p: 3, accident: null }), 'Do');
});

test('test de lecture : cinq réponses distinctes dont la bonne, notes tirées dans les limites', async () => {
  const P = await import('../src/scripts/portee.js');
  for (let k = 0; k < 500; k++) {
    const n = P.tirerNote({ armureMax: 4, alterations: 25 });
    assert.ok(n.p >= -3 && n.p <= 11 && Math.abs(n.armure) <= 4 && ['sol', 'fa'].includes(n.cle));
    const r = P.reponses(n);
    assert.equal(r.bonne, P.nomExact(n));
    assert.equal(r.choix.length, 5);
    assert.equal(new Set(r.choix).size, 5);
    assert.ok(r.choix.includes(r.bonne));
  }
  assert.match(P.svgPortee({ cle: 'fa', armure: -3, p: 12, accident: 2 }), /<svg class="portee"/);
});

test('test de lecture : durée en toutes lettres, niveau selon le temps', async () => {
  const P = await import('../src/scripts/portee.js');
  assert.equal(P.duree(41), '41 secondes');
  assert.equal(P.duree(52.06), '52,06 secondes');
  assert.equal(P.duree(52.999), '52,99 secondes');   // jamais arrondi
  assert.equal(P.duree(152.4), '2 minutes et 32,40 secondes');
  assert.equal(P.duree(180), '3 minutes');
  assert.equal(P.duree(61), '1 minute et 1 seconde');
  assert.equal(P.duree(1.5), '1,50 seconde');
  const S = { avance: 45, intermediaire: 75, debutant: 120 };
  assert.equal(P.niveauLecture(40, S), 'avance');
  assert.equal(P.niveauLecture(60, S), 'intermediaire');
  assert.equal(P.niveauLecture(100, S), 'debutant');
  assert.equal(P.niveauLecture(121, S), 'padawan');
});

test('quiz : niveau selon les points (padawan sous 6), « Vous ne savez pas » à 0 point, note sur 20 arrondie', () => {
  const src = readFileSync(join(RACINE, 'src', 'scripts', 'theorie.js'), 'utf-8');
  const corps = src.match(/export function niveauTheorie[\s\S]*?\n\}/)[0].replace('export ', '');
  const niveau = new Function(`${corps}; return niveauTheorie;`)();
  const S = { avance: 18, intermediaire: 14, debutant: 6 };
  assert.deepEqual([20, 18, 17, 14, 13, 6, 5, -3].map((p) => niveau(p, S)),
    ['avance', 'avance', 'intermediaire', 'intermediaire', 'debutant', 'debutant', 'padawan', 'padawan']);
  assert.match(src, /\[R\.neSaitPas, 0\]/);
  assert.match(page('evaluation/theorie'), /Vous ne savez pas&quot;/);   // sans point final
  const noteCorps = src.match(/export const noteSur20 = [^\n]+/)[0].replace('export ', '');
  const noteSur20 = new Function(`const SUR = 20; ${noteCorps}; return noteSur20;`)();
  assert.deepEqual([noteSur20(7, 20), noteSur20(-3, 20), noteSur20(3, 7)], [7, 0, 9]);
});

test('test de lecture : réglages lus dans le fichier des textes, police musicale servie', () => {
  const h = page('evaluation/lecture');
  const r = JSON.parse(h.match(/data-reglages="([^"]+)"/)[1].replace(/&quot;/g, '"'));
  // Valeurs réglées par Philippe (essais) : seulement des nombres, dans l'ordre des niveaux
  assert.ok(r.seuils.avance < r.seuils.intermediaire && r.seuils.intermediaire < r.seuils.debutant);
  assert.ok(Number.isFinite(r.armureMax) && Number.isFinite(r.alterations));
  assert.ok(existsSync(join(DIST, 'fonts', 'Leland.otf')));
});

test('quiz : titre cohérent avec le test de lecture, consigne, réponses à cliquer (sans validation), jauge', () => {
  const h = page('evaluation/theorie').replace(/ data-astro-cid-\w+/g, '');
  assert.match(h, /<h1 class="row titre-page">Estimez vos connaissances théoriques<\/h1>/);
  assert.match(page('evaluation/lecture'), /<h1 class="row titre-page">Estimez votre vitesse de lecture<\/h1>/);
  assert.match(h, /class="consigne"/);
  assert.match(h, /id="jauge"/);
  const src = readFileSync(join(RACINE, 'src', 'scripts', 'theorie.js'), 'utf-8');
  assert.match(src, /<li><button type="button" data-valeur="\$\{v\}">/);
  assert.doesNotMatch(src, /valider|LETTRES/);
  // Textes en HTML (exposants)
  assert.match(src, /\$\('enonce'\)\.innerHTML = html\(q\.question\)/);
  const html = new Function(`${src.match(/const html = [^\n]+/)[0]}; return html;`)();
  assert.equal(html('V^e^ degré, 7<sup>e</sup>'), 'V<sup>e</sup> degré, 7<sup>e</sup>');
  assert.match(src, /v > 0 \? 'bon' : v < 0 \? 'faux' : 'neutre'/);
});

test('évaluation : bouton « Arrêter l’évaluation » (accueil du site) sur chaque page ; pastille des erreurs, erreur affichée 4 secondes', () => {
  for (const p of ['evaluation', 'evaluation/lecture', 'evaluation/theorie']) {
    assert.match(page(p).replace(/ data-astro-cid-\w+/g, ''), /<p class="annuler"( hidden)?><a class="bouton" href="\/">Arrêter l’évaluation<\/a><\/p>/, p);
  }
  assert.match(page('evaluation/lecture'), /id="nbErreurs" hidden/);
  const src = readFileSync(join(RACINE, 'src', 'scripts', 'lecture.js'), 'utf-8');
  assert.match(src, /PAUSE_ERREUR = 4000/);
  assert.match(src, /juste \? PAUSE : PAUSE_ERREUR/);
});

test('fin d’un test (issue #67) : l’autre test s’il reste à passer, sinon retour à la page d’origine', async () => {
  const { suiteEvaluation } = await import(join(RACINE, 'src', 'scripts', 'resultats.js'));
  const T = { evaluerLecture: 'L', evaluerTheorie: 'T', coursCollectif: 'CC', coursCollectifs: 'CCs', profil: 'P', origine: 'O' };
  const nouveau = '/cours/groupes/?nouveau=2027-02-01 10:00';
  // Quiz fini, lecture pas passée : « Évaluez votre vitesse de lecture », retour transmis
  assert.deepEqual(suiteEvaluation('theorie', { theorie: {} }, nouveau, T), { href: '/evaluation/lecture/?retour=' + encodeURIComponent(nouveau), texte: 'L' });
  // Lecture finie, quiz pas passé : « Évaluez vos connaissances théoriques »
  assert.deepEqual(suiteEvaluation('lecture', { lecture: {} }, null, T), { href: '/evaluation/theorie/', texte: 'T' });
  // Les deux passés : retour au cours (à inaugurer ou à rejoindre), aux cours collectifs, au profil, ailleurs
  assert.deepEqual(suiteEvaluation('lecture', { lecture: {}, theorie: {} }, nouveau, T), { href: nouveau, texte: 'CC' });
  assert.equal(suiteEvaluation('lecture', { lecture: {}, theorie: {} }, '/cours/groupes/?cours=5&etape=confirmer', T).texte, 'CC');
  assert.equal(suiteEvaluation('theorie', { lecture: {}, theorie: {} }, '/cours/groupes/', T).texte, 'CCs');
  assert.equal(suiteEvaluation('theorie', { lecture: {}, theorie: {} }, '/profil/', T).texte, 'P');
  assert.equal(suiteEvaluation('theorie', { lecture: {}, theorie: {} }, '/jeudis-analyse/', T).texte, 'O');
  // Sans retour : aucun bouton de plus ; retour hors site refusé
  assert.equal(suiteEvaluation('theorie', { lecture: {}, theorie: {} }, null, T), null);
  assert.equal(suiteEvaluation('theorie', { lecture: {}, theorie: {} }, '//mechant.example', T), null);
  assert.equal(suiteEvaluation('theorie', { theorie: {} }, 'https://mechant.example', T).href, '/evaluation/lecture/');
});
