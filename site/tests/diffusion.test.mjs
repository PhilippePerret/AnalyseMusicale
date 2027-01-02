// Section locale « Diffusion » : mise en forme des messages, données (base temporaire), absence du site construit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

process.env.CAMI_DIFFUSION_DB = join(mkdtempSync(join(tmpdir(), 'diffusion-')), 'diffusion.sqlite');
const F = await import('../src/diffusion/format.ts');
const A = await import('../src/diffusion/actions.ts');
const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const LIENS = [{ id: 1, nom: 'Les Jeudis', url: 'https://ex.fr/j/' }, { id: 2, nom: 'YouTube', url: 'https://yt/x' }];

test('liens en fin de message, signature, selon le format', () => {
  const m = { corps: 'Bonjour', signature: 'cami', placement: 'fin', liens: LIENS };
  assert.equal(F.corpsComplet(m, 'bbcode'), 'Bonjour\n\n→ Les Jeudis : [url=https://ex.fr/j/]https://ex.fr/j/[/url]\n→ YouTube : [url=https://yt/x]https://yt/x[/url]\n\n[i]La CAMI — Classe d’Analyse Musicale[/i]');
  assert.match(F.corpsComplet(m, 'markdown'), /\[https:\/\/ex\.fr\/j\/\]\(https:\/\/ex\.fr\/j\/\)/);
  assert.match(F.corpsComplet({ ...m, signature: 'phil' }, 'texte'), /→ Les Jeudis : https:\/\/ex\.fr\/j\/\n[\s\S]*Philippe Perret \(CAMI\)$/);
});

test('liens dans le texte : la désignation devient un lien', () => {
  const m = { corps: 'Venez aux Les Jeudis !', signature: 'cami', placement: 'texte', liens: LIENS };
  assert.match(F.corpsComplet(m, 'bbcode'), /^Venez aux \[url=https:\/\/ex\.fr\/j\/\]Les Jeudis\[\/url\] !/);
  assert.doesNotMatch(F.corpsComplet(m, 'bbcode'), /→/);
});

