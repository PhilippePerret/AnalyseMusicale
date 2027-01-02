// Tests de l'API des jeudis (dist/api/*.php) avec une base SQLite temporaire.
// Ignorés si PHP n'est pas disponible.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const phpOk = spawnSync('php', ['-v']).status === 0;
const skip = !phpOk && 'PHP indisponible';

let serveur, base, mailFile;
const tmp = mkdtempSync(join(tmpdir(), 'cami-api-'));
// SMS (Brevo) : écrits dans ce fichier (« numéro<TAB>texte » par ligne) au lieu d'être envoyés
const smsFile = join(tmp, 'sms.txt');
writeFileSync(smsFile, '');
process.env.CAMI_SMS_FICHIER = smsFile;

before(async () => {
  if (!phpOk) return;
  mailFile = join(tmp, 'mails.txt');
  writeFileSync(mailFile, '');
  const port = 8900 + Math.floor(Math.random() * 100);
  base = `http://127.0.0.1:${port}`;
  serveur = spawn('php', ['-d', `sendmail_path=cat >> ${mailFile}`, '-S', `127.0.0.1:${port}`, '-t', DIST], {
    stdio: 'ignore',
    env: { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite') },
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${base}/robots.txt`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
});
after(() => serveur?.kill());

// Client avec son propre cookie de session
function client() {
  let cookie = '';
  const garder = (rep) => { const c = rep.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; return rep; };
  return {
    get: async (chemin) => garder(await fetch(base + chemin, { headers: { cookie }, redirect: 'manual' })),
    post: async (script, donnees, entete = true) => {
      const rep = garder(await fetch(`${base}/api/${script}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie, ...(entete ? { 'X-Cami': '1' } : {}) },
        body: JSON.stringify(donnees),
      }));
      return { status: rep.status, ...(await rep.json()) };
    },
    etat: async () => (await fetch(`${base}/api/etat.php`, { headers: { cookie } })).json(),
    multipart: async (script, form) => {
      const rep = await fetch(`${base}/api/${script}`, { method: 'POST', headers: { cookie, 'X-Cami': '1' }, body: form });
      return { status: rep.status, ...(await rep.json()) };
    },
  };
}

const dernierLien = () => [...readFileSync(mailFile, 'utf-8').matchAll(/confirmer\.php\?jeton=([0-9a-f]{32})/g)].pop()?.[1];

// Un jeudi futur
function jeudiFutur(semaines = 3) {
  const d = new Date();
  d.setDate(d.getDate() + ((4 - d.getDay() + 7) % 7) + 7 * semaines);
  return d.toISOString().slice(0, 10);
}
const JOUR = jeudiFutur();

async function inscrireEtConfirmer(c, email, extra = {}) {
  const r = await c.post('compte.php', { action: 'inscription', email, mdp: 'motdepasse', genre: 'F', avertir: true, cgu: true, ...extra });
  assert.equal(r.ok, true);
  const rep = await c.get(`/api/confirmer.php?jeton=${dernierLien()}`);
  assert.equal(rep.status, 303);
  assert.equal(rep.headers.get('location'), '/jeudis-analyse/?confirmation=ok');
}

test('fichier interne _cami.php : jamais exécuté seul, rien en sortie', { skip }, async () => {
  const rep = await fetch(`${base}/api/_cami.php`);
  assert.equal((await rep.text()).trim(), '');
});

test('POST sans en-tête X-Cami refusé', { skip }, async () => {
  const r = await client().post('compte.php', { action: 'connexion', email: 'a@b.fr', mdp: 'x' }, false);
  assert.equal(r.status, 400);
});

