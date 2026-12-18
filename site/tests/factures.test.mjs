// Tests de la facturation des cours côté serveur (dist/api/_factures*.php, issue #37) avec une base SQLite temporaire.
// Ignorés si PHP n'est pas disponible.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const API = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'api');
const phpOk = spawnSync('php', ['-v']).status === 0;
const skip = !phpOk && 'PHP indisponible';

const tmp = mkdtempSync(join(tmpdir(), 'cami-factures-'));
const mailFile = join(tmp, 'mails.txt');
writeFileSync(mailFile, '');
const env = { ...process.env, CAMI_DB: join(tmp, 'cami.sqlite'), CAMI_SMS_FICHIER: join(tmp, 'sms.txt') };

const php = (args, { entree = '', maintenant } = {}) => spawnSync('php', ['-d', `sendmail_path=cat >> ${mailFile}`, ...args], {
  env: maintenant ? { ...env, CAMI_MAINTENANT: maintenant } : env, input: entree, encoding: 'utf-8',
});
const cli = (args, donnees, maintenant) => JSON.parse(php([join(API, '_factures_cli.php'), ...args], { entree: donnees ? JSON.stringify(donnees) : '', maintenant }).stdout);
const sql = (code) => {
  const r = php(['-r', `require '${join(API, '_cami.php')}'; ${code}`]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return r.stdout;
};
const mails = (avant) => readFileSync(mailFile, 'utf-8').slice(avant);

test('facturation des cours : bilan, enregistrement, envoi, rappels', { skip }, () => {
  // Deux élèves : Berny (solo) et Claire + Marco (binôme) ; un cours non placé, un cours d'un autre mois
  sql(`$d = db(); $t = '2026-12-01 10:00';
    foreach ([[1, 'berny@example.com', 'Berny'], [2, 'claire@example.com', 'clairedm'], [3, 'marco@example.com', 'Marco']] as [$id, $e, $p]) {
      $d->prepare("INSERT INTO users (id, email, pseudo, mdp, genre, confirme, cree_le) VALUES (?, ?, ?, 'x', 'N', 1, ?)")->execute([$id, $e, $p, $t]);
      $d->prepare('INSERT INTO students (id, user_id, cree_le) VALUES (?, ?, ?)')->execute([$id, $id, $t]);
    }
    $d->exec("INSERT INTO groupes (id, solo, cree_le) VALUES (1, 1, '$t'), (2, 0, '$t')");
    $d->exec('INSERT INTO groupe_eleves VALUES (1, 1), (2, 2), (2, 3)');
    $c = $d->prepare('INSERT INTO cours (id, groupe_id, debut, duree, statut, cree_le) VALUES (?, ?, ?, 60, ?, ?)');
    foreach ([[1, 1, '2026-12-03 10:00', 'place'], [2, 1, '2026-12-10 10:00', 'place'], [3, 2, '2026-12-05 14:00', 'place'],
              [4, 1, '2026-12-17 10:00', 'demande'], [5, 1, '2027-01-07 10:00', 'place']] as [$id, $g, $deb, $s]) $c->execute([$id, $g, $deb, $s, $t]);`);

  const bilan = cli(['bilan', '2026-12']);
  assert.equal(bilan.mois_fr, 'décembre 2026');
  const par = Object.fromEntries(bilan.eleves.map((e) => [e.pseudo, e]));
  assert.deepEqual(Object.keys(par).sort(), ['Berny', 'Marco', 'clairedm']);
  assert.deepEqual(par.Berny.cours.map((c) => [c.id, c.eleves]), [[1, 1], [2, 1]]);
  assert.deepEqual(par.clairedm.cours.map((c) => [c.id, c.eleves]), [[3, 2]]);
  assert.equal(par.Berny.facture, null);
  assert.equal(cli(['bilan', 'nimporte']).ok, false);

  // Avant le 15 janvier 9 h : aucun rappel ; le 15 : premier avis ; 5 jours plus tard : rappel
  let avant = readFileSync(mailFile, 'utf-8').length;
  php([join(API, '_taches.php')], { maintenant: '2027-01-15 08:55' });
  assert.doesNotMatch(mails(avant), /restent à produire/);
  php([join(API, '_taches.php')], { maintenant: '2027-01-15 09:00' });
  assert.match(mails(avant), /Les factures des cours de décembre 2026 restent à produire\./);
  avant = readFileSync(mailFile, 'utf-8').length;
  php([join(API, '_taches.php')], { maintenant: '2027-01-18 09:00' });
  assert.doesNotMatch(mails(avant), /restent à produire/);
  php([join(API, '_taches.php')], { maintenant: '2027-01-20 09:05' });
  assert.match(mails(avant), /Rappel : les factures des cours de décembre 2026 restent à produire\./);

  // Factures enregistrées pour les trois élèves : plus de rappel
  for (const [uid, n] of [[1, 179], [2, 180], [3, 181]]) {
    assert.equal(cli(['enregistrer'], { mois: '2026-12', user_id: uid, longid: `CAM-20270102-${n}`, facture_id: n, montant: 40, cours: [1] }).ok, true);
  }
  assert.equal(cli(['enregistrer'], { mois: '2026-12', user_id: 1, longid: 'CAM-20270102-179', facture_id: 179, montant: 80, cours: [1, 2] }).ok, true);
  const b2 = Object.fromEntries(cli(['bilan', '2026-12']).eleves.map((e) => [e.pseudo, e]));
  assert.equal(b2.Berny.facture.montant, 80);
  assert.equal(b2.Berny.facture.envoyee_le, null);
  avant = readFileSync(mailFile, 'utf-8').length;
  php([join(API, '_taches.php')], { maintenant: '2027-01-30 09:00' });
  assert.doesNotMatch(mails(avant), /restent à produire/);

  // Envoi : mail à l'élève avec le PDF + copie à Philippe ; second envoi sans effet
  const pdf = join(tmp, 'Facture-Waterlot.pdf');
  writeFileSync(pdf, '%PDF-1.4 test');
  avant = readFileSync(mailFile, 'utf-8').length;
  const r = cli(['envoyer'], { mois: '2026-12', user_id: 1, pdf, nom_pdf: 'Facture-Waterlot.pdf' });
  assert.equal(r.ok, true);
  const m = mails(avant);
  assert.match(m, /To: berny@example\.com/);
  assert.match(m, /To: philippe\.perret@analyse-musicale\.fr/);
  assert.match(m, /Bonjour Berny,/);
  assert.match(m, /du mois de décembre 2026/);
  assert.match(m, /Facture-Waterlot\.pdf/);
  assert.equal(existsSync(pdf), false);
  assert.equal(cli(['envoyer'], { mois: '2026-12', user_id: 1, pdf, nom_pdf: 'x.pdf' }).envoyee_le, r.envoyee_le);
  assert.equal(cli(['envoyer'], { mois: '2026-12', user_id: 2, pdf: join(tmp, 'absent.pdf'), nom_pdf: 'x.pdf' }).ok, false);
});

test('facturation des cours : commande inconnue, accès web refusé', { skip }, () => {
  assert.equal(cli(['rien']).ok, false);
  assert.match(readFileSync(join(API, '_factures_cli.php'), 'utf-8'), /PHP_SAPI !== 'cli'/);
});