test('aperçu HTML échappé et liens rendus', () => {
  const h = F.rendreHtml('<b>x</b> [url=https://a.fr]A[/url]', 'bbcode');
  assert.match(h, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(h, /<a href="https:\/\/a\.fr"[^>]*>A<\/a>/);
});

test('code secret généré : 24 caractères, différents à chaque fois', () => {
  const a = F.genererCode(), b = F.genererCode();
  assert.equal(a.length, 24);
  assert.notEqual(a, b);
});

test('base : lieux initiaux, liens, message, lieu, envoi', () => {
  const e = A.etat();
  assert.ok(e.lieux.length >= 20, 'lieux initiaux importés');
  assert.equal(e.liens.length, 8);
  const id = A.enregistrerMessage({ titre: 'Jeudis', corps: 'Texte', sujets: ['jeudis'], signature: 'cami', liens: [e.liens.find((l) => l.url.endsWith('/jeudis-analyse/')).id], placement: 'fin' });
  const pm = e.lieux.find((l) => l.nom === 'Pianomajeur.net');
  const p = A.preparerDiffusion(id, pm.id);
  assert.equal(p.emplacement.url, 'https://www.pianomajeur.net/forum/viewforum.php?f=8');
  assert.match(p.corps, /analyse-musicale\.fr\/jeudis-analyse/);
  A.marquerDiffuse(id, pm.id);
  assert.equal(A.etat().envois.length, 1);
  assert.throws(() => A.enregistrerMessage({ titre: ' ' }), /Titre/);
});

test('lieu : code daté à chaque changement, emplacements remplacés', () => {
  const id = A.enregistrerLieu({ nom: 'Essai', type: 'forum', format: 'texte', pseudo: 'CAMI', code: 'abc', emplacements: [{ sujet: 'cours', section: 'S', url: 'https://x' }] });
  const l1 = A.etat().lieux.find((l) => l.id === id);
  assert.ok(l1.code_le);
  A.enregistrerLieu({ ...l1, code: 'abc', emplacements: [] });
  assert.equal(A.etat().lieux.find((l) => l.id === id).code_le, l1.code_le);
  assert.equal(A.etat().emplacements.filter((e) => e.lieu_id === id).length, 0);
  A.supprimerLieu(id);
  assert.ok(!A.etat().lieux.some((l) => l.id === id));
});

test('la section Diffusion est absente du site construit', () => {
  if (!existsSync(DIST)) return;
  assert.ok(!existsSync(join(DIST, 'diffusion')));
});

test('site local : liens de l’administration (dont « Diffusion annonces ») créés par script sous le logo, issue #61 (aucun lien dans le HTML en ligne)', () => {
  if (!existsSync(DIST)) return;
  const html = readFileSync(join(DIST, 'admin', 'index.html'), 'utf-8');
  assert.match(html, /localhost\|127\\\.0\\\.0\\\.1/);
  assert.match(html, /\['\/diffusion\/', 'Diffusion annonces'\]/);
  assert.match(html, /id="liensLocaux"/);
  assert.doesNotMatch(html, /href="\/diffusion\//);
});

test('liens sous la signature', () => {
  const t = F.corpsComplet({ corps: 'Bonjour', signature: 'phil', placement: 'signature', liens: LIENS }, 'texte');
  assert.match(t, /^Bonjour\n\nPhilippe Perret \(CAMI\)\n\n→ Les Jeudis : https:\/\/ex\.fr\/j\/\n→ YouTube : https:\/\/yt\/x$/);
});

test('inscription : date posée quand pseudo ET code enregistrés, présentation gardée', () => {
  const id = A.enregistrerLieu({ nom: 'Insc', type: 'forum', format: 'texte', pseudo: 'CAMI', code: '', emplacements: [] });
  assert.equal(A.etat().lieux.find((l) => l.id === id).inscrit_le, null);
  A.enregistrerLieu({ id, nom: 'Insc', type: 'forum', format: 'texte', pseudo: 'CAMI', code: 'x', url_presentation: 'https://p', presente: false, emplacements: [] });
  const l = A.etat().lieux.find((x) => x.id === id);
  assert.ok(l.inscrit_le);
  assert.equal(l.url_presentation, 'https://p');
  A.enregistrerLieu({ ...l, presente: true, emplacements: [] });
  const l2 = A.etat().lieux.find((x) => x.id === id);
  assert.equal(l2.presente, 1);
  assert.equal(l2.inscrit_le, l.inscrit_le);
});

test('lieux initiaux : fils de présentation connus', () => {
  const fg = A.etat().lieux.find((l) => l.nom === 'Forum-guitare.fr');
  assert.match(fg.url_presentation, /f=66$/);
});

test('fiche du lieu : nom mis en valeur (issue #46), fenêtre de sortie avec « Les enregistrer » à droite (issue #47)', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'index.astro'), 'utf8');
  assert.match(src, /name="nom" class="long nom-lieu"/);
  assert.match(src, /id="quitterAnnuler">Annuler<\/button><button[^>]*id="quitterPerdre">Ne pas les enregistrer<\/button><button[^>]*id="quitterEnregistrer">Les enregistrer<\/button><\/div>/);
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'diffusion.css'), 'utf8');
  assert.match(css, /input\.nom-lieu \{[^}]*font-weight: bold/);
});

test('message « sans signature » (issue #48) : aucune signature, enregistré tel quel', () => {
  const m = { corps: 'Bonjour', signature: 'aucune', placement: 'fin', liens: LIENS };
  assert.equal(F.corpsComplet(m, 'texte'), 'Bonjour\n\n→ Les Jeudis : https://ex.fr/j/\n→ YouTube : https://yt/x');
  const id = A.enregistrerMessage({ titre: 'Sans signature', corps: 'x', sujets: [], signature: 'aucune', liens: [], placement: 'fin' });
  assert.equal(A.etat().messages.find((x) => x.id === id).signature, 'aucune');
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'index.astro'), 'utf8');
  assert.match(src, /<option value="aucune">sans signature<\/option>/);
});