test('état initial : aucune séance, visiteur anonyme', { skip }, async () => {
  const e = await client().etat();
  assert.equal(e.ok, true);
  assert.deepEqual(e.seances, {});
  assert.equal(e.user, null);
  assert.match(e.maintenant, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test('édition de séance refusée à un visiteur non administrateur', { skip }, async () => {
  const c = client();
  await inscrireEtConfirmer(c, 'membre@example.com');
  const r = await c.post('seance.php', { action: 'enregistrer', jour: JOUR, debut: '19:00', fin: '22:00' });
  assert.equal(r.status, 403);
});

test('administrateur : création, modification, contrôles, suppression', { skip }, async () => {
  const admin = client();
  await inscrireEtConfirmer(admin, 'philippe.perret@analyse-musicale.fr');
  assert.equal((await admin.etat()).user.admin, true);

  let r = await admin.post('seance.php', { action: 'enregistrer', vignette: 'Vignette', jour: JOUR, compositeur: 'Chopin', oeuvre: 'Prélude op. 28 n° 4', analyste: '', debut: '19:00', fin: '22:00', youtube: '' });
  assert.equal(r.ok, true);
  let s = (await admin.etat()).seances[JOUR];
  assert.equal(s.compositeur, 'Chopin');
  assert.equal(s.vignette, 'Vignette');
  assert.equal((await admin.post('seance.php', { action: 'enregistrer', jour: JOUR, vignette: '  ', debut: '19:00', fin: '22:00' })).erreur, 'vignette');
  assert.equal(s.analyste, 'Ph. Perret');
  assert.equal(s.etat, 'avant');

  r = await admin.post('seance.php', { action: 'enregistrer', vignette: 'Vignette', jour: JOUR, compositeur: 'Chopin', oeuvre: 'x', analyste: 'M. Dupont', debut: '20:00', fin: '23:00', youtube: 'https://youtube.com/live/abc' });
  assert.equal(r.ok, true);
  s = (await admin.etat()).seances[JOUR];
  assert.equal(s.analyste, 'M. Dupont');
  assert.equal(s.fin, '23:00');

  r = await admin.post('seance.php', { action: 'enregistrer', vignette: 'Vignette', jour: JOUR, debut: '19:00', fin: '22:00', partition: 'https://imslp.org/partition.pdf' });
  assert.equal((await admin.etat()).seances[JOUR].partition, 'https://imslp.org/partition.pdf');
  assert.equal((await admin.post('seance.php', { action: 'enregistrer', jour: JOUR, debut: '19:00', fin: '22:00', partition: 'javascript:x' })).erreur, 'partition');

  assert.equal((await admin.post('seance.php', { action: 'enregistrer', jour: JOUR, debut: '22:00', fin: '20:00' })).erreur, 'heures');
  assert.equal((await admin.post('seance.php', { action: 'enregistrer', jour: JOUR, debut: '19:00', fin: '22:00', youtube: 'javascript:alert(1)' })).erreur, 'youtube');
  assert.equal((await admin.post('seance.php', { action: 'enregistrer', jour: '2026-11-18', debut: '19:00', fin: '22:00' })).erreur, 'jour');   // un mercredi

  // Direct YouTube demandé sans autorisation : séance enregistrée, avertissement
  const avecDirect = jeudiFutur(6);
  r = await admin.post('seance.php', { action: 'enregistrer', vignette: 'Vignette', jour: avecDirect, compositeur: 'Bach', debut: '19:00', fin: '22:00', creer_direct: true });
  assert.equal(r.ok, true);
  assert.equal(r.avertissement, 'youtube_non_autorise');
  assert.equal((await admin.etat()).seances[avecDirect].compositeur, 'Bach');

  const autre = jeudiFutur(5);
  await admin.post('seance.php', { action: 'enregistrer', vignette: 'Vignette', jour: autre, debut: '19:00', fin: '22:00' });
  r = await admin.post('seance.php', { action: 'supprimer', jour: autre });
  assert.equal(r.ok, true);
  assert.equal((await admin.etat()).seances[autre], undefined);
});

test('inscription avec présence en attente → présence enregistrée à la confirmation', { skip }, async () => {
  const c = client();
  const r = await c.post('compte.php', { action: 'inscription', email: 'auditrice@example.com', mdp: 'motdepasse', genre: 'F', cgu: true, jour: JOUR });
  assert.equal(r.attente, true);
  const mails = readFileSync(mailFile, 'utf-8');
  assert.match(mails, /To: auditrice@example\.com/);
  // Pas d'identification avant confirmation
  const avant = await c.post('compte.php', { action: 'connexion', email: 'auditrice@example.com', mdp: 'motdepasse' });
  assert.equal(avant.erreur, 'non_confirme');
  await c.get(`/api/confirmer.php?jeton=${dernierLien()}`);
  const e = await c.etat();
  assert.equal(e.user.genre, 'F');
  assert.deepEqual(e.presences, [JOUR]);
});

test('jeton invalide ou déjà utilisé', { skip }, async () => {
  const rep = await client().get('/api/confirmer.php?jeton=' + '0'.repeat(32));
  assert.equal(rep.headers.get('location'), '/jeudis-analyse/?confirmation=invalide');
});

test('connexion, présence, déconnexion', { skip }, async () => {
  const c = client();
  assert.equal((await c.post('compte.php', { action: 'connexion', email: 'membre@example.com', mdp: 'mauvais' })).erreur, 'identifiants');
  assert.equal((await c.post('compte.php', { action: 'connexion', email: 'membre@example.com', mdp: 'motdepasse' })).ok, true);
  assert.equal((await c.post('presence.php', { jour: JOUR, present: true })).ok, true);
  assert.deepEqual((await c.etat()).presences, [JOUR]);
  await c.post('compte.php', { action: 'deconnexion' });
  assert.equal((await c.etat()).user, null);
  assert.equal((await c.post('presence.php', { jour: JOUR, present: true })).status, 401);
});

test('adresse déjà confirmée : nouvelle inscription refusée ; piège à robots', { skip }, async () => {
  const c = client();
  assert.equal((await c.post('compte.php', { action: 'inscription', email: 'membre@example.com', mdp: 'motdepasse', genre: 'N', cgu: true })).erreur, 'existe');
  assert.equal((await c.post('compte.php', { action: 'inscription', email: 'sansgenre@example.com', mdp: 'motdepasse', cgu: true })).erreur, 'genre');
  assert.equal((await c.post('compte.php', { action: 'inscription', email: 'sanscgu@example.com', mdp: 'motdepasse', genre: 'H' })).erreur, 'cgu');
  const avant = readFileSync(mailFile, 'utf-8').length;
  assert.equal((await c.post('compte.php', { action: 'inscription', email: 'robot@example.com', mdp: 'motdepasse', site_web: 'x' })).ok, true);
  assert.equal(readFileSync(mailFile, 'utf-8').length, avant);
});

// --- Table d'analyse : lien de téléchargement suivi, page /admin/ ---

// Fichiers déposés par l'application dans le dossier des données (cf. dossier_ta)
const FICHIER_TA = 'Table Analyse.dmg';
const CONTENU_TA = 'contenu du dmg';
mkdirSync(join(tmp, 'table-analyse'), { recursive: true });
writeFileSync(join(tmp, 'table-analyse', FICHIER_TA), CONTENU_TA);
writeFileSync(join(tmp, 'table-analyse', 'version'), '2.1.6\n');
// Fichier envoyé sous son nom
async function verifierFichierTA(rep) {
  assert.equal(rep.status, 200);
  assert.match(rep.headers.get('content-disposition'), /attachment; filename="Table Analyse\.dmg"/);
  assert.equal(await rep.text(), CONTENU_TA);
}
const dernierLienTA = () => [...readFileSync(mailFile, 'utf-8').matchAll(/telecharger\.php\?jeton=([0-9a-f]{32})/g)].pop()?.[1];

async function adminConnecte() {
  const admin = client();
  const r = await admin.post('compte.php', { action: 'connexion', email: 'philippe.perret@analyse-musicale.fr', mdp: 'motdepasse' });
  assert.equal(r.ok, true);
  return admin;
}
const liste = async (c) => (await c.get('/api/personnes.php')).json();
const personne = (l, email) => l.personnes.find((p) => p.email === email);

test('téléchargement : adresse confirmée au premier clic sur le lien du mail', { skip }, async () => {
  const demande = new URLSearchParams({ email: 'Lecteur@Example.com', fichier: FICHIER_TA, systeme: 'macOS' });
  const r = await (await fetch(`${base}/telechargement.php`, { method: 'POST', body: demande })).json();
  assert.equal(r.ok, true);
  const admin = await adminConnecte();
  let t = personne(await liste(admin), 'lecteur@example.com').telechargements[0];
  assert.equal(t.telecharge_le, null);
  assert.equal(t.version, '2.1.6');

  const jeton = dernierLienTA();
  await verifierFichierTA(await client().get(`/api/telecharger.php?jeton=${jeton}`));
  t = personne(await liste(admin), 'lecteur@example.com').telechargements[0];
  assert.match(t.telecharge_le, /^\d{4}-\d{2}-\d{2} /);
  assert.equal(readFileSync(mailFile, 'utf-8').match(/Version : 2\.1\.6/g).length, 2);   // avis de demande + avis de téléchargement

  assert.equal((await client().get('/api/telecharger.php?jeton=' + '0'.repeat(32))).headers.get('location'), '/table-analyse/');
});

test('téléchargement : fichier absent ou inconnu refusé, commande de déblocage macOS du mail', { skip }, async () => {
  const demande = (fichier) => fetch(`${base}/telechargement.php`, { method: 'POST', body: new URLSearchParams({ email: 'autre@example.com', fichier, systeme: 'Linux' }) }).then((r) => r.json());
  assert.deepEqual(await demande('Table Analyse.AppImage'), { ok: false, error: 'indisponible' });
  assert.deepEqual(await demande('../cami.sqlite'), { ok: false, error: 'plateforme' });
  assert.deepEqual(await demande('https://github.com/PhilippePerret/TableAnalyse-nodejs/releases/download/v2.1.6/Table-Analyse-2.1.6.dmg'), { ok: false, error: 'plateforme' });
  assert.ok(readFileSync(mailFile, 'utf-8').includes('xattr -dr com.apple.quarantine "/Applications/Table Analyse.app"'));
  // Version HTML (multipart/alternative) : texte demandé, bouton du lien, commande, notes
  const mails = readFileSync(mailFile, 'utf-8');
  assert.match(mails, /Content-Type: multipart\/alternative/);
  const b64 = [...mails.matchAll(/Content-Type: text\/html; charset=UTF-8\r?\nContent-Transfer-Encoding: base64\r?\n\r?\n([A-Za-z0-9+\/=\r\n]+)/g)].map((m) => m[1]);
  assert.ok(b64.length, 'partie HTML');
  // Tous les mails ont une version HTML : celle du mail de téléchargement
  const html = b64.map((b) => Buffer.from(b.replace(/\s/g, ''), 'base64').toString('utf-8')).findLast((h) => h.includes('Télécharger la Table d’analyse'));
  assert.ok(html.includes('Vous avez demandé à télécharger l’application <b>Table d’analyse</b>, voici le lien de téléchargement. Merci de votre intérêt.'));
  assert.match(html, /<a href="https:\/\/www\.analyse-musicale\.fr\/api\/telecharger\.php\?jeton=[0-9a-f]{32}"[^>]*>Télécharger la Table d’analyse<\/a>/);
  assert.ok(html.includes('xattr -dr com.apple.quarantine &quot;/Applications/Table Analyse.app&quot;'));
  assert.ok(html.includes('(2) Lancez l’application Terminal.app avec Spotlight'));
  assert.ok(!/macOS|2\.1\.6/.test(html), 'ni plateforme ni version');
});

test('confirmation de l’inscription : retour à la page d’origine donnée à l’inscription, message (confirmation=ok)', { skip }, async () => {
  const c = client();
  assert.equal((await c.post('compte.php', { action: 'inscription', email: 'retour@example.com', mdp: 'motdepasse', genre: 'F', cgu: true, retour: '/evaluation/?retour=%2Fcours%2Fgroupes%2F' })).ok, true);
  const rep = await c.get(`/api/confirmer.php?jeton=${dernierLien()}`);
  assert.equal(rep.headers.get('location'), '/evaluation/?retour=%2Fcours%2Fgroupes%2F&confirmation=ok');
  // Adresse extérieure refusée : calendrier des Jeudis
  const d = client();
  await d.post('compte.php', { action: 'inscription', email: 'retour2@example.com', mdp: 'motdepasse', genre: 'H', cgu: true, retour: '//pirate.example/' });
  assert.equal((await d.get(`/api/confirmer.php?jeton=${dernierLien()}`)).headers.get('location'), '/jeudis-analyse/?confirmation=ok');
});

test('profil : lecture, enregistrement, mot de passe, nouvelle adresse confirmée par le lien du mail', { skip }, async () => {
  assert.equal((await (await client().get('/api/profil.php')).json()).erreur, 'connexion');
  const c = client();
  await inscrireEtConfirmer(c, 'profil@example.com');
  let r = await (await c.get('/api/profil.php')).json();
  assert.equal(r.profil.email, 'profil@example.com');
  assert.equal((await c.post('profil.php', { action: 'enregistrer', genre: 'F', sms: true, phone: '' })).erreur, 'telephone');
  r = await c.post('profil.php', { action: 'enregistrer', pseudo: 'Pro', prenom: 'Pia', nom: 'Fil', genre: 'F', niveau: 'avance', avertir: false, auditeur: true, sms: true, phone: '0612345678', email: 'profil@example.com' });
  assert.equal(r.ok, true);
  assert.equal(r.mail, false);
  assert.deepEqual([r.profil.pseudo, r.profil.niveau, r.profil.avertir, r.profil.auditeur, r.profil.sms], ['Pro', 'avance', false, true, true]);
  assert.equal((await c.post('profil.php', { action: 'mdp', actuel: 'faux', nouveau: 'autre' })).erreur, 'mdp_actuel');
  assert.equal((await c.post('profil.php', { action: 'mdp', actuel: 'motdepasse', nouveau: 'nouveau-mdp' })).ok, true);
  assert.equal((await client().post('compte.php', { action: 'connexion', email: 'profil@example.com', mdp: 'nouveau-mdp' })).ok, true);
  // Nouvelle adresse : active seulement au clic sur le lien envoyé à cette adresse
  r = await c.post('profil.php', { action: 'enregistrer', genre: 'F', sms: true, phone: '0612345678', email: 'nouvelle@example.com' });
  assert.equal(r.mail, true);
  assert.equal(r.profil.email, 'profil@example.com');
  assert.equal(r.profil.email_attente, 'nouvelle@example.com');
  assert.match(readFileSync(mailFile, 'utf-8'), /To: nouvelle@example\.com/);
  const rep = await c.get(`/api/confirmer.php?jeton=${dernierLien()}`);
  assert.equal(rep.headers.get('location'), '/profil/?confirmation=adresse');
  r = await (await c.get('/api/profil.php')).json();
  assert.equal(r.profil.email, 'nouvelle@example.com');
  assert.equal(r.profil.email_attente, '');  // Alertes par SMS retirées (les autres tests comptent les SMS envoyés)
  assert.equal((await c.post('profil.php', { action: 'enregistrer', genre: 'F', sms: false, phone: '', email: 'nouvelle@example.com' })).ok, true);
});

test('changement d’adresse : jeton propre (ni inscription ni mot de passe), adresse déjà prise refusée', { skip }, async () => {
  const c = client();
  await inscrireEtConfirmer(c, 'chg1@example.com');
  await inscrireEtConfirmer(client(), 'chg-prise@example.com');
  await c.post('profil.php', { action: 'enregistrer', genre: 'F', email: 'chg-cible@example.com' });
  const jetonAdresse = dernierLien();
  let r = await (await c.get('/api/profil.php')).json();
  assert.equal(r.profil.email, 'chg1@example.com');
  // Jeton de l'adresse : jamais utilisable pour choisir un mot de passe
  assert.notEqual((await client().post('cours.php', { action: 'definir_mdp', jeton: jetonAdresse, mdp: 'pirate' })).ok, true);
  // Lien sans connexion : adresse changée, visiteur non identifié
  const inconnu = client();
  assert.equal((await inconnu.get(`/api/confirmer.php?jeton=${jetonAdresse}`)).headers.get('location'), '/profil/?confirmation=adresse');
  assert.equal((await (await inconnu.get('/api/profil.php')).json()).erreur, 'connexion');
  // Adresse prise entre-temps : refus signalé, adresse inchangée
  await c.post('profil.php', { action: 'enregistrer', genre: 'F', email: 'chg-libre@example.com' });
  const j2 = dernierLien();
  await inscrireEtConfirmer(client(), 'chg-libre@example.com');
  assert.equal((await client().get(`/api/confirmer.php?jeton=${j2}`)).headers.get('location'), '/profil/?confirmation=adresse-prise');
  r = await (await c.get('/api/profil.php')).json();
  assert.equal(r.profil.email, 'chg-cible@example.com');
});

test('retour après confirmation : jamais un autre site (//, \\)', { skip }, async () => {
  const d = client();
  await d.post('compte.php', { action: 'inscription', email: 'retour3@example.com', mdp: 'motdepasse', genre: 'H', cgu: true, retour: '/\\pirate.example/' });
  assert.equal((await d.get(`/api/confirmer.php?jeton=${dernierLien()}`)).headers.get('location'), '/jeudis-analyse/?confirmation=ok');
});

test('moi.php : identifiant du compte (propriétaire des résultats d’évaluation du navigateur)', { skip }, async () => {
  const admin = await adminConnecte();
  const moi = await (await admin.get('/api/moi.php')).json();
  assert.equal(typeof moi.compte, 'number');
  assert.equal((await (await client().get('/api/moi.php')).json()).compte, null);
});

test('tous les mails : version mise en page (gabarit commun) en plus du texte', { skip }, async () => {
  const avant = readFileSync(mailFile, 'utf-8').length;
  const c = client();
  assert.equal((await c.post('compte.php', { action: 'inscription', email: 'gabarit@example.com', mdp: 'motdepasse', genre: 'F', cgu: true })).ok, true);
  const mail = readFileSync(mailFile, 'utf-8').slice(avant);
  assert.match(mail, /Content-Type: multipart\/alternative/);
  assert.match(mail, /Content-Type: text\/plain; charset=UTF-8/);
  const b64 = mail.match(/Content-Type: text\/html; charset=UTF-8\r?\nContent-Transfer-Encoding: base64\r?\n\r?\n([A-Za-z0-9+\/=\r\n]+)/)[1];
  const html = Buffer.from(b64.replace(/\s/g, ''), 'base64').toString('utf-8');
  assert.ok(html.includes('CLASSE D’ANALYSE MUSICALE'));
  assert.match(html, /<a href="[^"]*confirmer\.php\?jeton=[0-9a-f]{32}"[^>]*>Je confirme mon adresse mail<\/a>/);
  assert.ok(!html.includes('{contenu}') && !html.includes('//'.repeat(1) + ' Gabarit'));
});

test('téléchargement direct d’un visiteur identifié enregistré', { skip }, async () => {
  const c = client();
  await c.post('compte.php', { action: 'connexion', email: 'membre@example.com', mdp: 'motdepasse' });
  await verifierFichierTA(await c.get(`/api/telecharger.php?fichier=${encodeURIComponent(FICHIER_TA)}&systeme=macOS`));
  const p = personne(await liste(await adminConnecte()), 'membre@example.com');
  assert.equal(p.telechargements[0].systeme, 'macOS');
  // Second téléchargement direct = actualisation : sans avis à Philippe (issue #53)
  const avis = () => (readFileSync(mailFile, 'utf-8').match(/Adresse : membre@example\.com/g) || []).length;
  const avant = avis();
  await verifierFichierTA(await c.get(`/api/telecharger.php?fichier=${encodeURIComponent(FICHIER_TA)}&systeme=macOS`));
  assert.equal(avis(), avant);
  assert.ok(p.telechargements[0].telecharge_le);
  assert.equal(p.inscription.confirme, true);
  // Anonyme : rien d'enregistré
  assert.equal((await client().get(`/api/telecharger.php?fichier=${encodeURIComponent(FICHIER_TA)}`)).headers.get('location'), '/table-analyse/');
});

test('nombre de téléchargements : chaque téléchargement effectif compte (issue #29)', { skip }, async () => {
  const nombre = async () => (await (await fetch(`${base}/api/telechargements.php`)).json()).nombre;
  const avant = await nombre();
  await fetch(`${base}/telechargement.php`, { method: 'POST', body: new URLSearchParams({ email: 'compte@example.com', fichier: FICHIER_TA, systeme: 'Linux' }) });
  assert.equal(await nombre(), avant);
  const jeton = dernierLienTA();
  await verifierFichierTA(await client().get(`/api/telecharger.php?jeton=${jeton}`));
  assert.equal(await nombre(), avant + 1);
  // Même lien réutilisé : chaque téléchargement compte
  await verifierFichierTA(await client().get(`/api/telecharger.php?jeton=${jeton}`));
  assert.equal(await nombre(), avant + 2);
});

test('actualisation de la Table d’analyse : version enregistrée, sans avis à Philippe (issue #53)', { skip }, async () => {
  const avis = () => (readFileSync(mailFile, 'utf-8').match(/Adresse : actu@example\.com/g) || []).length;
  await fetch(`${base}/telechargement.php`, { method: 'POST', body: new URLSearchParams({ email: 'actu@example.com', fichier: FICHIER_TA, systeme: 'macOS' }) });
  const jeton = dernierLienTA();
  const avant = avis();
  await verifierFichierTA(await client().get(`/api/telecharger.php?jeton=${jeton}`));
  assert.equal(avis(), avant + 1);   // téléchargement mené à son terme : signalé
  writeFileSync(join(tmp, 'table-analyse', 'version'), '2.2.0\n');
  try {
    await verifierFichierTA(await client().get(`/api/telecharger.php?jeton=${jeton}`));
    assert.equal(avis(), avant + 1);   // actualisation par le même lien : rien
    const t = personne(await liste(await adminConnecte()), 'actu@example.com').telechargements[0];
    assert.equal(t.version, '2.2.0');
    assert.match(t.actualise_le, /^\d{4}-\d{2}-\d{2} /);
    // Nouvelle demande de lien par la même adresse : actualisation aussi
    await fetch(`${base}/telechargement.php`, { method: 'POST', body: new URLSearchParams({ email: 'actu@example.com', fichier: FICHIER_TA, systeme: 'macOS' }) });
    const avantNouveau = avis();
    await verifierFichierTA(await client().get(`/api/telecharger.php?jeton=${dernierLienTA()}`));
    assert.equal(avis(), avantNouveau);
  } finally {
    writeFileSync(join(tmp, 'table-analyse', 'version'), '2.1.6\n');
  }
});

test('liste des adresses refusée à un non-administrateur', { skip }, async () => {
  assert.equal((await client().get('/api/personnes.php')).status, 403);
  const c = client();
  await c.post('compte.php', { action: 'connexion', email: 'membre@example.com', mdp: 'motdepasse' });
  assert.equal((await c.post('personnes.php', { action: 'supprimer', emails: ['lecteur@example.com'] })).status, 403);
});

test('administrateur : ajout à la main, message avec pièce jointe, suppression', { skip }, async () => {
  const admin = await adminConnecte();
  let r = await admin.post('personnes.php', { action: 'ajouter', comme: 'telechargement', email: 'main@example.com', systeme: 'Linux', version: '2.0', date: '2026-11-01' });
  assert.equal(r.ok, true);
  assert.equal((await admin.post('personnes.php', { action: 'ajouter', comme: 'telechargement', email: 'x@example.com', systeme: 'Linux', version: 'v2', date: '2026-11-01' })).erreur, 'version');
  assert.equal((await admin.post('personnes.php', { action: 'ajouter', comme: 'telechargement', email: 'x@example.com', systeme: 'Linux', version: '2', date: '2999-01-01' })).erreur, 'date');
  r = await admin.post('personnes.php', { action: 'ajouter', comme: 'inscrit', email: 'ami@example.com', pseudo: 'Ami', genre: 'F', avertir: true });
  assert.equal(r.ok, true);
  assert.equal((await admin.post('personnes.php', { action: 'ajouter', comme: 'inscrit', email: 'ami@example.com', genre: 'N' })).erreur, 'existe');
  assert.equal((await admin.post('personnes.php', { action: 'ajouter', comme: 'inscrit', email: 'autre@example.com' })).erreur, 'genre');

  r = await admin.post('personnes.php', { action: 'ajouter', comme: 'contact', email: 'seul@example.com', pseudo: 'Seul', genre: 'H' });
  assert.equal(r.ok, true);
  assert.equal((await admin.post('personnes.php', { action: 'ajouter', comme: 'contact', email: 'seul@example.com', genre: 'H' })).erreur, 'existe');
  assert.equal((await admin.post('personnes.php', { action: 'ajouter', comme: 'contact', email: 'seul2@example.com' })).erreur, 'genre');

  let l = await liste(admin);
  assert.deepEqual([personne(l, 'seul@example.com').contact.pseudo, personne(l, 'seul@example.com').contact.genre], ['Seul', 'H']);
  const t = personne(l, 'main@example.com').telechargements[0];
  assert.deepEqual([t.systeme, t.version, t.telecharge_le, t.source], ['Linux', '2.0', '2026-11-01', 'main']);
  assert.equal(personne(l, 'ami@example.com').inscription.source, 'main');
  assert.equal(personne(l, 'ami@example.com').inscription.avertir, true);

  // Personne saisie à la main : peut ensuite s'inscrire elle-même
  assert.equal((await client().post('compte.php', { action: 'inscription', email: 'ami@example.com', mdp: 'motdepasse', genre: 'F', cgu: true })).ok, true);

  const form = new FormData();
  form.append('action', 'envoyer');
  form.append('emails', JSON.stringify(['main@example.com', 'ami@example.com']));
  form.append('objet', 'Nouvelle version');
  form.append('message', 'Bonjour,\nLa version 2.2 est sortie.');
  form.append('piece', new Blob(['contenu joint']), 'notes.txt');
  const avant = readFileSync(mailFile, 'utf-8').length;
  r = await admin.multipart('personnes.php', form);
  assert.equal(r.ok, true);
  assert.equal(r.envoyes, 2);
  const mails = readFileSync(mailFile, 'utf-8').slice(avant);
  assert.equal(mails.match(/filename\*=UTF-8''notes\.txt/g).length, 2);
  assert.match(mails, /Reply-To: philippe\.perret@analyse-musicale\.fr/);
  assert.match(mails, /La version 2\.2 est sortie/);
  assert.match(mails, new RegExp(Buffer.from('contenu joint').toString('base64')));

  r = await admin.post('personnes.php', { action: 'supprimer', emails: ['main@example.com', 'ami@example.com', 'seul@example.com', 'philippe.perret@analyse-musicale.fr'] });
  assert.equal(r.supprimees, 3);
  l = await liste(admin);
  // Téléchargements conservés : l'adresse reste listée par son historique seul
  const gardee = personne(l, 'main@example.com');
  assert.equal(gardee.inscription, null);
  assert.equal(gardee.telechargements.length, 1);
  assert.equal(personne(l, 'ami@example.com'), undefined);
  assert.equal(personne(l, 'seul@example.com'), undefined);
  assert.ok(personne(l, 'philippe.perret@analyse-musicale.fr'));
});

test('conservation : données sans contact depuis 3 ans supprimées à la connexion', { skip }, async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const admin = await adminConnecte();
  await admin.post('personnes.php', { action: 'ajouter', comme: 'contact', email: 'vieux@example.com', genre: 'N' });
  await admin.post('personnes.php', { action: 'ajouter', comme: 'contact', email: 'recent@example.com', genre: 'N' });
  const db = new DatabaseSync(join(tmp, 'cami.sqlite'));
  db.prepare("UPDATE contacts SET cree_le = '2020-01-01 00:00:00' WHERE email = 'vieux@example.com'").run();
  db.close();
  await adminConnecte();
  const l = await liste(admin);
  assert.equal(personne(l, 'vieux@example.com'), undefined);
  assert.ok(personne(l, 'recent@example.com'));
});

test('invitations : enregistrement, programmation, envoi immédiat, envoi programmé, suppression', { skip }, async () => {
  assert.equal((await client().get('/api/invitations.php')).status, 403);
  const admin = await adminConnecte();
  const futur = new Date(Date.now() + 86400000).toLocaleDateString('sv') + ' 09:00';
  let r = await admin.post('invitations.php', { action: 'enregistrer', objet: 'Invitation', message: 'Venez !', adresses: [{ email: 'Invite1@Example.com', genre: 'f' }, { email: 'invite1@example.com', genre: 'F' }, { email: 'invite2@example.com', genre: 'H' }], programmee_le: futur });
  assert.equal(r.ok, true);
  assert.deepEqual(r.invitation.adresses, [{ email: 'invite1@example.com', genre: 'F' }, { email: 'invite2@example.com', genre: 'H' }]);
  assert.equal(r.invitation.programmee_le, futur);
  const id = r.invitation.id;
  assert.equal((await admin.post('invitations.php', { action: 'enregistrer', objet: 'X', message: 'Y', adresses: [{ email: 'a@example.com', genre: 'H' }], programmee_le: '2000-01-01 09:00' })).erreur, 'passe');
  assert.equal((await admin.post('invitations.php', { action: 'enregistrer', objet: 'X', message: 'Y', adresses: [{ email: 'a@example.com' }] })).erreur, 'adresses');
  assert.equal((await admin.post('invitations.php', { action: 'enregistrer', objet: 'X', message: 'Y', adresses: [{ email: 'pas-une-adresse', genre: 'H' }] })).erreur, 'adresses');

  // Modification : même invitation
  r = await admin.post('invitations.php', { action: 'enregistrer', id, objet: 'Invitation modifiée', message: 'Ch[er|ère] ami[|e], venez !', adresses: [{ email: 'invite1@example.com', genre: 'F' }], programmee_le: '' });
  assert.equal(r.invitation.id, id);
  assert.equal(r.invitation.programmee_le, null);

  // Envoi immédiat
  const avant = readFileSync(mailFile, 'utf-8').length;
  r = await admin.post('invitations.php', { action: 'envoyer', id, objet: 'Invitation modifiée', message: 'Ch[er|ère] ami[|e], venez !', adresses: [{ email: 'invite1@example.com', genre: 'F' }] });
  assert.equal(r.invitation.envoyes, 1);
  assert.ok(r.invitation.envoyee_le);
  assert.match(readFileSync(mailFile, 'utf-8').slice(avant), /To: invite1@example\.com/);
  assert.match(readFileSync(mailFile, 'utf-8').slice(avant), /Chère amie, venez !/);
  // Sauvegarde de l'invitation envoyée
  const sauvegardes = readdirSync(join(tmp, 'sauvegardes', 'invitations'));
  assert.ok(sauvegardes.some((f) => new RegExp(`^${id}-\\d{4}-\\d{2}-\\d{2}-\\d{6}\\.json$`).test(f)));
  // Copie systématique à l'administrateur
  assert.match(readFileSync(mailFile, 'utf-8').slice(avant), /To: philippe\.perret@analyse-musicale\.fr[\s\S]*\[Copie\]/);
  assert.deepEqual(r.invitation.adresses, []);
  assert.deepEqual(r.invitation.invites.map((d) => d.email), ['invite1@example.com']);

  // Invitation envoyée : même invitation, nouvelles adresses ; adresse administrateur jamais mémorisée
  r = await admin.post('invitations.php', { action: 'envoyer', id, objet: 'Invitation modifiée', message: 'Ch[er|ère] ami[|e], venez !', adresses: [{ email: 'invite3@example.com', genre: 'H' }, { email: 'Philippe.Perret@analyse-musicale.fr', genre: 'H' }] });
  assert.equal(r.invitation.id, id);
  assert.equal(r.invitation.envoyes, 1);
  assert.deepEqual(r.invitation.invites.map((d) => d.email).sort(), ['invite1@example.com', 'invite3@example.com']);
  // Envoi sans adresse : refusé ; enregistrement du seul texte : accepté
  assert.equal((await admin.post('invitations.php', { action: 'envoyer', id, objet: 'X', message: 'Y', adresses: [] })).erreur, 'adresses');
  assert.equal((await admin.post('invitations.php', { action: 'enregistrer', id, objet: 'Invitation modifiée', message: 'Ch[er|ère] ami[|e], venez !', adresses: [] })).invitation.id, id);
  // Nouvelle invitation demandée explicitement
  r = await admin.post('invitations.php', { action: 'enregistrer', id, nouvelle: true, objet: 'Copie', message: 'Venez !', adresses: [{ email: 'invite1@example.com', genre: 'F' }] });
  assert.notEqual(r.invitation.id, id);

  // Envoi programmé arrivé à échéance : script de la tâche planifiée
  const { DatabaseSync } = await import('node:sqlite').catch(() => ({}));
  if (DatabaseSync) {
    const bd = new DatabaseSync(join(tmp, 'cami.sqlite'));
    bd.prepare("UPDATE invitations SET programmee_le = '2000-01-01 09:00' WHERE id = ?").run(r.invitation.id);
    const sortie = spawnSync('php', ['-d', `sendmail_path=cat >> ${mailFile}`, join(DIST, 'api', '_taches.php')], { env: { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite') }, encoding: 'utf-8' });
    assert.match(sortie.stdout, /invitations programmées : 1/);
    const l = (await (await admin.get('/api/invitations.php')).json()).invitations;
    assert.ok(l.find((i) => i.id === r.invitation.id).envoyee_le);
    // Invités consignés : une ligne par personne et par invitation envoyée
    const invites = bd.prepare('SELECT email, genre, invitation_id FROM invites WHERE email = ? ORDER BY invitation_id').all('invite1@example.com');
    assert.deepEqual(invites.map((x) => [x.genre, x.invitation_id]), [['F', id], ['F', r.invitation.id]]);
    bd.close();
  }

  r = await admin.post('invitations.php', { action: 'supprimer', id });
  assert.equal(r.ok, true);
  assert.equal((await (await admin.get('/api/invitations.php')).json()).invitations.some((i) => i.id === id), false);
  // Script de la tâche planifiée : inaccessible par le web
  assert.equal((await client().get('/api/_taches.php')).status, 404);
});

test('alertes des directs : 3 jours, 1 jour, 1 heure avant ; refus pour la session ou pour toujours', { skip }, async () => {
  const admin = await adminConnecte();
  const jour = jeudiFutur(6);
  const seance = { action: 'enregistrer', vignette: 'Vignette', jour, compositeur: 'Bach', oeuvre: 'Prélude', analyste: '', debut: '19:00', fin: '22:00', youtube: '' };
  let r = await admin.post('seance.php', seance);
  assert.equal(r.ok, true);
  await admin.post('personnes.php', { action: 'ajouter', comme: 'contact', email: 'contact-alerte@example.com', pseudo: 'Flo', genre: 'F' });
  const decale = (jours, heure) => { const d = new Date(`${jour}T12:00:00`); d.setDate(d.getDate() + jours); return `${d.toLocaleDateString('sv')} ${heure}`; };
  const taches = (maintenant) => spawnSync('php', ['-d', `sendmail_path=cat >> ${mailFile}`, join(DIST, 'api', '_taches.php')], {
    env: { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite'), CAMI_MAINTENANT: maintenant }, encoding: 'utf-8',
  });
  // Mails reçus depuis `avant`, par destinataire
  const recus = (avant) => readFileSync(mailFile, 'utf-8').slice(avant).split(/(?=^To: )/m).filter((m) => m.startsWith('To: '));
  const pour = (mails, email) => mails.find((m) => m.startsWith(`To: ${email}\r\n`));

  // Rien une semaine avant
  let avant = readFileSync(mailFile, 'utf-8').length;
  taches(decale(-7, '12:00'));
  assert.equal(recus(avant).length, 0);

  // Jeudi sans lien de direct : aucune alerte (issue #2 des Jeudis)
  avant = readFileSync(mailFile, 'utf-8').length;
  taches(decale(-2, '11:00'));
  assert.equal(recus(avant).length, 0);
  assert.equal((await admin.post('seance.php', { ...seance, youtube: 'https://youtube.com/live/alerte' })).ok, true);

  // 3 jours avant : tout le monde (inscrits, contacts, invités, téléchargements)
  avant = readFileSync(mailFile, 'utf-8').length;
  taches(decale(-2, '12:00'));
  let mails = recus(avant);
  for (const e of ['membre@example.com', 'contact-alerte@example.com', 'invite1@example.com', 'lecteur@example.com']) assert.ok(pour(mails, e), e);
  const flo = pour(mails, 'contact-alerte@example.com');
  assert.match(flo, /Bonjour Flo,/);
  assert.match(flo, /de 19 h à 22 h/);
  assert.doesNotMatch(flo, /\[[^\]\n]*\|[^\]\n]*\]/);   // marqueurs de genre résolus
  assert.doesNotMatch(flo, /YouTube/);
  // Version HTML (modèle B, issue #34) : logo, encadré de la date, bloc anti-spam avec les deux liens l'un sous l'autre
  const html = Buffer.from(flo.split('Content-Transfer-Encoding: base64\r\n\r\n')[1].split('--cami-')[0].replace(/\s/g, ''), 'base64').toString('utf-8');
  assert.match(html, /logo-carres-lettres-portee-200\.jpg/);
  assert.match(html, /LES JEUDIS DE L’ANALYSE/);
  assert.match(html, /Jeudi \d+ \S+ \d{4}<br><span[^>]*>de 19 h à 22 h<\/span>/);
  assert.match(html, /spectatrices/);
  assert.match(html, /BLOC ANTI-SPAM<\/p>\n<a href="https:\/\/www\.analyse-musicale\.fr\/api\/alertes\.php\?email=[^"]+&amp;jour=\d{4}-\d{2}-\d{2}&amp;cle=[0-9a-f]+"[^>]*>Ne plus recevoir d’alerte pour cette session<\/a><br>\n<a href="[^"]+jour=&amp;cle=[0-9a-f]+"[^>]*>Ne plus jamais recevoir/);
  assert.doesNotMatch(html, /YouTube|\{[\w-]+\}|\[[^\]\n]*\|[^\]\n]*\]/);
  assert.match(pour(mails, 'lecteur@example.com'), /Bonjour,\n/);
  // Une seule fois par palier
  avant = readFileSync(mailFile, 'utf-8').length;
  taches(decale(-2, '12:05'));
  assert.equal(recus(avant).length, 0);

  // Refus pour cette session (lien du mail)
  const lienSession = flo.match(/https:\/\/www\.analyse-musicale\.fr(\/api\/alertes\.php\?email=[^\s]+&jour=\d{4}-\d{2}-\d{2}&cle=[0-9a-f]+)/)[1];
  let rep = await client().get(lienSession);
  assert.equal(rep.headers.get('location'), '/jeudis-analyse/?alertes=session');
  assert.equal((await client().get(lienSession.replace(/cle=[0-9a-f]+/, 'cle=' + '0'.repeat(32)))).headers.get('location'), '/jeudis-analyse/?alertes=invalide');
  // Refus pour toujours
  const lienJamais = pour(mails, 'invite1@example.com').match(/https:\/\/www\.analyse-musicale\.fr(\/api\/alertes\.php\?email=[^\s]+&jour=&cle=[0-9a-f]+)/)[1];
  rep = await client().get(lienJamais);
  assert.equal(rep.headers.get('location'), '/jeudis-analyse/?alertes=jamais');

  // 1 jour avant : sans les refus
  avant = readFileSync(mailFile, 'utf-8').length;
  taches(decale(-1, '19:30'));
  mails = recus(avant);
  assert.ok(pour(mails, 'membre@example.com'));
  assert.equal(pour(mails, 'contact-alerte@example.com'), undefined);
  assert.equal(pour(mails, 'invite1@example.com'), undefined);

  // 1 heure avant : sans lien de refus pour la session
  avant = readFileSync(mailFile, 'utf-8').length;
  taches(decale(0, '18:10'));
  mails = recus(avant);
  const dernier = pour(mails, 'membre@example.com');
  assert.ok(dernier);
  assert.doesNotMatch(dernier, /pour cette session/);
  assert.match(dernier, /plus jamais recevoir/);
});

// --- Cours (issue #13) ---

test('user ajouté par l’administrateur (issue #45) : inscription possible, mot de passe actif après confirmation', { skip }, async () => {
  const admin = await adminConnecte();
  assert.equal((await admin.post('cours.php', { action: 'eleve_ajouter', email: 'ajoute45@example.com', pseudo: 'Paul', genre: 'H' })).ok, true);
  const c = client();
  const r = await c.post('compte.php', { action: 'inscription', email: 'ajoute45@example.com', mdp: 'nouveaumdp', genre: 'H', cgu: true });
  assert.equal(r.ok, true);
  assert.equal((await c.post('compte.php', { action: 'connexion', email: 'ajoute45@example.com', mdp: 'nouveaumdp' })).erreur, 'identifiants');
  const rep = await c.get(`/api/confirmer.php?jeton=${dernierLien()}`);
  assert.equal(rep.status, 303);
  assert.equal((await client().post('compte.php', { action: 'connexion', email: 'ajoute45@example.com', mdp: 'nouveaumdp' })).ok, true);
  // Identifié une fois : nouvelle inscription refusée
  assert.equal((await client().post('compte.php', { action: 'inscription', email: 'ajoute45@example.com', mdp: 'autremdp1', genre: 'H', cgu: true })).erreur, 'existe');
});

test('cours : élèves, disponibilités, placement, demandes, rendez-vous régulier, délais, rappels', { skip }, async () => {
  const admin = await adminConnecte();
  const cours = async (c) => (await c.get('/api/cours.php')).json();
  const jourDans = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv'); };
  const J = jourDans(21);

  assert.equal((await cours(client())).acces, false);

  // Disponibilités générales : tous les jours de 9 h à 18 h
  let r = await admin.post('cours.php', { action: 'dispos_enregistrer', semaine: '', creneaux: [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, debut: '09:00', fin: '18:00' })) });
  assert.equal(r.ok, true);
  assert.equal((await admin.post('cours.php', { action: 'dispos_enregistrer', semaine: '', creneaux: [{ jour: 1, debut: '12:00', fin: '10:00' }] })).erreur, 'creneau');

  // Inscription d'un élève : mail avec lien de choix du mot de passe
  r = await admin.post('cours.php', { action: 'eleve_ajouter', email: 'Eleve1@example.com', pseudo: 'Léa', genre: 'F' });
  assert.equal(r.ok, true);
  assert.equal((await admin.post('cours.php', { action: 'eleve_ajouter', email: 'eleve1@example.com' })).erreur, 'existe');
  // Élève signalé dans la liste des adresses de /admin/
  const adresses = (await (await admin.get('/api/personnes.php')).json()).personnes;
  assert.equal(adresses.find((p) => p.email === 'eleve1@example.com').eleve, true);
  assert.equal(adresses.find((p) => p.email === 'philippe.perret@analyse-musicale.fr').eleve, false);
  // Case « Envoyer le mail de bienvenue » décochée : aucun mail (issue #19)
  r = await admin.post('cours.php', { action: 'eleve_ajouter', email: 'sansmail@example.com', bienvenue: false });
  assert.equal(r.ok, true);
  assert.equal(readFileSync(mailFile, 'utf-8').includes('sansmail@example.com'), false);
  assert.equal((await admin.post('cours.php', { action: 'eleve_retirer', id: r.id })).ok, true);
  // Menu « inactif » : élève inactif, aucun mail même case cochée
  r = await admin.post('cours.php', { action: 'eleve_ajouter', email: 'inactif@example.com', actif: false, bienvenue: true });
  assert.equal(r.ok, true);
  assert.equal(readFileSync(mailFile, 'utf-8').includes('inactif@example.com'), false);
  assert.equal((await cours(admin)).eleves.find((x) => x.id === r.id).actif, false);
  assert.equal((await admin.post('cours.php', { action: 'eleve_retirer', id: r.id })).ok, true);
  const jeton = [...readFileSync(mailFile, 'utf-8').matchAll(/cours\/student\/\?jeton=([0-9a-f]{32})/g)].pop()[1];
  assert.match(readFileSync(mailFile, 'utf-8'), /inscrite comme élève/);
  const eleve = client();
  assert.equal((await eleve.post('cours.php', { action: 'definir_mdp', jeton, mdp: '' })).erreur, 'mdp');   // mot de passe vide ; aucune longueur minimale
  assert.equal((await eleve.post('cours.php', { action: 'definir_mdp', jeton, mdp: 'motdepasse' })).ok, true);
  assert.equal((await eleve.post('cours.php', { action: 'definir_mdp', jeton, mdp: 'motdepasse' })).erreur, 'jeton');
  let e = await cours(eleve);
  assert.equal(e.acces, true);
  assert.equal(e.admin, false);
  assert.equal(e.groupes.length, 1);
  assert.deepEqual(e.rappels, [1440, 60]);
  const gid = e.groupes[0].id;

  // Un autre élève : ses cours apparaissent à Léa comme simples créneaux occupés
  await admin.post('cours.php', { action: 'eleve_ajouter', email: 'eleve2@example.com', pseudo: 'Max', genre: 'H' });
  const gMax = (await cours(admin)).groupes.find((g) => g.nom === 'Max').id;
  assert.equal((await admin.post('cours.php', { action: 'cours_enregistrer', groupe: gMax, debut: `${J} 15:00`, duree: 60, oeuvres: 'Secret' })).ok, true);
  e = await cours(eleve);
  assert.equal(e.cours.length, 0);
  assert.deepEqual(e.occupes, [{ debut: `${J} 15:00`, duree: 60 }]);
  assert.equal(JSON.stringify(e).includes('Secret'), false);

  // Case « Informer l'élève de ce cours » : cochée → mail avec lien vers le cours ; décochée → aucun mail
  let avantMail = readFileSync(mailFile, 'utf-8').length;
  r = await admin.post('cours.php', { action: 'cours_enregistrer', groupe: gid, debut: `${J} 09:00`, duree: 30, informer: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.informes, [{ nom: 'Léa', genre: 'F' }]);   // message « Léa a été informée. » (issue #36)
  assert.match(readFileSync(mailFile, 'utf-8').slice(avantMail), new RegExp(`cours/student/\\?cours=${r.id}`));
  assert.equal((await admin.post('cours.php', { action: 'cours_supprimer', id: r.id })).ok, true);
  avantMail = readFileSync(mailFile, 'utf-8').length;
  r = await admin.post('cours.php', { action: 'cours_enregistrer', groupe: gid, debut: `${J} 09:00`, duree: 30, informer: false });
  assert.equal(r.ok, true);
  assert.deepEqual(r.informes, []);
  assert.equal(readFileSync(mailFile, 'utf-8').slice(avantMail).includes('Nouveau cours'), false);
  // Modification : case décochée → aucun mail ; cochée → élève informé (issue #52)
  avantMail = readFileSync(mailFile, 'utf-8').length;
  let m = await admin.post('cours.php', { action: 'cours_enregistrer', id: r.id, groupe: gid, debut: `${J} 09:30`, duree: 30, informer: false });
  assert.deepEqual(m.informes, []);
  assert.equal(readFileSync(mailFile, 'utf-8').length, avantMail);
  m = await admin.post('cours.php', { action: 'cours_enregistrer', id: r.id, groupe: gid, debut: `${J} 09:00`, duree: 30, informer: true });
  assert.deepEqual(m.informes, [{ nom: 'Léa', genre: 'F' }]);
  assert.equal((await admin.post('cours.php', { action: 'cours_supprimer', id: r.id })).ok, true);

  // Programme : enregistré tout de suite ; Travail effectué : ignoré tant que le cours n'a pas eu lieu
  r = await admin.post('cours.php', { action: 'cours_enregistrer', groupe: gid, debut: `${J} 09:00`, duree: 30, informer: false, programme: 'Prog', travail: 'Trop tôt' });
  let c = (await cours(admin)).cours.find((x) => x.id === r.id);
  assert.equal(c.programme, 'Prog');
  assert.equal(c.travail, '');
  assert.equal((await admin.post('cours.php', { action: 'cours_enregistrer', id: r.id, groupe: gid, debut: `${J} 09:00`, duree: 30, programme: 'Prog 2', travail: 'Toujours trop tôt' })).ok, true);
  c = (await cours(admin)).cours.find((x) => x.id === r.id);
  assert.equal(c.programme, 'Prog 2');
  assert.equal(c.travail, '');
  assert.equal((await admin.post('cours.php', { action: 'cours_enregistrer', id: r.id, groupe: gid, debut: `${jourDans(-3)} 09:00`, duree: 30, programme: 'Prog 2', travail: 'Fait' })).ok, true);
  assert.equal((await cours(admin)).cours.find((x) => x.id === r.id).travail, 'Fait');
  // « Travail effectué » : jamais transmis à l'élève
  c = (await cours(eleve)).cours.find((x) => x.id === r.id);
  assert.equal(c.programme, 'Prog 2');
  assert.equal('travail' in c, false);
  assert.equal(JSON.stringify(await cours(eleve)).includes('Fait'), false);
  assert.equal((await admin.post('cours.php', { action: 'cours_supprimer', id: r.id })).ok, true);

  // Cours accordé (à placer par l'élève)
  r = await admin.post('cours.php', { action: 'cours_enregistrer', groupe: gid, a_placer: true, duree: 60 });
  assert.equal(r.ok, true);
  const accorde = r.id;
  assert.equal((await eleve.post('cours.php', { action: 'placer', id: accorde, debut: `${J} 18:00` })).erreur, 'indisponible');
  assert.equal((await eleve.post('cours.php', { action: 'placer', id: accorde, debut: `${J} 15:30` })).erreur, 'occupe');
  assert.equal((await eleve.post('cours.php', { action: 'placer', id: accorde, debut: `${J} 10:10` })).erreur, 'debut');
  assert.equal((await eleve.post('cours.php', { action: 'placer', id: accorde, debut: `${J} 10:00` })).ok, true);
  e = await cours(eleve);
  assert.equal(e.cours.find((c) => c.id === accorde).statut, 'place');

  // Demande de cours : refusée avec une raison, puis retirée
  r = await eleve.post('cours.php', { action: 'demander', groupe: gid, debut: `${J} 13:00`, duree: 90 });
  assert.equal(r.ok, true);
  assert.equal((await eleve.post('cours.php', { action: 'demander', groupe: gid, debut: `${J} 14:00`, duree: 30 })).erreur, 'occupe');
  assert.equal((await eleve.post('cours.php', { action: 'demander', groupe: gMax, debut: `${J} 16:00`, duree: 30 })).erreur, 'groupe');
  const demande = (await cours(admin)).cours.find((c) => c.statut === 'demande');
  assert.equal((await eleve.post('cours.php', { action: 'demande_repondre', id: demande.id, accepter: true })).erreur, 'action');
  assert.equal((await admin.post('cours.php', { action: 'demande_repondre', id: demande.id, accepter: false, raison: 'Concert ce jour-là' })).ok, true);
  assert.match(readFileSync(mailFile, 'utf-8'), /Raison : Concert ce jour-là/);
  e = await cours(eleve);
  assert.equal(e.cours.find((c) => c.id === demande.id).statut, 'refuse');
  assert.equal((await eleve.post('cours.php', { action: 'annuler', id: demande.id })).ok, true);

  // Une demi-heure au moins entre deux cours (issue #57) : 16:00 refusé après le cours de 15:00–16:00
  assert.equal((await eleve.post('cours.php', { action: 'demander', groupe: gid, debut: `${J} 16:00`, duree: 60 })).erreur, 'occupe');
  // Demande acceptée
  await eleve.post('cours.php', { action: 'demander', groupe: gid, debut: `${J} 16:30`, duree: 60 });
  const d2 = (await cours(admin)).cours.find((c) => c.statut === 'demande');
  await admin.post('cours.php', { action: 'demande_repondre', id: d2.id, accepter: true });
  assert.equal((await cours(eleve)).cours.find((c) => c.id === d2.id).statut, 'place');

  // Rendez-vous régulier : toutes les semaines pendant 3 semaines → 4 cours ; suppression de la série
  const R = jourDans(40);
  r = await admin.post('cours.php', { action: 'cours_enregistrer', groupe: gid, debut: `${R} 11:00`, duree: 45, recurrence: { frequence: 1, unite: 'semaine', jusqu_au: jourDans(61) } });
  assert.equal(r.nombre, 4);
  const serie = (await cours(eleve)).cours.filter((c) => c.serie);
  assert.equal(serie.length, 4);
  assert.equal(serie[1].debut, `${jourDans(47)} 11:00`);
  assert.equal((await admin.post('cours.php', { action: 'cours_supprimer', id: serie[1].id, serie: true, prevenir: true })).nombre, 3);
  assert.equal((await cours(eleve)).cours.filter((c) => c.serie).length, 1);

  // Moins de 2 jours avant : ni déplacement ni annulation par l'élève
  const demain = (await admin.post('cours.php', { action: 'cours_enregistrer', groupe: gid, debut: `${jourDans(1)} 10:00`, duree: 60 })).id;
  assert.equal((await eleve.post('cours.php', { action: 'deplacer', id: demain, debut: `${J} 11:00` })).erreur, 'delai');
  assert.equal((await eleve.post('cours.php', { action: 'annuler', id: demain })).erreur, 'delai');
  // Plus de 2 jours avant : déplacement possible
  assert.equal((await eleve.post('cours.php', { action: 'deplacer', id: accorde, debut: `${J} 11:00` })).ok, true);

  // Rappels : 1 jour, puis 1 heure avant (une seule fois chacun) ; délais réglés par l'élève
  assert.equal((await eleve.post('cours.php', { action: 'rappels', delais: [60, 1440, 1440] })).ok, true);
  assert.deepEqual((await cours(eleve)).rappels, [1440, 60]);
  const taches = (maintenant) => spawnSync('php', ['-d', `sendmail_path=cat >> ${mailFile}`, join(DIST, 'api', '_taches.php')], {
    env: { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite'), CAMI_MAINTENANT: maintenant }, encoding: 'utf-8',
  });
  const veille = new Date(`${J}T11:00`); veille.setDate(veille.getDate() - 1);
  const rappels = (avant) => readFileSync(mailFile, 'utf-8').slice(avant).split(/(?=^To: )/m)
    .filter((m) => m.startsWith('To: eleve1@example.com') && /Rappel : votre cours/.test(m));
  let avant = readFileSync(mailFile, 'utf-8').length;
  taches(`${veille.toLocaleDateString('sv')} 12:00`);   // 1 jour avant le cours de 11 h
  let recus = rappels(avant);
  assert.ok(recus.length >= 1);
  assert.ok(recus.every((m) => /Bonjour Léa/.test(m)));
  avant = readFileSync(mailFile, 'utf-8').length;
  taches(`${veille.toLocaleDateString('sv')} 12:05`);
  assert.equal(rappels(avant).length, 0);
  avant = readFileSync(mailFile, 'utf-8').length;
  taches(`${J} 10:10`);   // 1 heure avant le cours de 11 h (et 1 jour avant celui de 16 h 30)
  recus = rappels(avant);
  assert.equal(recus.filter((m) => /de 11 h à 12 h/.test(m)).length, 1);
  assert.equal(recus.filter((m) => /de 16 h 30 à 17 h 30/.test(m)).length, 1);

  // Liste des élèves (issue #20) : actif par défaut, modification, inactif = aucun accès
  const idLea = (await cours(admin)).eleves.find((x) => x.email === 'eleve1@example.com').id;
  const idMax = (await cours(admin)).eleves.find((x) => x.email === 'eleve2@example.com').id;
  assert.equal((await cours(admin)).eleves.find((x) => x.id === idLea).actif, true);
  assert.equal((await admin.post('cours.php', { action: 'eleve_modifier', id: idLea, email: 'eleve2@example.com', pseudo: 'Léa', genre: 'F' })).erreur, 'email_pris');
  assert.equal((await admin.post('cours.php', { action: 'eleve_modifier', id: idMax, email: 'eleve2@example.com', pseudo: 'Maxime', genre: 'N' })).ok, true);
  const max = (await cours(admin)).eleves.find((x) => x.id === idMax);
  assert.equal(max.pseudo, 'Maxime');
  assert.equal(max.genre, 'N');
  assert.equal((await admin.post('cours.php', { action: 'eleve_modifier', id: idMax, email: 'eleve2@example.com', pseudo: 'Maxime', genre: 'N', actif: true })).ok, true);
  assert.equal((await admin.post('cours.php', { action: 'eleves_actif', ids: [idLea], actif: false })).ok, true);
  assert.equal((await cours(admin)).eleves.find((x) => x.id === idLea).actif, false);
  assert.equal((await cours(eleve)).acces, false);
  assert.equal((await admin.post('cours.php', { action: 'eleves_actif', ids: [idLea], actif: true })).ok, true);
  assert.equal((await cours(eleve)).acces, true);
  // Élève inactif ayant un cours futur placé : rendu actif d'office (tâche périodique et placement d'un cours)
  assert.equal((await admin.post('cours.php', { action: 'eleves_actif', ids: [idLea], actif: false })).ok, true);
  taches(`${veille.toLocaleDateString('sv')} 12:10`);
  assert.equal((await cours(admin)).eleves.find((x) => x.id === idLea).actif, true);
  assert.equal((await admin.post('cours.php', { action: 'eleves_actif', ids: [idLea], actif: false })).ok, true);
  assert.ok((await admin.post('cours.php', { action: 'cours_enregistrer', groupe: gid, debut: `${jourDans(60)} 10:00`, duree: 60 })).id);
  assert.equal((await cours(admin)).eleves.find((x) => x.id === idLea).actif, true);

  // Élève retiré : son groupe solo et ses cours supprimés
  assert.equal((await admin.post('cours.php', { action: 'eleve_retirer', id: idLea })).ok, true);
  const apres = await cours(admin);
  assert.equal(apres.groupes.some((g) => g.id === gid), false);
  assert.equal(apres.cours.some((c) => c.groupe === gid), false);
  assert.equal((await cours(eleve)).acces, false);
});

// --- Mails de l'administrateur depuis /contact/ (mails-types) ---

test('mails-types : refusés à un visiteur, servis à l’administrateur, envoi à une adresse inconnue', { skip }, async () => {
  assert.equal((await client().get('/api/mails.php')).status, 403);
  const admin = await adminConnecte();
  const d = await (await admin.get('/api/mails.php')).json();
  const t = d.types.find((x) => x.id === 'reponse-demande-cours');
  assert.ok(t && t.corps.includes('{if notions}'));
  assert.match(d.variables['url-cours'], /\/cours\/$/);
  assert.equal((await admin.post('mails.php', { email: 'pasuneadresse', objet: 'x', message: 'y' })).erreur, 'email');
  const r = await admin.post('mails.php', { email: 'inconnu@example.com', objet: 'Cours', message: 'Bonjour Paul,' });
  assert.equal(r.ok, true);
  const mails = readFileSync(mailFile, 'utf-8');
  assert.match(mails, /To: inconnu@example\.com/);
  assert.match(mails, /Envoyé à : inconnu@example\.com/);
});

// --- Demandes de cours (/cours/demande/) ---

test('demande de cours : enregistrée, transmise à l’administrateur seulement après confirmation de l’adresse', { skip }, async () => {
  const visiteur = client();
  const niveaux = { generales: 'bonnes', gammes: 'moyennes', harmonie: 'aucune', contrepoint: 'aucune', analyse: 'excellentes' };
  const creneaux = [{ jour: 2, debut: '08:00', fin: '13:00' }, { jour: 4, debut: '14:30', fin: '16:00' }];
  const base0 = { nom: 'Paul Martin', email: 'paul@example.com', frequence: 'quinzaine', creneaux, niveaux };
  assert.equal((await visiteur.post('demande-cours.php', { ...base0, creneaux: [] })).erreur, 'creneaux');
  assert.equal((await visiteur.post('demande-cours.php', { ...base0, creneaux: [{ jour: 2, debut: '07:00', fin: '09:00' }] })).erreur, 'creneau');
  assert.equal((await visiteur.post('demande-cours.php', { ...base0, niveaux: { generales: 'bonnes' } })).erreur, 'niveaux');
  assert.equal((await visiteur.post('demande-cours.php', { ...base0, frequence: 'x' })).erreur, 'frequence');

  const avant = readFileSync(mailFile, 'utf-8').length;
  assert.equal((await visiteur.post('demande-cours.php', base0)).ok, true);
  let mails = readFileSync(mailFile, 'utf-8').slice(avant);
  assert.match(mails, /To: paul@example\.com/);
  assert.match(mails, /transmise après cette confirmation/);
  assert.doesNotMatch(mails, /To: philippe\.perret@/);
  const jeton = mails.match(/demande-cours\.php\?jeton=([0-9a-f]{32})/)[1];

  const admin = await adminConnecte();
  let d = (await (await admin.get('/api/cours.php')).json()).demandes.find((x) => x.email === 'paul@example.com');
  assert.equal(d.confirmee_le, null);
  assert.equal(d.creneaux.length, 2);

  const rep = await visiteur.get(`/api/demande-cours.php?jeton=${jeton}`);
  assert.match(rep.headers.get('location'), /confirmation=ok/);
  mails = readFileSync(mailFile, 'utf-8').slice(avant);
  assert.match(mails, /To: philippe\.perret@analyse-musicale\.fr[\s\S]*Reply-To: paul@example\.com/);
  assert.match(mails, /1\. le mardi entre 8 h et 13 h/);
  assert.match(mails, /en harmonie : Aucune/);
  assert.match((await visiteur.get(`/api/demande-cours.php?jeton=${jeton}`)).headers.get('location'), /confirmation=invalide/);

  d = (await (await admin.get('/api/cours.php')).json()).demandes.find((x) => x.email === 'paul@example.com');
  assert.ok(d.confirmee_le);
  assert.equal((await admin.post('cours.php', { action: 'demande_cours_supprimer', id: d.id })).ok, true);
  assert.equal((await (await admin.get('/api/cours.php')).json()).demandes.length, 0);
});

test('annonces Facebook : groupes, plusieurs annonces, programmation, avis, clé du Mac, répétition, archive', { skip }, async () => {
  const cle = 'c'.repeat(40);
  writeFileSync(join(tmp, 'annonces-fb.key'), cle);
  const mac = async (donnees) => {
    const rep = await fetch(`${base}/api/annonces-fb.php`, donnees
      ? { method: 'POST', headers: { 'X-Cami-Cle': cle, 'Content-Type': 'application/json' }, body: JSON.stringify(donnees) }
      : { headers: { 'X-Cami-Cle': cle } });
    return rep.json();
  };
  const env = { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite') };
  const taches = (maintenant) => spawnSync('php', ['-d', `sendmail_path=cat >> ${mailFile}`, join(DIST, 'api', '_taches.php')], {
    env: { ...env, CAMI_MAINTENANT: maintenant }, encoding: 'utf-8',
  });
  const sql = (requete) => {
    const r = spawnSync('php', ['-r', `$p = new PDO('sqlite:' . getenv('CAMI_DB')); $p->exec(${JSON.stringify(requete).replace(/\$/g, '\\$')});`], { env, encoding: 'utf-8' });
    assert.equal(r.status, 0, r.stderr);
  };

  // Accès : administrateur ou clé du Mac
  assert.equal((await client().get('/api/annonces-fb.php')).status, 403);
  assert.equal((await fetch(`${base}/api/annonces-fb.php`, { headers: { 'X-Cami-Cle': 'x'.repeat(40) } })).status, 403);
  const admin = await adminConnecte();

  // Groupes : nom et URL requis, URL normalisée, pas de doublon
  assert.equal((await admin.post('annonces-fb.php', { action: 'ajouter', nom: '', url: 'https://www.facebook.com/groups/abc' })).erreur, 'nom');
  assert.equal((await admin.post('annonces-fb.php', { action: 'ajouter', nom: 'X', url: 'https://example.com/groups/abc' })).erreur, 'url');
  let r = await admin.post('annonces-fb.php', { action: 'ajouter', nom: 'Musiciens', url: 'facebook.com/groups/musiciens?ref=share' });
  assert.equal(r.groupes[0].url, 'https://www.facebook.com/groups/musiciens/');
  assert.equal(r.groupes[0].etat, 'a_verifier');
  assert.equal((await admin.post('annonces-fb.php', { action: 'ajouter', nom: 'Bis', url: 'https://m.facebook.com/groups/musiciens/' })).erreur, 'existe');
  r = await admin.post('annonces-fb.php', { action: 'ajouter', nom: 'Harmonie', url: 'https://www.facebook.com/groups/harmonie' });
  const [harmonie, musiciens] = r.groupes;

  // Rien de dû : le Mac n'a que des vérifications
  let t = await mac();
  assert.equal(t.publier.length, 0);
  assert.equal(t.verifier.length, 2);
  assert.equal((await mac({ groupe: harmonie.id, verification: 'existant' })).ok, true);
  assert.equal((await mac({ groupe: musiciens.id, verification: 'existant' })).ok, true);

  // Jeudi de l'analyse qui a lieu après les échéances du 05/01
  sql("INSERT INTO seances (jour, debut, fin, oeuvre, youtube) VALUES ('2099-01-08', '19:00', '22:00', 'Prélude', 'https://youtube.com/live/a')");
  // Programmation : texte, groupes, date future, répétition valide
  const une = { action: 'enregistrer', id: 0, texte: 'Bonjour {group} !', groupes: [harmonie.id, musiciens.id], mode: 'date', programmee_le: '2099-01-05 10:00', repeter: true, repeter_n: 1, repeter_unite: 'semaines', repeter_fois: 2 };
  assert.equal((await admin.post('annonces-fb.php', { ...une, texte: ' ' })).erreur, 'texte');
  assert.equal((await admin.post('annonces-fb.php', { ...une, groupes: [] })).erreur, 'groupes');
  assert.equal((await admin.post('annonces-fb.php', { ...une, programmee_le: '2000-01-01 10:00' })).erreur, 'passe');
  assert.equal((await admin.post('annonces-fb.php', { ...une, repeter_fois: 1 })).erreur, 'repetition');
  r = await admin.post('annonces-fb.php', une);
  const id1 = r.id;
  // Seconde annonce, un seul groupe, sans répétition
  r = await admin.post('annonces-fb.php', { ...une, texte: 'Autre annonce', groupes: [musiciens.id], programmee_le: '2099-01-05 11:00', repeter: false });
  const id2 = r.id;
  assert.equal(r.annonces.length, 2);
  const a1 = r.annonces.find((a) => a.id === id1);
  assert.equal(a1.echeance, '2099-01-05 10:00');
  assert.deepEqual(a1.noms_groupes, ['Harmonie', 'Musiciens']);
  assert.equal(a1.exemple, 'Bonjour Harmonie !');
  assert.deepEqual(r.annonces.find((a) => a.id === id2).noms_groupes, ['Musiciens']);
  t = await mac();
  assert.equal(t.a_faire, 0);
  assert.deepEqual(t.prochaines, ['2099-01-05 10:00', '2099-01-05 11:00']);   // programmation du Mac

  // Échéances arrivées : un mail d'avis citant les deux annonces, avant-dernier envoi signalé pour la répétée
  let avant = readFileSync(mailFile, 'utf-8').length;
  const recus = () => readFileSync(mailFile, 'utf-8').slice(avant);
  taches('2099-01-05 09:55');
  assert.doesNotMatch(recus(), /Annonce Facebook/);
  taches('2099-01-05 10:30');
  assert.doesNotMatch(recus(), /en attente depuis/);   // publication automatique attendue pendant 1 heure
  taches('2099-01-05 12:00');
  taches('2099-01-05 12:05');
  const avis = recus().match(/Publication automatique en attente depuis plus d’une heure[^]*?Autre annonce[^\n]*/g);
  assert.equal(avis.length, 1);
  assert.match(avis[0], /bouton "Informer les groupes FB" sur SuperBoard\.\n\n- « Bonjour \{group\} ! » \(prévue le 05\/01\/2099 à 10:00\)\n- « Autre annonce » \(prévue le 05\/01\/2099 à 11:00\)/);
  const fins = () => recus().match(/(?:Avant-dernier|Dernier) envoi de l'annonce Facebook[^]*?prolonger la répétition/g) || [];
  assert.equal(fins().length, 1);
  assert.match(fins()[0], /\(envoi 1 sur 2\) :\n« Bonjour \{group\} ! »\nDernier envoi prévu le 12\/01\/2099 à 10:00/);

  // Dernier envoi (simulé : le serveur de test vit à l'heure réelle) → mail de dernier envoi
  sql(`UPDATE annonces_fb SET echeance = '2099-01-12 10:00', numero = 2 WHERE id = ${id1}`);
  taches('2099-01-12 10:00');
  taches('2099-01-12 10:05');
  assert.equal(fins().length, 2);
  assert.match(fins()[1], /Dernier envoi de l'annonce Facebook \(envoi 2 sur 2\) : il termine la répétition/);

  // Échéance du 05/01 non publiée : abandonnée 1 heure avant le jeudi du 08/01 (issue #38), mail, annonce terminée
  assert.match(recus(), /Annonce « Autre annonce » prévue le 05\/01\/2099 à 11:00, non publiée à temps dans : Musiciens\./);
  assert.match(readFileSync(join(tmp, 'annonces-fb-archive.jsonl'), 'utf-8'), /"texte":"Autre annonce".*"raison":"terminée"/);

  // Modification : groupes changés (cycle conservé)
  r = await admin.post('annonces-fb.php', { ...une, id: id1, groupes: [harmonie.id] });
  assert.equal(r.annonces.length, 1);
  assert.deepEqual(r.annonces[0].noms_groupes, ['Harmonie']);
  assert.equal(Number(r.annonces[0].numero), 2);
  // Suppression : retirée de la liste, conservée dans l'archive
  r = await admin.post('annonces-fb.php', { action: 'supprimer_annonce', id: id1 });
  assert.equal(r.annonces.length, 0);
  assert.match(readFileSync(join(tmp, 'annonces-fb-archive.jsonl'), 'utf-8'), /"texte":"Bonjour \{group\} !".*"groupes":\["Harmonie"\].*"raison":"supprimée"/);

  // Jeudi de l'analyse programmé : publication tentée jusqu'à 1 heure avant son début, puis abandonnée (issue #38)
  sql("DELETE FROM seances WHERE jour = '2099-01-08'");
  sql("INSERT INTO seances (jour, debut, fin, oeuvre, youtube) VALUES ('2099-02-05', '19:00', '22:00', 'Prélude', 'https://youtube.com/live/b')");
  r = await admin.post('annonces-fb.php', { ...une, texte: 'Jeudi', groupes: [musiciens.id], programmee_le: '2099-02-05 10:00', repeter: false });
  avant = readFileSync(mailFile, 'utf-8').length;
  taches('2099-02-05 18:00');
  assert.doesNotMatch(recus(), /non publiée à temps/);
  assert.equal((await (await admin.get('/api/annonces-fb.php')).json()).annonces.length, 1);
  taches('2099-02-05 18:01');
  assert.match(recus(), /Annonce « Jeudi » prévue le 05\/02\/2099 à 10:00, non publiée à temps dans : Musiciens\./);
  assert.equal((await (await admin.get('/api/annonces-fb.php')).json()).annonces.length, 0);
  sql("DELETE FROM seances WHERE jour = '2099-02-05'");

  // Aucun jeudi de l'analyse qui a lieu (séance sans lien de direct) : rien publié, aucun mail, échéance passée (issue #2 des Jeudis)
  sql("INSERT INTO seances (jour, debut, fin, oeuvre) VALUES ('2099-03-05', '19:00', '22:00', 'Prélude')");
  r = await admin.post('annonces-fb.php', { ...une, texte: 'Sans jeudi', groupes: [musiciens.id], programmee_le: '2099-03-02 10:00', repeter: false });
  avant = readFileSync(mailFile, 'utf-8').length;
  taches('2099-03-02 12:00');
  taches('2099-03-03 00:00');
  assert.doesNotMatch(recus(), /Sans jeudi|annonce Facebook|en attente depuis|non publiée/i);
  assert.equal((await (await admin.get('/api/annonces-fb.php')).json()).annonces.length, 0);
  assert.match(readFileSync(join(tmp, 'annonces-fb-archive.jsonl'), 'utf-8'), /"texte":"Sans jeudi".*"raison":"aucun jeudi"/);
  sql("DELETE FROM seances WHERE jour = '2099-03-05'");

  // Jeudi de l'analyse la semaine suivante seulement : rien publié, rien programmé, échéance passée (issue #2 des Jeudis)
  sql("INSERT INTO seances (jour, debut, fin, oeuvre, youtube) VALUES ('2099-04-09', '19:00', '22:00', 'Prélude', 'https://youtube.com/live/c')");
  r = await admin.post('annonces-fb.php', { ...une, texte: 'Semaine sans jeudi', groupes: [musiciens.id], programmee_le: '2099-04-02 10:00', repeter: false });
  assert.deepEqual((await mac()).prochaines, []);
  avant = readFileSync(mailFile, 'utf-8').length;
  taches('2099-04-02 12:00');
  taches('2099-04-03 00:00');
  assert.doesNotMatch(recus(), /Semaine sans jeudi|annonce Facebook|en attente depuis|non publiée/i);
  assert.equal((await (await admin.get('/api/annonces-fb.php')).json()).annonces.length, 0);
  assert.match(readFileSync(join(tmp, 'annonces-fb-archive.jsonl'), 'utf-8'), /"texte":"Semaine sans jeudi".*"raison":"aucun jeudi"/);
  sql("DELETE FROM seances WHERE jour = '2099-04-09'");
});

test('annonces Facebook : au prochain clic, un texte par groupe, échec retenté, répétition, fin archivée', { skip }, async () => {
  const cle = 'c'.repeat(40);
  const mac = async (donnees) => (await fetch(`${base}/api/annonces-fb.php`, donnees
    ? { method: 'POST', headers: { 'X-Cami-Cle': cle, 'Content-Type': 'application/json' }, body: JSON.stringify(donnees) }
    : { headers: { 'X-Cami-Cle': cle } })).json();
  const admin = await adminConnecte();
  let r = await (await admin.get('/api/annonces-fb.php')).json();
  const [harmonie, musiciens] = r.groupes;
  // Jeudi de l'analyse à annoncer, dans la semaine courante (serveur de test à l'heure réelle : séance aujourd'hui à 23:59)
  const env = { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite') };
  const sql = (requete) => {
    const r = spawnSync('php', ['-r', `$p = new PDO('sqlite:' . getenv('CAMI_DB')); $p->exec(${JSON.stringify(requete).replace(/\$/g, '\\$')});`], { env, encoding: 'utf-8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const aujourdhui = new Date().toLocaleDateString('sv');
  sql(`INSERT INTO seances (jour, debut, fin, oeuvre, youtube) VALUES ('${aujourdhui}', '23:59', '23:59', 'Fugue', 'https://youtube.com/live/fb')`);

  r = await admin.post('annonces-fb.php', { action: 'enregistrer', id: 0, texte: 'Annonce pour {group} ({group})', groupes: [harmonie.id, musiciens.id], mode: 'clic', repeter: true, repeter_n: 2, repeter_unite: 'jours', repeter_fois: 2 });
  const id = r.id;
  const echeance = r.annonces.find((a) => a.id === id).echeance;
  assert.ok(echeance);
  // Seconde annonce au prochain clic : les deux sont publiées au même clic
  r = await admin.post('annonces-fb.php', { action: 'enregistrer', id: 0, texte: 'Brève', groupes: [musiciens.id], mode: 'clic' });
  const breve = r.id;
  let t = await mac();
  assert.equal(t.publier.length, 3);
  assert.equal(t.publier.find((p) => p.annonce === id && p.id === harmonie.id).texte, 'Annonce pour Harmonie (Harmonie)');
  assert.equal(t.publier.find((p) => p.annonce === id && p.id === musiciens.id).texte, 'Annonce pour Musiciens (Musiciens)');
  assert.equal(t.publier.find((p) => p.annonce === breve).texte, 'Brève');
  assert.equal((await mac({ groupe: musiciens.id, publication: 'ok' })).ok, false);   // annonce requise

  // Brève publiée, sans répétition : terminée → archivée ; mail de confirmation
  const avantMail = readFileSync(mailFile, 'utf-8').length;
  await mac({ annonce: breve, groupe: musiciens.id, publication: 'ok' });
  assert.match(readFileSync(mailFile, 'utf-8').slice(avantMail), /Annonce publiée le \d{2}\/\d{2}\/\d{4} à \d{2}:\d{2} dans 1 groupe : Musiciens\.\n\nBrève\n/);
  r = await (await admin.get('/api/annonces-fb.php')).json();
  assert.equal(r.annonces.length, 1);
  assert.match(readFileSync(join(tmp, 'annonces-fb-archive.jsonl'), 'utf-8'), /"texte":"Brève".*"raison":"terminée"/);

  // Échec : retenté au clic suivant, signalé sur la page
  await mac({ annonce: id, groupe: harmonie.id, publication: 'ok' });
  await mac({ annonce: id, groupe: musiciens.id, publication: 'echec', detail: 'bouton Publier absent' });
  t = await mac();
  assert.deepEqual(t.publier.map((g) => g.id), [musiciens.id]);
  r = await (await admin.get('/api/annonces-fb.php')).json();
  assert.equal(r.annonces[0].echecs[0].detail, 'bouton Publier absent');

  // Tout publié : échéance suivante (2 jours plus tard), envoi 2 sur 2
  await mac({ annonce: id, groupe: musiciens.id, publication: 'ok' });
  r = await (await admin.get('/api/annonces-fb.php')).json();
  const suivante = new Date(`${echeance.replace(' ', 'T')}:00`);
  suivante.setDate(suivante.getDate() + 2);
  const a = r.annonces[0];
  assert.equal(a.echeance.slice(0, 10), suivante.toLocaleDateString('sv'));
  assert.equal(Number(a.numero), 2);
  assert.equal(Number(a.dernier_envoi_groupes), 2);
  assert.equal((await mac()).a_faire, 0);

  // Échec au second passage : abandonné, jamais retenté ; échéance close, abandon signalé dans le mail
  r = await admin.post('annonces-fb.php', { action: 'enregistrer', id: 0, texte: 'Abandon', groupes: [harmonie.id, musiciens.id], mode: 'clic' });
  const abandon = r.id;
  await mac({ annonce: abandon, groupe: harmonie.id, publication: 'ok' });
  await mac({ annonce: abandon, groupe: musiciens.id, publication: 'echec', detail: 'invite absente' });
  assert.deepEqual((await mac()).publier.map((g) => [g.annonce, g.id]), [[abandon, musiciens.id]]);
  const avantAbandon = readFileSync(mailFile, 'utf-8').length;
  await mac({ annonce: abandon, groupe: musiciens.id, publication: 'abandon', detail: 'invite absente' });
  assert.equal((await mac()).a_faire, 0);
  assert.match(readFileSync(mailFile, 'utf-8').slice(avantAbandon), /dans 1 groupe : Harmonie\.[\s\S]*Abandonnée dans : Musiciens \(invite absente\)\./);
  r = await (await admin.get('/api/annonces-fb.php')).json();
  assert.deepEqual(r.annonces.map((x) => x.id), [id]);
  assert.match(readFileSync(join(tmp, 'annonces-fb-archive.jsonl'), 'utf-8'), /"dernier_envoi_groupes":1,"id":\d+,"texte":"Abandon".*"raison":"terminée"/);

  // Texte seul modifié : cycle conservé ; suppression d'un groupe : retiré de l'annonce
  r = await admin.post('annonces-fb.php', { action: 'enregistrer', id, texte: 'Annonce corrigée', groupes: [harmonie.id, musiciens.id], mode: 'clic', repeter: true, repeter_n: 2, repeter_unite: 'jours', repeter_fois: 2 });
  assert.equal(Number(r.annonces[0].numero), 2);
  r = await admin.post('annonces-fb.php', { action: 'supprimer', id: harmonie.id });
  assert.equal(r.groupes.length, 1);
  assert.deepEqual(r.annonces[0].noms_groupes, ['Musiciens']);
  assert.equal((await mac({ groupe: harmonie.id, verification: 'existant' })).ok, false);
  sql(`DELETE FROM seances WHERE jour = '${aujourdhui}'`);
});

test('annonces Facebook : l’ancienne annonce unique devient la première de la liste, avec tous les groupes', { skip }, () => {
  const fichier = join(mkdtempSync(join(tmpdir(), 'cami-fb-')), 'cami.sqlite');
  const php = (code) => spawnSync('php', ['-r', code], { env: { ...process.env, CAMI_DB: fichier }, encoding: 'utf-8' });
  let r = php(`$p = new PDO('sqlite:${fichier}');
    $p->exec("CREATE TABLE annonce_fb (id INTEGER PRIMARY KEY, texte TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'clic', programmee_le TEXT, repeter INTEGER NOT NULL DEFAULT 0, repeter_n INTEGER NOT NULL DEFAULT 1, repeter_unite TEXT NOT NULL DEFAULT 'semaines', repeter_fois INTEGER NOT NULL DEFAULT 2, echeance TEXT, numero INTEGER NOT NULL DEFAULT 0, avis_le TEXT, dernier_envoi_le TEXT, dernier_envoi_groupes INTEGER NOT NULL DEFAULT 0, modifiee_le TEXT, avis_fin_le TEXT)");
    $p->exec("INSERT INTO annonce_fb (id, texte, mode, programmee_le, repeter, repeter_fois) VALUES (1, 'Bonjour {group}', 'date', '2026-11-30 10:00', 1, 16)");
    $p->exec("CREATE TABLE groupes_fb (id INTEGER PRIMARY KEY, nom TEXT NOT NULL, url TEXT NOT NULL UNIQUE, etat TEXT NOT NULL DEFAULT 'a_verifier', coche INTEGER NOT NULL DEFAULT 1, verifie_le TEXT, cree_le TEXT NOT NULL)");
    $p->exec("INSERT INTO groupes_fb (nom, url, coche, cree_le) VALUES ('A', 'u1', 1, 'x'), ('B', 'u2', 0, 'x')");`);
  assert.equal(r.status, 0, r.stderr);
  r = php(`require '${join(DIST, 'api', '_annonces_fb.php')}'; echo json_encode(etat_annonces_fb()['annonces']);`);
  assert.equal(r.status, 0, r.stderr);
  const annonces = JSON.parse(r.stdout);
  assert.equal(annonces.length, 1);
  assert.equal(annonces[0].texte, 'Bonjour {group}');
  assert.equal(Number(annonces[0].repeter_fois), 16);
  assert.deepEqual(annonces[0].noms_groupes, ['A', 'B']);
});

test('migration : le texte de l’ancien champ « Travail effectué » des cours devient leur « Programme »', { skip }, () => {
  const fichier = join(mkdtempSync(join(tmpdir(), 'cami-migr-')), 'cami.sqlite');
  const php = (code) => spawnSync('php', ['-r', code], { env: { ...process.env, CAMI_DB: fichier }, encoding: 'utf-8' });
  // Base à l'ancienne : table cours sans colonne programme, user_version 0
  let r = php(`$p = new PDO('sqlite:${fichier}'); $p->exec("CREATE TABLE cours (id INTEGER PRIMARY KEY, groupe_id INTEGER NOT NULL, debut TEXT, duree INTEGER NOT NULL, statut TEXT NOT NULL, lieu TEXT NOT NULL DEFAULT '', oeuvres TEXT NOT NULL DEFAULT '', travail TEXT NOT NULL DEFAULT '', raison TEXT NOT NULL DEFAULT '', serie TEXT, cree_le TEXT NOT NULL)"); $p->exec("INSERT INTO cours (groupe_id, debut, duree, statut, travail, cree_le) VALUES (1, '2026-12-01 10:00', 60, 'place', 'Mon programme', '2026-11-25')");`);
  assert.equal(r.status, 0, r.stderr);
  r = php(`require '${join(DIST, 'api', '_cami.php')}'; echo json_encode(db()->query('SELECT programme, travail FROM cours')->fetch(PDO::FETCH_ASSOC));`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()), { programme: 'Mon programme', travail: '' });
});

test('description des directs YouTube tirée de src/content/youtube/description-direct.txt', { skip }, () => {
  const modele = readFileSync(join(DIST, '..', 'src/content/youtube/description-direct.txt'), 'utf-8').replace(/\r/g, '');
  const attendu = (v) => modele.split('\n').filter((l) => !Object.entries(v).some(([k, x]) => x === '' && l.includes(k)))
    .map((l) => Object.entries(v).reduce((t, [k, x]) => t.split(k).join(x), l)).join('\n').trim();
  const php = (s) => spawnSync('php', ['-r', `const SITE = 'https://x.fr'; require '${DIST}/api/_youtube.php'; echo yt_description(${s});`], { encoding: 'utf-8' }).stdout;
  assert.equal(php(`['analyste' => 'Ph. Perret', 'compositeur' => 'Bach', 'oeuvre' => 'Prélude 1^er^', 'partition' => 'https://p.fr/a.pdf']`),
    attendu({ '{analyste}': 'Philippe Perret', '{oeuvre}': 'Bach, Prélude 1er', '{partition}': 'https://p.fr/a.pdf', '{site}': 'https://x.fr' }));
  const vide = php(`['analyste' => 'M. Dupont', 'compositeur' => '', 'oeuvre' => '', 'partition' => '']`);
  assert.equal(vide, attendu({ '{analyste}': 'M. Dupont', '{oeuvre}': '', '{partition}': '', '{site}': 'https://x.fr' }));
  assert.doesNotMatch(vide, /\{(analyste|oeuvre|partition|site)\}/);
});

test('séance Zoom : lien de la salle montré aux seuls présents annoncés ; lien de la vidéo enregistré par _video_zoom.php', { skip }, async () => {
  const admin = client();
  assert.equal((await admin.post('compte.php', { action: 'connexion', email: 'philippe.perret@analyse-musicale.fr', mdp: 'motdepasse' })).ok, true);
  const jour = jeudiFutur(9);
  let r = await admin.post('seance.php', { action: 'enregistrer', jour, vignette: 'Improvisée', diffusion: 'zoom', debut: '19:00', fin: '22:00', creer_direct: true });
  assert.equal(r.ok, true);
  assert.equal(r.avertissement, undefined);   // pas de direct YouTube pour une séance Zoom
  let s = (await admin.etat()).seances[jour];
  assert.equal(s.diffusion, 'zoom');
  assert.match(s.zoom, /^https:\/\/us06web\.zoom\.us\/j\/\d+$/);

  const c = client();
  await inscrireEtConfirmer(c, 'zoom@example.com');
  assert.equal((await c.etat()).seances[jour].zoom, undefined);
  assert.equal((await client().etat()).seances[jour].zoom, undefined);
  await c.post('presence.php', { jour, present: true });
  assert.match((await c.etat()).seances[jour].zoom, /zoom\.us/);

  const cli = (entree) => spawnSync('php', [join(DIST, 'api/_video_zoom.php')], { input: JSON.stringify(entree), encoding: 'utf-8', env: { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite') } });
  assert.equal(cli({ jour, youtube: 'javascript:x' }).status, 1);
  assert.equal(cli({ jour, youtube: 'https://www.youtube.com/watch?v=abc', compositeur: 'Bach', oeuvre: 'Prélude' }).status, 0);
  s = (await c.etat()).seances[jour];
  assert.equal(s.youtube, 'https://www.youtube.com/watch?v=abc');
  assert.equal(s.compositeur, 'Bach');
});

test('modèles des mails (src/content/mails/) : chaque variable remplacée, chaque bloc {if} résolu, dossier protégé', { skip }, () => {
  const dossier = join(DIST, 'api/mails');
  assert.match(readFileSync(join(dossier, '.htaccess'), 'utf-8'), /Require all denied/);
  // Modèles rangés par sous-dossier (compte/, jeudis/, cours/, table-analyse/, sms/, prof/) ; types/ : mails-types
  const modeles = readdirSync(dossier, { recursive: true }).map(String).filter((f) => /\.(txt|html\.txt)$/.test(f) && f !== 'LISEZ-MOI.txt' && !f.startsWith('types/'));
  assert.ok(modeles.length >= 25);
  for (const f of modeles) {
    const nom = f.replace(/\.html\.txt$|\.txt$/, ''), ext = f.endsWith('.html.txt') ? 'html' : 'txt';
    const texte = readFileSync(join(dossier, f), 'utf-8').split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
    const noms = [...new Set([...texte.matchAll(/\{(?:if !?|\/if !?)?([\w-]+)\}/g)].map((m) => m[1]))];
    for (const plein of [true, false]) {
      const v = Object.fromEntries(noms.map((n) => [n, plein ? `«${n}»` : '']));
      const r = spawnSync('php', ['-r', `require '${DIST}/api/_cami.php'; echo json_encode(mail_modele($argv[1], json_decode($argv[2], true), 'F', $argv[3]));`, nom, JSON.stringify(v), ext], { encoding: 'utf-8' });
      const [objet, corps] = JSON.parse(r.stdout);
      if (ext === 'txt' && !f.startsWith('sms/')) assert.ok(objet.length > 0, `${f} : objet`);   // SMS : sans objet
      assert.doesNotMatch(objet + corps, /\{\/?if|\{[\w-]+\}|\[[^\]|]*\|[^\]|]*\]/, `${f} (${plein ? 'plein' : 'vide'})`);
    }
  }
});

test('alerte d’une séance Zoom : modèle alerte-zoom', { skip }, () => {
  const r = spawnSync('php', ['-r', `require '${DIST}/api/_alertes.php'; [$o, $c, $h] = mail_alerte(['jour' => '2026-12-03', 'debut' => '19:00', 'fin' => '22:00', 'diffusion' => 'zoom'], '3j', 'a@b.fr', ['pseudo' => '', 'genre' => 'F']); echo $o, "\\n", $c, "\\n", $h;`], { encoding: 'utf-8', env: { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite') } });
  assert.match(r.stdout, /Zoom/);
  assert.doesNotMatch(r.stdout, /YouTube/);
  assert.match(r.stdout, /de 19 h à 22 h, par Zoom<\/span>/);
  assert.match(r.stdout, /participantes de ce rendez-vous/);
  assert.match(r.stdout, /BLOC ANTI-SPAM/);
});

// --- Fiche d'un user et alertes par SMS ---

test('fiche d’un user : lecture et enregistrement par l’administrateur seul ; SMS d’avis, alerte 1 h et rappel de cours par SMS', { skip }, async () => {
  const admin = client();
  assert.equal((await admin.post('compte.php', { action: 'connexion', email: 'philippe.perret@analyse-musicale.fr', mdp: 'motdepasse' })).ok, true);
  const membre = client();
  await inscrireEtConfirmer(membre, 'sms@example.com', { pseudo: 'Zoé' });
  assert.equal((await membre.get('/api/fiche.php?email=sms@example.com')).status, 403);
  assert.equal((await membre.post('fiche.php', { action: 'enregistrer', id: 1 })).status, 403);

  const fiche = async (q) => (await (await admin.get(`/api/fiche.php?${q}`)).json());
  let f = (await fiche('email=SMS@example.com')).user;
  assert.equal(f.email, 'sms@example.com');
  assert.equal(f.sms, false);
  assert.equal(f.eleve, null);
  assert.equal((await admin.get('/api/fiche.php?email=inconnu@example.com')).status, 404);

  const base_ = { action: 'enregistrer', id: f.id, email: f.email, pseudo: 'Zoé', genre: 'F', avertir: true, auditeur: false };
  assert.equal((await admin.post('fiche.php', { ...base_, sms: true, phone: '' })).erreur, 'sms');
  assert.equal((await admin.post('fiche.php', { ...base_, phone: 'abc' })).erreur, 'phone');
  assert.equal((await admin.post('fiche.php', { ...base_, notes: 'x'.repeat(1001) })).erreur, 'notes');
  assert.equal((await admin.post('fiche.php', { ...base_, email: 'philippe.perret@analyse-musicale.fr' })).erreur, 'email_pris');
  let r = await admin.post('fiche.php', { ...base_, prenom: ' Zoé ', nom: 'Martin', phone: '06 12 34 56 78', sms: true, notes: 'Pianiste.\nLe mardi.' });
  assert.equal(r.ok, true);
  assert.equal(r.user.prenom, 'Zoé');
  assert.equal(r.user.nom, 'Martin');
  assert.equal(r.user.sms, true);
  assert.equal(r.user.phone, '06 12 34 56 78');
  assert.equal(r.user.notes, 'Pianiste.\nLe mardi.');
  assert.equal(r.user.avertir, true);

  const sms = (avant) => readFileSync(smsFile, 'utf-8').slice(avant).split('\n').filter(Boolean);
  const taille = () => readFileSync(smsFile, 'utf-8').length;

  // Tout mail à l'user : mail + SMS d'avis (160 caractères au plus, alphabet SMS)
  let avant = taille();
  const form = new FormData();
  form.append('action', 'envoyer');
  form.append('emails', JSON.stringify(['sms@example.com']));
  form.append('objet', 'Votre « programme » de l’année');
  form.append('message', 'Bonjour');
  assert.equal((await admin.multipart('personnes.php', form)).envoyes, 1);
  let recus = sms(avant);
  assert.equal(recus.length, 1);
  assert.equal(recus[0], `33612345678\tLa CAMI de Philippe Perret vous a transmis un mail concernant "Votre "programme" de l'année". N'oubliez pas de le lire.`);
  avant = taille();
  form.set('objet', 'Très long objet '.repeat(20));
  await admin.multipart('personnes.php', form);
  recus = sms(avant);
  assert.equal(recus.length, 1);
  assert.ok(recus[0].split('\t')[1].length <= 160);
  assert.match(recus[0], /\.\.\."\. N'oubliez pas de le lire\.$/);

  // Alerte des jeudis 1 heure avant : SMS à la place du mail
  const jour = jeudiFutur(9);
  assert.equal((await admin.post('seance.php', { action: 'enregistrer', vignette: 'V', jour, compositeur: 'Bach', oeuvre: 'Invention', analyste: '', debut: '19:00', fin: '22:00', youtube: 'https://youtube.com/live/sms' })).ok, true);
  const taches = (maintenant) => spawnSync('php', ['-d', `sendmail_path=cat >> ${mailFile}`, join(DIST, 'api', '_taches.php')], {
    env: { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite'), CAMI_MAINTENANT: maintenant }, encoding: 'utf-8',
  });
  const mailsA = (avantMail, email) => readFileSync(mailFile, 'utf-8').slice(avantMail).split(/(?=^To: )/m).filter((m) => m.startsWith(`To: ${email}`));
  avant = taille();
  let avantMail = readFileSync(mailFile, 'utf-8').length;
  taches(`${jour} 18:05`);
  assert.equal(mailsA(avantMail, 'sms@example.com').length, 0);
  assert.equal(mailsA(avantMail, 'membre@example.com').length, 1);
  recus = sms(avant);
  assert.equal(recus.length, 1);
  assert.match(recus[0], /^33612345678\tLe direct YouTube des Jeudis de l'analyse musicale commence à 19 h\. https?:\/\/\S+\/jeudis-analyse\/$/);

  // Élève : fiche « Cours » ; rappel le plus proche du cours par SMS (à la place du mail), l'autre par mail + avis
  assert.equal((await admin.post('cours.php', { action: 'eleve_ajouter', email: 'sms@example.com', bienvenue: false })).ok, true);
  f = (await fiche('email=sms@example.com')).user;
  assert.equal(f.eleve.actif, true);
  assert.equal((await fiche(`eleve=${f.eleve.id}`)).user.email, 'sms@example.com');
  assert.equal((await admin.post('fiche.php', { ...base_, phone: '+33 6 12 34 56 78', sms: true, actif: false })).user.eleve.actif, false);
  assert.equal((await admin.post('fiche.php', { ...base_, phone: '+33 6 12 34 56 78', sms: true, actif: true })).user.eleve.actif, true);
  const etatCours = await (await admin.get('/api/cours.php')).json();
  const gid = etatCours.groupes.find((g) => g.solo && g.eleves.some((e) => e.id === f.eleve.id)).id;
  const d = new Date(); d.setDate(d.getDate() + 20);
  const J = d.toLocaleDateString('sv');
  avant = taille();
  assert.ok((await admin.post('cours.php', { action: 'cours_enregistrer', groupe: gid, debut: `${J} 15:00`, duree: 60 })).id);
  assert.equal(sms(avant).length, 1);   // avis du mail « cours placé »
  const veille = new Date(`${J}T15:00`); veille.setDate(veille.getDate() - 1);
  avant = taille();
  avantMail = readFileSync(mailFile, 'utf-8').length;
  taches(`${veille.toLocaleDateString('sv')} 15:10`);   // 1 jour avant : mail + avis
  assert.equal(mailsA(avantMail, 'sms@example.com').filter((m) => /Rappel : votre cours/.test(m)).length, 1);
  assert.equal(sms(avant).length, 1);
  avant = taille();
  avantMail = readFileSync(mailFile, 'utf-8').length;
  taches(`${J} 14:10`);   // 1 heure avant : SMS seul
  assert.equal(mailsA(avantMail, 'sms@example.com').length, 0);
  recus = sms(avant);
  assert.equal(recus.length, 1);
  assert.match(recus[0], /^33612345678\tVotre cours d'analyse musicale avec Philippe Perret a lieu (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (1er|\d+) (janv|févr|mars|avr|mai|juin|juil|août|sept|oct|nov|déc) à 15 h\.$/);
});

test('cours collectif : régulier déplacé sur la liste de réserve — place-reprise tant que des places restent à payer, place-perdue ensuite', { skip }, async () => {
  const admin = await adminConnecte();
  const groupes = async (c) => (await c.get('/api/groupes.php')).json();
  const mails = (avant) => readFileSync(mailFile, 'utf-8').slice(avant).split(/(?=^To: )/m).filter((m) => m.startsWith('To: '));
  const reprise = (m) => /vous risquez de perdre votre place/.test(m);
  const perdue = (m) => /Vous êtes maintenant sur la liste de réserve/.test(m);
  assert.equal((await admin.post('cours.php', { action: 'dispos_enregistrer', semaine: '', creneaux: [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, debut: '09:00', fin: '18:00' })) })).ok, true);
  const d = new Date(); d.setDate(d.getDate() + 70);
  const J = d.toLocaleDateString('sv');
  const c = {};
  for (const n of ['r1', 'r2', 'r3', 'r4', 'r5', 's1', 's2', 's3']) { c[n] = client(); await inscrireEtConfirmer(c[n], `reprise-${n}@example.com`, { pseudo: n, niveau: 'debutant' }); }
  // Cours à 5 (type C) : r1 le crée, r2 à r5 le rejoignent (complet, préprogrammé) ; r1 et r2 paient
  const r = await c.r1.post('groupes.php', { action: 'creer', type: 'C', niveau: 'debutant', debut: `${J} 14:00` });
  assert.equal(r.ok, true);
  const gid = r.id;
  for (const n of ['r2', 'r3', 'r4', 'r5']) assert.equal((await c[n].post('groupes.php', { action: 'rejoindre', id: gid })).state, 1);
  const moi = async (n) => (await groupes(c[n])).groupes.find((x) => x.id === gid).moi;
  assert.equal((await admin.post('groupes.php', { action: 'paiements_valider', codes: [(await moi('r1')).code, (await moi('r2')).code] })).valides, 2);
  // Réservistes
  for (const n of ['s1', 's2', 's3']) assert.equal((await c[n].post('groupes.php', { action: 'rejoindre', id: gid })).state, 2);
  const a = (n) => `To: reprise-${n}@example.com`;

  // 1) s1 paie : r5 (dernier régulier non payé) passe en réserve ; deux places restent à payer → place-reprise, pas place-perdue
  let avant = readFileSync(mailFile, 'utf-8').length;
  assert.equal((await admin.post('groupes.php', { action: 'paiements_valider', codes: [(await moi('s1')).code] })).valides, 1);
  let m = mails(avant);
  assert.ok(m.some((x) => x.startsWith(a('r5')) && reprise(x)));
  assert.ok(!m.some(perdue));
  assert.equal((await moi('r5')).state, 2);
  assert.equal((await moi('s1')).state, 1);

  // 2) r5 (déplacé) paie : il reprend une place (celle de r4, dernier régulier non payé) ; une place reste → place-reprise pour r4
  avant = readFileSync(mailFile, 'utf-8').length;
  assert.equal((await admin.post('groupes.php', { action: 'paiements_valider', codes: [(await moi('r5')).code] })).valides, 1);
  m = mails(avant);
  assert.equal((await moi('r5')).state, 1);
  assert.equal((await moi('r4')).state, 2);
  assert.ok(m.some((x) => x.startsWith(a('r4')) && reprise(x)));
  assert.ok(!m.some(perdue));

  // 3) s2 paie : plus aucune place à payer → place-perdue pour les réguliers déplacés qui n'ont pas payé (r3, r4), pas pour s3
  avant = readFileSync(mailFile, 'utf-8').length;
  assert.equal((await admin.post('groupes.php', { action: 'paiements_valider', codes: [(await moi('s2')).code] })).valides, 1);
  m = mails(avant);
  assert.equal((await moi('r3')).state, 2);
  assert.ok(m.some((x) => x.startsWith(a('r3')) && perdue(x)));
  assert.ok(m.some((x) => x.startsWith(a('r4')) && perdue(x)));
  assert.ok(!m.some((x) => x.startsWith(a('s3')) && perdue(x)));
  assert.ok(!m.some(reprise));
  // 4) s3 paie alors que toutes les places sont payées : somme mise en crédit, reste sur la liste de réserve, prévenu
  avant = readFileSync(mailFile, 'utf-8').length;
  assert.equal((await admin.post('groupes.php', { action: 'paiements_valider', codes: [(await moi('s3')).code] })).valides, 1);
  assert.deepEqual([(await moi('s3')).state, (await moi('s3')).paye], [2, false]);
  assert.equal((await groupes(c.s3)).credit, 10);
  assert.ok(mails(avant).some((x) => x.startsWith(a('s3')) && /mis en crédit/.test(x)));
});

test('cours collectif : création, rejoindre, liste de réserve, paiements, œuvres, désistement, échéances', { skip }, async () => {
  const admin = await adminConnecte();
  const groupes = async (c) => (await c.get('/api/groupes.php')).json();
  const taches = (maintenant) => spawnSync('php', ['-d', `sendmail_path=cat >> ${mailFile}`, join(DIST, 'api', '_taches.php')], {
    env: { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite'), CAMI_MAINTENANT: maintenant }, encoding: 'utf-8',
  });
  const mails = (avant) => readFileSync(mailFile, 'utf-8').slice(avant).split(/(?=^To: )/m).filter((m) => m.startsWith('To: '));
  const d = new Date(); d.setDate(d.getDate() + 40);
  const J = d.toLocaleDateString('sv');
  assert.equal((await admin.post('cours.php', { action: 'dispos_enregistrer', semaine: '', creneaux: [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, debut: '09:00', fin: '18:00' })) })).ok, true);

  // Visiteur : liste visible, aucune action
  const visiteur = client();
  assert.equal((await groupes(visiteur)).ok, true);
  assert.equal((await visiteur.post('groupes.php', { action: 'creer', type: 'B', debut: `${J} 10:30` })).erreur, 'connexion');

  const eleves = [];
  for (let i = 1; i <= 6; i++) { const c = client(); await inscrireEtConfirmer(c, `groupe${i}@example.com`, { pseudo: `G${i}`, niveau: 'intermediaire' }); eleves.push(c); }
  const [e1, e2, e3, e4, e5, e6] = eleves;
  assert.equal((await groupes(e1)).niveau, 'intermediaire');   // niveau donné à l'inscription

  // Création : hors disponibilités refusée ; créneau pris d'office, nom tiré au hasard, Philippe prévenu
  assert.equal((await e1.post('groupes.php', { action: 'creer', type: 'B', debut: `${J} 18:00` })).erreur, 'indisponible');
  let avant = readFileSync(mailFile, 'utf-8').length;
  let r = await e1.post('groupes.php', { action: 'creer', type: 'B', niveau: 'intermediaire', debut: `${J} 10:30` });
  assert.equal(r.ok, true);
  const gid = r.id;
  assert.equal((await groupes(e1)).groupes.find((x) => x.id === gid).niveau, 'intermediaire');
  assert.match(r.code, /^[A-Z]{2}\d{2}$/);
  assert.ok(mails(avant).some((m) => m.startsWith('To: philippe.perret@analyse-musicale.fr') && /a créé un cours collectif/.test(m)));
  assert.equal((await e2.post('groupes.php', { action: 'creer', type: 'A', debut: `${J} 11:00` })).erreur, 'occupe');
  let g = (await groupes(e1)).groupes.find((x) => x.id === gid);
  assert.equal(g.statut, 'opened');
  assert.equal(g.places, 3);
  assert.ok(g.nom);
  assert.equal((await groupes(e2)).groupes.find((x) => x.id === gid).nom, undefined);   // nom inutile avant de rejoindre

  // Créneau pris aussi pour les cours solo/binôme
  assert.ok((await (await admin.get('/api/cours.php')).json()).occupes.some((o) => o.debut === `${J} 10:30`));

  // Œuvres : deux au plus, compositeur sans doublon de casse
  assert.equal((await e1.post('groupes.php', { action: 'oeuvre_proposer', id: gid, compositeur: 'Schubert', oeuvre: 'Impromptu op. 90 n° 3' })).ok, true);
  assert.equal((await e1.post('groupes.php', { action: 'oeuvre_proposer', id: gid, compositeur: 'schubert', oeuvre: 'Moment musical n° 3', mouvement: '', reference: 'D 780' })).ok, true);
  assert.equal((await e1.post('groupes.php', { action: 'oeuvre_proposer', id: gid, compositeur: 'Bach', oeuvre: 'Prélude' })).ok, true);   // 3 œuvres (issue #69)
  assert.equal((await e1.post('groupes.php', { action: 'oeuvre_proposer', id: gid, compositeur: 'Bach', oeuvre: 'Fugue' })).erreur, 'oeuvres_max');
  assert.equal((await e2.post('groupes.php', { action: 'oeuvre_proposer', id: gid, compositeur: 'Bach', oeuvre: 'Prélude' })).erreur, 'cours');
  const cat = (await groupes(e1)).catalogue;
  assert.equal(cat.filter((c) => c.nom.toLowerCase() === 'schubert').length, 1);
  assert.equal(cat.find((c) => c.nom === 'Schubert').oeuvres.length, 2);   // (Bach à part)

  // Le 4e élève forme le groupe : invitation à payer
  for (const c of [e2, e3]) assert.equal((await c.post('groupes.php', { action: 'rejoindre', id: gid })).state, 1);
  // Pousser une œuvre (issue #63) : une fois par élève, jamais la sienne, hors limite des 2 œuvres
  let props = (await groupes(e2)).groupes.find((x) => x.id === gid).propositions;
  assert.equal(props.length, 3);
  assert.equal((await e2.post('groupes.php', { action: 'oeuvre_pousser', id: gid, proposition: props[0].id })).ok, true);
  assert.equal((await e2.post('groupes.php', { action: 'oeuvre_pousser', id: gid, proposition: props[0].id })).erreur, 'deja_pousse');
  assert.equal((await e1.post('groupes.php', { action: 'oeuvre_pousser', id: gid, proposition: props[0].id })).erreur, 'propre');
  assert.equal((await e4.post('groupes.php', { action: 'oeuvre_pousser', id: gid, proposition: props[0].id })).erreur, 'cours');
  assert.equal((await e1.post('groupes.php', { action: 'oeuvre_pousser', id: gid, proposition: 999999 })).erreur, 'proposition');
  props = (await groupes(e2)).groupes.find((x) => x.id === gid).propositions;
  assert.deepEqual([props[0].soutiens, props[0].pousse, props[0].par, props[1].pousse], [1, true, 'G1', false]);
  assert.equal((await groupes(e1)).groupes.find((x) => x.id === gid).propositions[0].par, 'Vous');
  assert.equal((await e3.post('groupes.php', { action: 'rejoindre', id: gid })).erreur, 'deja');
  avant = readFileSync(mailFile, 'utf-8').length;
  assert.equal((await e4.post('groupes.php', { action: 'rejoindre', id: gid })).state, 1);
  assert.equal(mails(avant).filter((m) => /est formé\. Pour que le cours ait effectivement lieu/.test(m)).length, 4);
  g = (await groupes(e1)).groupes.find((x) => x.id === gid);
  assert.equal(g.statut, 'preset');
  assert.equal(g.places, 0);
  assert.equal(g.reserve, true);
  assert.deepEqual(g.eleves, ['G1', 'G2', 'G3', 'G4']);

  // Complet, pas payé par tous : liste de réserve
  r = await e5.post('groupes.php', { action: 'rejoindre', id: gid });
  assert.equal(r.state, 2);
  const codeReserve = r.code;

  // Paiements : liste avec les adresses ; le réserviste qui paie prend la place du dernier régulier qui n'a pas payé
  let p = (await groupes(admin)).paiements;
  assert.ok(p.some((x) => x.email === 'groupe5@example.com' && x.reserviste));
  assert.equal((await e1.post('groupes.php', { action: 'paiements_valider', codes: [codeReserve] })).erreur, 'acces');
  const code = async (c) => (await groupes(c)).groupes.find((x) => x.id === gid).moi.code;
  const codes123 = [await code(e1), await code(e2), await code(e3)];
  avant = readFileSync(mailFile, 'utf-8').length;
  assert.equal((await admin.post('groupes.php', { action: 'paiements_valider', codes: [codeReserve] })).valides, 1);
  assert.ok(mails(avant).some((m) => m.startsWith('To: groupe4@example.com') && /vous risquez de perdre votre place/.test(m)));
  assert.equal((await groupes(e4)).groupes.find((x) => x.id === gid).moi.state, 2);
  assert.equal((await groupes(e5)).groupes.find((x) => x.id === gid).moi.state, 1);

  // Tous les réguliers ont payé : programmé, lien de la visio
  avant = readFileSync(mailFile, 'utf-8').length;
  assert.equal((await admin.post('groupes.php', { action: 'paiements_valider', codes: codes123 })).valides, 3);
  g = (await groupes(e1)).groupes.find((x) => x.id === gid);
  assert.equal(g.statut, 'set');
  assert.ok(g.visio);
  assert.equal(mails(avant).filter((m) => /ont payé : le cours du .* aura bien lieu/.test(m)).length, 4);
  assert.equal((await e6.post('groupes.php', { action: 'rejoindre', id: gid })).erreur, 'complet');

  // Désistement d'un élève qui a payé : crédit ; la place revient au réserviste
  assert.equal((await e2.post('groupes.php', { action: 'quitter', id: gid })).erreur, 'choix');
  assert.equal((await e2.post('groupes.php', { action: 'quitter', id: gid, choix: 'credit' })).ok, true);
  assert.equal((await groupes(e2)).credit, 15);
  assert.equal((await groupes(e4)).groupes.find((x) => x.id === gid).moi.state, 1);
  assert.equal((await groupes(e1)).groupes.find((x) => x.id === gid).statut, 'preset');

  // Crédit : cours suivant payé d'office
  r = await e2.post('groupes.php', { action: 'creer', type: 'B', debut: `${J} 14:00` });
  assert.equal(r.paid, true);
  assert.equal((await groupes(e2)).credit, 0);

  // J-3 : groupe incomplet annulé ; l'élève qui a payé choisit crédit ou remboursement
  avant = readFileSync(mailFile, 'utf-8').length;
  const j3 = new Date(`${J}T14:00`); j3.setDate(j3.getDate() - 3); j3.setMinutes(j3.getMinutes() + 5);
  taches(`${j3.toLocaleDateString('sv')} ${j3.toTimeString().slice(0, 5)}`);
  g = (await groupes(e2)).groupes.find((x) => x.id === r.id);
  assert.equal(g.statut, 'cancelled');
  assert.ok(mails(avant).some((m) => m.startsWith('To: groupe2@example.com') && /est malheureusement annulé :/.test(m)));
  assert.equal((await e2.post('groupes.php', { action: 'suite', id: r.id, choix: 'remboursement' })).ok, true);
  assert.equal((await e2.post('groupes.php', { action: 'suite', id: r.id, choix: 'credit' })).erreur, 'statut');

  // J-2 : le premier groupe n'est pas payé par tous (G4 revenu en régulier sans payer) → annulé
  const j2 = new Date(`${J}T10:30`); j2.setDate(j2.getDate() - 2); j2.setMinutes(j2.getMinutes() + 5);
  taches(`${j2.toLocaleDateString('sv')} ${j2.toTimeString().slice(0, 5)}`);
  assert.equal((await groupes(e1)).groupes.find((x) => x.id === gid).statut, 'cancelled');
});

test('simulation locale : adresse du site (CAMI_SITE) dans les liens, SMS envoyés comme mails (CAMI_SMS_MAIL)', { skip }, () => {
  const dossier = mkdtempSync(join(tmpdir(), 'cami-sim-'));
  const mails = join(dossier, 'mails.txt');
  const code = `require '${DIST}/api/_cami.php'; require_once '${DIST}/api/_brevo.php'; echo SITE, "\\n"; var_export(brevo_sms('06 12 34 56 78', 'Essai'));`;
  const r = spawnSync('php', ['-d', `sendmail_path=cat >> ${mails}`, '-r', code], {
    env: { ...process.env, CAMI_DB: join(dossier, 'cami.sqlite'), CAMI_SITE: 'http://localhost:4330', CAMI_SMS_MAIL: '1', CAMI_SMS_FICHIER: '' },
    encoding: 'utf-8',
  });
  assert.equal(r.stdout, 'http://localhost:4330\ntrue');
  const mail = readFileSync(mails, 'utf-8');
  assert.match(mail, /To: sms-33612345678@simulation\.local/);
  assert.match(mail, /Essai/);
});

test('cours collectif : invitation envoyée aux adresses données (jamais mémorisées)', { skip }, async () => {
  const admin = await adminConnecte();
  assert.equal((await admin.post('cours.php', { action: 'dispos_enregistrer', semaine: '', creneaux: [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, debut: '09:00', fin: '18:00' })) })).ok, true);
  const c = client();
  await inscrireEtConfirmer(c, 'invitant@example.com', { pseudo: 'Invitant', niveau: 'debutant' });
  const d = new Date(); d.setDate(d.getDate() + 50);
  const r = await c.post('groupes.php', { action: 'creer', type: 'A', niveau: 'debutant', debut: `${d.toLocaleDateString('sv')} 09:00` });
  assert.equal(r.ok, true);
  // Au plus 3 mois à l'avance
  const loin = new Date(); loin.setDate(loin.getDate() + 100);
  assert.equal((await c.post('groupes.php', { action: 'creer', type: 'A', niveau: 'debutant', debut: `${loin.toLocaleDateString('sv')} 09:00` })).erreur, 'trop_loin');
  assert.equal((await c.post('groupes.php', { action: 'inviter', id: r.id, adresses: [] })).erreur, 'adresses');
  assert.equal((await c.post('groupes.php', { action: 'inviter', id: r.id, adresses: ['pas-une-adresse'] })).erreur, 'adresse');
  const avant = readFileSync(mailFile, 'utf-8').length;
  const i = await c.post('groupes.php', { action: 'inviter', id: r.id, adresses: ['ami1@example.com', 'AMI2@example.com', 'ami1@example.com'] });
  assert.equal(i.envoyees, 2);
  const mails = readFileSync(mailFile, 'utf-8').slice(avant);
  assert.match(mails, /To: ami1@example\.com/);
  assert.match(mails, /To: ami2@example\.com/);
  assert.match(mails, new RegExp(`cours/groupes/\\?cours=${r.id}`));
  assert.equal((await (await admin.get('/api/personnes.php')).json()).personnes.some((p) => p.email === 'ami1@example.com'), false);
  // Au plus 10 personnes invitées par jour
  const dix = (n, de = 0) => Array.from({ length: n }, (_, k) => `quota${de + k}@example.com`);
  const q = await c.post('groupes.php', { action: 'inviter', id: r.id, adresses: dix(9) });
  assert.deepEqual([q.erreur, q.restant], ['quota', 8]);
  assert.equal((await c.post('groupes.php', { action: 'inviter', id: r.id, adresses: dix(8) })).envoyees, 8);
  assert.deepEqual(await c.post('groupes.php', { action: 'inviter', id: r.id, adresses: dix(1, 20) }).then((x) => [x.erreur, x.restant]), ['quota', 0]);
  // Seul un participant du cours peut inviter
  const etranger = client();
  await inscrireEtConfirmer(etranger, 'etranger@example.com', { niveau: 'debutant' });
  assert.equal((await etranger.post('groupes.php', { action: 'inviter', id: r.id, adresses: ['x@example.com'] })).erreur, 'membre');
});

test('cours collectif : au plus 4 cours à venir créés par un même élève', { skip }, async () => {
  const admin = await adminConnecte();
  await admin.post('cours.php', { action: 'dispos_enregistrer', semaine: '', creneaux: [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, debut: '09:00', fin: '18:00' })) });
  const c = client();
  await inscrireEtConfirmer(c, 'createur4@example.com', { niveau: 'debutant' });
  const jour = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv'); };
  for (let n = 0; n < 4; n++) assert.equal((await c.post('groupes.php', { action: 'creer', type: 'B', niveau: 'debutant', debut: `${jour(70 + n)} 11:00` })).ok, true);
  assert.equal((await c.post('groupes.php', { action: 'creer', type: 'B', niveau: 'debutant', debut: `${jour(75)} 11:00` })).erreur, 'creations');
});

test('cours collectif : un code pour payer plusieurs cours d’un seul virement (lot)', { skip }, async () => {
  const admin = await adminConnecte();
  assert.equal((await admin.post('cours.php', { action: 'dispos_enregistrer', semaine: '', creneaux: [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, debut: '09:00', fin: '18:00' })) })).ok, true);
  const c = client();
  await inscrireEtConfirmer(c, 'lot@example.com', { pseudo: 'Lot', niveau: 'debutant' });
  const jour = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv'); };
  const a = await c.post('groupes.php', { action: 'creer', type: 'A', niveau: 'debutant', debut: `${jour(60)} 15:00` });
  const b = await c.post('groupes.php', { action: 'creer', type: 'A', niveau: 'debutant', debut: `${jour(61)} 15:00` });
  const mes = (await (await c.get('/api/groupes.php')).json()).groupes.filter((g) => [a.id, b.id].includes(g.id));
  const codes = mes.map((g) => g.moi.code);
  assert.equal((await c.post('groupes.php', { action: 'lot', codes: [codes[0]] })).erreur, 'lot');
  assert.equal((await client().post('groupes.php', { action: 'lot', codes })).erreur, 'connexion');
  const lot = await c.post('groupes.php', { action: 'lot', codes });
  assert.match(lot.code, /^[A-Z]{2}\d{2}$/);
  assert.equal((await c.post('groupes.php', { action: 'lot', codes: [...codes].reverse() })).code, lot.code);   // même cours : même code
  // Administration : code unitaire ET code groupé de chaque inscription
  const enAttente = (await (await admin.get('/api/groupes.php')).json()).paiements.filter((p) => codes.includes(p.code));
  assert.equal(enAttente.length, 2);
  assert.ok(enAttente.every((p) => p.lots.includes(lot.code)));
  assert.equal((await admin.post('groupes.php', { action: 'paiements_valider', codes: [lot.code] })).valides, 2);
  const apres = (await (await c.get('/api/groupes.php')).json()).groupes.filter((g) => [a.id, b.id].includes(g.id));
  assert.ok(apres.every((g) => g.moi.paye));
});

test('cours collectif : niveau de l’élève obligatoire pour créer (jamais pour rejoindre, issue #68), niveau du cours', { skip }, async () => {
  const admin = await adminConnecte();
  const groupes = async (c) => (await c.get('/api/groupes.php')).json();
  const d = new Date(); d.setDate(d.getDate() + 45);
  const J = d.toLocaleDateString('sv');
  await admin.post('cours.php', { action: 'dispos_enregistrer', semaine: '', creneaux: [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, debut: '09:00', fin: '18:00' })) });
  const sans = client();
  await inscrireEtConfirmer(sans, 'niveau-absent@example.com');
  const e = await groupes(sans);
  assert.equal(e.niveau, '');
  assert.deepEqual(Object.keys(e.niveaux), ['debutant', 'intermediaire', 'avance']);
  assert.equal((await sans.post('groupes.php', { action: 'creer', type: 'A', niveau: 'avance', debut: `${J} 09:00` })).erreur, 'niveau_user');
  assert.equal((await sans.post('groupes.php', { action: 'creer', type: 'A', niveau: 'avance', debut: `${J} 09:00`, niveau_user: 'x' })).erreur, 'niveau_user');
  assert.equal((await sans.post('groupes.php', { action: 'creer', type: 'A', niveau: 'x', debut: `${J} 09:00`, niveau_user: 'debutant' })).erreur, 'niveau');
  // Création au moins 5 jours à l'avance
  const proche = new Date(); proche.setDate(proche.getDate() + 3);
  assert.equal((await sans.post('groupes.php', { action: 'creer', type: 'A', niveau: 'avance', debut: `${proche.toLocaleDateString('sv')} 10:00`, niveau_user: 'debutant' })).erreur, 'delai');
  // Niveau de l'élève (débutant) fixé avec la demande ; cours créé à un autre niveau (avancé) : permis
  const r = await sans.post('groupes.php', { action: 'creer', type: 'A', niveau: 'avance', debut: `${J} 09:00`, niveau_user: 'debutant' });
  assert.equal(r.ok, true);
  const apres = await groupes(sans);
  assert.equal(apres.niveau, 'debutant');
  assert.equal(apres.groupes.find((g) => g.id === r.id).niveau, 'avance');
  // Rejoindre : aucun niveau demandé (issue #68)
  const autre = client();
  await inscrireEtConfirmer(autre, 'niveau-absent-2@example.com');
  assert.equal((await groupes(autre)).niveau, '');
  assert.equal((await autre.post('groupes.php', { action: 'rejoindre', id: r.id })).state, 1);
});

test('évaluation du niveau : niveau choisi à la main jamais écrasé par un renvoi des mêmes résultats', { skip }, async () => {
  const c = client();
  await inscrireEtConfirmer(c, 'eval-main@example.com');
  const res = { lecture: { niveau: 'intermediaire', le: '2027-01-01T10:00:00.000Z' }, theorie: { niveau: 'intermediaire', le: '2027-01-01T10:00:00.000Z' } };
  assert.equal((await c.post('evaluation.php', { resultats: res })).niveau, 'intermediaire');
  assert.equal((await c.post('groupes.php', { action: 'niveau', niveau_user: 'avance' })).niveau, 'avance');
  assert.equal((await c.post('evaluation.php', { resultats: res })).niveau, 'avance');
});

test('évaluation du niveau : résultats enregistrés sur le compte du visiteur identifié, le plus récent gardé', { skip }, async () => {
  const c = client();
  const r0 = await c.post('evaluation.php', { resultats: { lecture: { niveau: 'avance', le: '2027-01-01T10:00:00.000Z' } } });
  assert.equal(r0.status, 401);
  await inscrireEtConfirmer(c, 'evalue@example.com');
  const r1 = await c.post('evaluation.php', { resultats: {
    lecture: { niveau: 'intermediaire', secondes: 88.5, points: 15, le: '2027-01-01T10:00:00.000Z' },
    theorie: { niveau: 'inconnu', points: 3, le: '2027-01-01T10:00:00.000Z' },
  } });
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.evaluation, { lecture: { niveau: 'intermediaire', le: '2027-01-01T10:00:00.000Z', secondes: 88.5, points: 15 } });
  const r2 = await c.post('evaluation.php', { resultats: {
    lecture: { niveau: 'debutant', le: '2026-12-31T10:00:00.000Z' },
    theorie: { niveau: 'padawan', points: 4, sur: 20, le: '2027-01-01T11:00:00.000Z' },
  } });
  assert.equal(r2.evaluation.lecture.niveau, 'intermediaire');
  assert.deepEqual(r2.evaluation.theorie, { niveau: 'padawan', le: '2027-01-01T11:00:00.000Z', points: 4, sur: 20 });
  // Les deux tests passés : niveau du compte = moyenne arrondie vers le haut (issue #67) ; intermédiaire + padawan → débutant
  assert.equal(r2.niveau, 'debutant');
  const r3 = await c.post('evaluation.php', { resultats: { theorie: { niveau: 'avance', le: '2027-01-02T11:00:00.000Z' } } });
  assert.equal(r3.niveau, 'avance');   // intermédiaire + avancé → 2,5 → avancé
  assert.equal((await (await c.get('/api/groupes.php')).json()).niveau, 'avance');
  const c2 = client();
  await inscrireEtConfirmer(c2, 'evalue2@example.com');
  const un = await c2.post('evaluation.php', { resultats: { lecture: { niveau: 'padawan', le: '2027-01-01T10:00:00.000Z' } } });
  assert.equal(un.niveau, '');   // un seul test : niveau inchangé
  const deux = await c2.post('evaluation.php', { resultats: { theorie: { niveau: 'padawan', le: '2027-01-01T10:05:00.000Z' } } });
  assert.equal(deux.niveau, 'debutant');   // padawan + padawan → débutant (premier niveau des cours)
  const mixte = await c2.post('evaluation.php', { resultats: { theorie: { niveau: 'debutant', le: '2027-01-01T10:10:00.000Z' } } });
  assert.equal(mixte.niveau, 'debutant');   // padawan + débutant → 0,5 → débutant
  const inter = await c2.post('evaluation.php', { resultats: { lecture: { niveau: 'avance', le: '2027-01-01T10:15:00.000Z' } } });
  assert.equal(inter.niveau, 'intermediaire');   // avancé + débutant → 2 → intermédiaire
});
