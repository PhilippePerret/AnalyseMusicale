// Tests du site construit (dist/). Lancer avec : npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

function htmlFiles(dir = DIST) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return htmlFiles(path);
    return name.endsWith('.html') ? [path] : [];
  });
}

function resolveLocal(href) {
  const path = decodeURIComponent(href.split(/[?#]/)[0]);
  if (path.endsWith('/')) return join(DIST, path, 'index.html');
  return join(DIST, path);
}

const PAGES = ['/', '/jeudis-analyse/', '/jeudis-analyse/detail/', '/jeudis-analyse/derniers/', '/jeudis-analyse/normaux/', '/cours/', '/pedagogue/', '/contact/', '/contact/merci/', '/contact/erreur/', '/table-analyse/', '/mentions-legales/', '/cgu/', '/confidentialite/', '/cours/student/', '/cours/admin/'];

test('toutes les pages attendues sont construites', () => {
  for (const page of PAGES) assert.ok(existsSync(resolveLocal(page)), `page manquante : ${page}`);
  assert.ok(existsSync(join(DIST, '404.html')));
  assert.ok(existsSync(join(DIST, 'contact.php')));
  assert.ok(existsSync(join(DIST, 'telechargement.php')));
  assert.ok(existsSync(join(DIST, '.htaccess')));
  for (const api of ['_cami', 'moi', 'etat', 'compte', 'confirmer', 'presence', 'seance']) {
    assert.ok(existsSync(join(DIST, 'api', `${api}.php`)), `api manquante : ${api}`);
  }
});

test('aucun lien interne cassé', () => {
  const casses = [];
  for (const file of htmlFiles()) {
    const html = readFileSync(file, 'utf-8');
    for (const [, href] of html.matchAll(/(?:href|src|action)="(\/[^"]*)"/g)) {
      if (!existsSync(resolveLocal(href))) casses.push(`${file.replace(DIST, '')} → ${href}`);
    }
  }
  assert.deepEqual(casses, []);
});

test('chaque page a un titre, une langue et un pied de page', () => {
  for (const file of htmlFiles()) {
    const html = readFileSync(file, 'utf-8');
    assert.match(html, /<html lang="fr">/, file);
    assert.match(html, /<title>[^<]+<\/title>/, file);
    if (!file.endsWith(`${DIST}/index.html`)) assert.match(html, /<footer class="row site">/, file);
  }
});

test('aucun appel à Google Fonts', () => {
  for (const file of htmlFiles()) {
    assert.doesNotMatch(readFileSync(file, 'utf-8'), /fonts\.googleapis|fonts\.gstatic/, file);
  }
});

test('formulaire de contact : champs, cible et champ piège', () => {
  const html = readFileSync(resolveLocal('/contact/'), 'utf-8');
  assert.match(html, /<form class="contact-form" method="post" action="\/contact\.php">/);
  for (const name of ['nom', 'email', 'objet', 'message', 'site_web']) {
    assert.match(html, new RegExp(`name="${name}"`), `champ manquant : ${name}`);
  }
  for (const objet of ['renseignements', 'jeudis', 'cours']) {
    assert.match(html, new RegExp(`<option value="${objet}"`));
  }
  assert.match(html, /class="piege" aria-hidden="true"/);
});

test('les pages Jeudis et Cours préremplissent l’objet du contact', () => {
  assert.match(readFileSync(resolveLocal('/jeudis-analyse/'), 'utf-8'), /href="\/contact\/\?objet=jeudis"/);
  assert.match(readFileSync(resolveLocal('/jeudis-analyse/detail/'), 'utf-8'), /href="\/contact\/\?objet=jeudis"/);
  assert.match(readFileSync(resolveLocal('/cours/'), 'utf-8'), /href="\/contact\/\?objet=cours"/);
});

test('le contenu AsciiDoc est converti (sous-dossier compris)', () => {
  const html = readFileSync(resolveLocal('/jeudis-analyse/detail/'), 'utf-8');
  assert.match(html, /<h1 class="row titre-page">Les Jeudis de l’Analyse <em>musicale<\/em><\/h1>/);
  assert.match(html, /<h2 id="[^"]*">C’est quand \?<\/h2>/);
  assert.doesNotMatch(html, /^== /m);
});

test('accueil : contenu AsciiDoc, blocs, sans pied de page', () => {
  const html = readFileSync(resolveLocal('/'), 'utf-8');
  assert.match(html, /<h1 class="row titre-page"><span class="cami"><span class="c">C<\/span>lasse d’<span class="a">A<\/span>nalyse <span class="m">M<\/span>us<span class="i">i<\/span>cale<\/span><\/h1>/);
  assert.match(html, /class="ulist blocs"/);
  assert.match(html, /href="\/jeudis-analyse\/"/);
  assert.doesNotMatch(html, /<footer/);
  assert.ok(!existsSync(resolveLocal('/accueil/')));
});

test('page calendrier : structure et lien vers le détail', () => {
  const html = readFileSync(resolveLocal('/jeudis-analyse/'), 'utf-8');
  assert.match(html, /<h1 class="titre-page">Les jeudis de l’analyse<\/h1>/);
  assert.match(html, /Session d’analyses musicales en direct/);
  for (const id of ['cal', 'detail', 'barreCompte', 'formConnexion', 'formInscription']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /<a href="\/jeudis-analyse\/detail\/">Voir le détail<\/a>/);
  assert.match(html, /<select name="genre" required><option value="">—<\/option>/);
  for (const g of ['F', 'H', 'N']) assert.match(html, new RegExp(`<option value="${g}"`));
});

// --- Script PHP du formulaire (ignoré si PHP n'est pas utilisable) ---

const phpOk = spawnSync('php', ['-v']).status === 0;

async function posterContact(champs) {
  const tmp = mkdtempSync(join(tmpdir(), 'cami-'));
  const mailFile = join(tmp, 'mail.txt');
  const port = 8800 + Math.floor(Math.random() * 100);
  const server = spawn('php', ['-d', `sendmail_path=cat >> ${mailFile}`, '-S', `127.0.0.1:${port}`, '-t', DIST], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) {
      try { await fetch(`http://127.0.0.1:${port}/robots.txt`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    const res = await fetch(`http://127.0.0.1:${port}/contact.php`, {
      method: 'POST',
      body: new URLSearchParams(champs),
      redirect: 'manual',
    });
    const mail = existsSync(mailFile) ? readFileSync(mailFile, 'utf-8') : '';
    return { status: res.status, location: res.headers.get('location'), mail };
  } finally {
    server.kill();
  }
}

const valide = { nom: 'Jean Test', email: 'jean@example.com', objet: 'jeudis', message: 'Bonjour', site_web: '' };

test('contact.php : message valide envoyé', { skip: !phpOk && 'PHP indisponible' }, async () => {
  const r = await posterContact(valide);
  assert.equal(r.status, 303);
  assert.equal(r.location, '/contact/merci/');
  assert.match(r.mail, /To: philippe\.perret@analyse-musicale\.fr/);
  assert.match(r.mail, /Reply-To: jean@example\.com/);
  assert.match(r.mail, /Bonjour/);
});

test('contact.php : champ piège rempli → rien envoyé', { skip: !phpOk && 'PHP indisponible' }, async () => {
  const r = await posterContact({ ...valide, site_web: 'http://spam' });
  assert.equal(r.location, '/contact/merci/');
  assert.equal(r.mail, '');
});

test('contact.php : e-mail invalide → erreur', { skip: !phpOk && 'PHP indisponible' }, async () => {
  const r = await posterContact({ ...valide, email: 'pas-un-mail\r\nBcc: x@y.z' });
  assert.equal(r.location, '/contact/erreur/');
  assert.equal(r.mail, '');
});

test('chaque page : bandeau des cookies', () => {
  for (const fichier of htmlFiles()) {
    const html = readFileSync(fichier, 'utf-8');
    assert.match(html, /href="\/confidentialite\/#_cookies"/, fichier);
    assert.match(html, /id="bandeauCookies"/, fichier);
    assert.match(html, /data-choix="refuse"/, fichier);
  }
});

test('acceptation des CGU demandée à l’inscription, pas au téléchargement', () => {
  assert.match(readFileSync(resolveLocal('/jeudis-analyse/'), 'utf-8'), /<input type="checkbox" name="cgu" required>/);
  assert.doesNotMatch(readFileSync(resolveLocal('/table-analyse/'), 'utf-8'), /name="cgu"/);
});

test('chaque page : lien « Administration » caché, montré à l’administrateur identifié (/api/moi.php)', () => {
  for (const f of htmlFiles()) {
    const html = readFileSync(f, 'utf-8');
    assert.match(html, /<a href="\/admin\/" id="lienAdmin"[^>]* hidden>Administration<\/a>/, f);
    assert.match(html, /fetch\('\/api\/moi\.php'/, f);
  }
});

test('chaque page : bouton de déconnexion caché, montré au visiteur identifié', () => {
  for (const f of htmlFiles()) {
    const html = readFileSync(f, 'utf-8');
    assert.match(html, /<button type="button" id="boutonDeconnexion"[^>]* hidden>/, f);
    assert.match(html, /action: 'deconnexion'/, f);
  }
});

test('pages /admin/ et /cours/ : liens cachés vers le calendrier des cours et la gestion des élèves', () => {
  for (const page of ['/admin/', '/cours/']) {
    const html = readFileSync(resolveLocal(page), 'utf-8');
    const bloc = html.match(/<nav class="row liens-admin" id="liensAdmin" hidden>([\s\S]*?)<\/nav>/)?.[1] ?? '';
    assert.match(bloc, /href="\/cours\/student\/"/, page);
    assert.match(bloc, /href="\/cours\/admin\/"/, page);
  }
  assert.doesNotMatch(readFileSync(resolveLocal('/jeudis-analyse/'), 'utf-8'), /id="liensAdmin"/);
});

test('page Table d’analyse : nombre de téléchargements sous la boîte de téléchargement (issue #29)', () => {
  const html = readFileSync(resolveLocal('/table-analyse/'), 'utf-8');
  assert.match(html, /id="telechargement-application">Téléchargement<\/h2>[\s\S]*?<\/form>[\s\S]*?class="paragraph compteur-telechargements"[\s\S]*?class="nb-telechargements"/);   // sous la boîte
  assert.ok(html.includes("/api/telechargements.php"));
});

test('page /admin/ : menu « Afficher » avec « Adresses ajoutées » et « Tous (même admin) » en dernier, non coché (issue #32)', () => {
  const html = readFileSync(resolveLocal('/admin/'), 'utf-8');
  const menu = html.match(/<div class="menu-coches" id="filtre">[\s\S]*?<\/ul>/)?.[0] ?? '';
  assert.match(menu, /<li data-origine="main" class="coche"><span><\/span>Adresses ajoutées<\/li>/);
  assert.match(menu, /<li data-origine="tous"><span><\/span>Tous \(même admin\)<\/li>\s*<\/ul>$/);
});

test('pages /jeudis-analyse/derniers/ et /jeudis-analyse/normaux/ : titre et sous-titre', () => {
  for (const [page, sousTitre] of [['/jeudis-analyse/derniers/', 'Les derniers jeudis du mois'], ['/jeudis-analyse/normaux/', 'Jeudis « normaux »']]) {
    const html = readFileSync(resolveLocal(page), 'utf-8');
    assert.match(html, /<h1 class="row titre-page"[^>]*>Les Jeudis de l’Analyse<\/h1>\s*<p class="row sous-titre-page[^"]*"[^>]*>([^<]*)<\/p>/, page);
    assert.ok(html.includes(`>${sousTitre}</p>`), page);
  }
});

test('pages AsciiDoc : italique et gras traités dans le titre et le sous-titre', async () => {
  const { load, convert } = await import('@asciidoctor/core');
  const doc = await load('= Titre __ital__ et **gras**\n:sous-titre: Sous-titre __ital__ et **gras**\n\nTexte.', { safe: 'safe' });
  assert.equal(doc.getDocumentTitle(), 'Titre <em>ital</em> et <strong>gras</strong>');
  assert.equal(await convert(doc.getAttribute('sous-titre'), { doctype: 'inline' }), 'Sous-titre <em>ital</em> et <strong>gras</strong>');
  const loader = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib', 'asciidoc-loader.ts'), 'utf-8');
  assert.match(loader, /titreHtml: marqueCami\(\(doc\.getDocumentTitle\(\)/);
  assert.match(loader, /sousTitre: attrs\['sous-titre'\] && marqueCami\(\(await convert\(attrs\['sous-titre'\]/);
  const html = readFileSync(resolveLocal('/jeudis-analyse/detail/'), 'utf-8');
  assert.match(html, /<h1 class="row titre-page">[^<]*<em>musicale<\/em><\/h1>/);
});

test('page /admin/ : colonne Détail, seul le dernier téléchargement de la Table d’analyse affiché (issue #50)', () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'scripts', 'admin.js'), 'utf-8');
  assert.match(source, /const dernier = p\.telechargements\.reduce\(/);
  assert.doesNotMatch(source, /p\.telechargements\.forEach\(/);
});

test('nouveau cours : groupe « Choisir… » obligatoire, lieu et œuvre(s) repris du dernier cours du groupe (issue #51)', () => {
  const src = readFileSync(join(DIST, '..', 'src', 'scripts', 'cours.js'), 'utf-8');
  assert.match(src, /<option value=""\$\{v\.groupe \? '' : ' selected'\}>Choisir…<\/option>/);
  assert.match(src, /name="groupe"\$\{nouveau \? ' required' : ''\}/);
  const corps = src.match(/function reprise\(gid\) \{[\s\S]*?\n\}/)[0];
  const etat = {
    groupes: [{ id: 1, lieu: 'Visio' }, { id: 2, lieu: 'Chez Max' }],
    cours: [
      { groupe: 1, debut: '2026-12-01 10:00', lieu: 'Salle A', oeuvres: 'Bach' },
      { groupe: 1, debut: '2026-12-20 10:00', lieu: 'Salle B', oeuvres: 'Mozart' },
      { groupe: 1, debut: '2027-02-01 10:00', lieu: 'Futur', oeuvres: 'Futur' },
      { groupe: 1, debut: null, lieu: '', oeuvres: '' },
    ],
  };
  const reprise = new Function('etat', 'groupe', 'maintenant', `${corps}; return reprise;`)(
    etat, (id) => etat.groupes.find((g) => g.id === id), () => new Date('2026-12-30T12:00'));
  assert.deepEqual(reprise(1), { lieu: 'Salle B', oeuvres: 'Mozart' });
  assert.deepEqual(reprise(2), { lieu: 'Chez Max', oeuvres: '' });
});