test('picto de copie (titre, puis message) : listing des messages et formulaire, champ Titre réduit', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'index.astro'), 'utf8');
  assert.match(src, /<span>Titre<\/span><div class="ligne double"><input type="text" name="titre" class="long"[^>]*><button[^>]*class="picto-copie" id="copierMessageForm" title="Titre et message dans le presse-papier">/);
  assert.doesNotMatch(src, /diffCopierTextes/);
  const client = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'client.ts'), 'utf8');
  assert.match(client, /<span class="pictos"><button[^>]*class="picto editer" title="Éditer le message">\$\{PICTO_EDITER\}<\/button><button[^>]*class="picto-copie" title="Titre et message dans le presse-papier">\$\{PICTO_COPIE\}<\/button><button[^>]*class="picto supprimer" title="Supprimer le message">/);
  assert.match(client, /if \(editer\) ouvrirMessage/);
  assert.match(src, /<dialog class="quitter" id="dlgSupprimerMessage">/);
  assert.match(client, /api\('copier', \{ textes: \[m\.titre, corpsComplet\(/);
});

test('envoi : URL de l’annonce publiée enregistrée pour ce message dans ce lieu', () => {
  const pm = A.etat().lieux[0];
  const id = A.enregistrerMessage({ titre: 'Avec URL', corps: 'x', sujets: [], signature: 'cami', liens: [], placement: 'fin' });
  A.marquerDiffuse(id, pm.id, ' https://forum.ex/t/42 ');
  assert.equal(A.etat().envois.find((e) => e.message_id === id).url, 'https://forum.ex/t/42');
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'index.astro'), 'utf8');
  assert.match(src, /<h3>ANNONCE SUR FORUM<\/h3>/);
  assert.match(src, /id="diffCopier" title="Pseudo et mot de passe dans le presse-papier"/);
  assert.match(src, /<dt>URL de l’annonce<\/dt><dd><input type="text" id="diffUrl"/);
  assert.doesNotMatch(src, /Règles du lieu<\/dt><dd id="diffRegles"/);
});

test('page Diffusion : balises <div> équilibrées', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'index.astro'), 'utf8');
  assert.equal((src.match(/<div[\s>]/g) ?? []).length, (src.match(/<\/div>/g) ?? []).length);
});

test('lieux où le message choisi a été diffusé : même fond que le message choisi (issue #49)', () => {
  const client = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'client.ts'), 'utf8');
  assert.match(client, /data\.envois\.some\(\(e\) => e\.message_id === choisi && e\.lieu_id === l\.id\)/);
  assert.match(client, /<li data-id="\$\{l\.id\}"\$\{diffuseIci \? ' class="choisie"' : ''\}>/);
});

test('liste des envois : lieu cliquable (fiche du lieu) et lien « Voir » vers l’annonce', () => {
  const client = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'client.ts'), 'utf8');
  assert.match(client, /<a href="#" class="lieu" data-lieu="\$\{e\.lieu_id\}">/);
  assert.match(client, /<a href="#" class="voir" data-url="\$\{esc\(e\.url\)\}">Voir<\/a>/);
  assert.match(client, /api\('ouvrir', \{ url: a\.dataset\.url \}\)/);
  assert.match(client, /siQuitterLieu\(\(\) => ouvrirLieu\(l\)\)/);
});

test('envoi : suppression (dépôt échoué) avec confirmation', () => {
  const id = A.enregistrerMessage({ titre: 'À supprimer', corps: 'x', sujets: [], signature: 'cami', liens: [], placement: 'fin' });
  A.marquerDiffuse(id, A.etat().lieux[0].id, '');
  const env = A.etat().envois.find((e) => e.message_id === id);
  A.supprimerEnvoi(env.id);
  assert.equal(A.etat().envois.some((e) => e.id === env.id), false);
  const client = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diffusion', 'client.ts'), 'utf8');
  assert.match(client, /<tr><td class="supprimer"><button type="button" class="lien-supprimer" data-envoi="\$\{e\.id\}">Supprimer<\/button>/);
  assert.match(client, /api\('supprimer-envoi', \{ id \}\)/);
});
