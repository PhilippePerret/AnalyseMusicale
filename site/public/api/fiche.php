<?php
// Fiche d'un user (administrateur) : fiche flottante ouverte par un clic sur un nom (src/scripts/fiche-user.js).
// GET ?email=… ou ?eleve=<id student> : données de la fiche.
// POST JSON {action: enregistrer, id, email, prenom, nom, pseudo, genre, notes, phone, sms, avertir, auditeur, actif?}
require __DIR__ . '/_brevo.php';

const NOTES_MAX = 1000;

function fiche(array $u): array {
  $st = db()->prepare('SELECT id, actif FROM students WHERE user_id = ?');
  $st->execute([$u['id']]);
  $s = $st->fetch();
  return [
    'id' => (int) $u['id'],
    'email' => $u['email'],
    'prenom' => (string) $u['prenom'],
    'nom' => (string) $u['nom'],
    'pseudo' => (string) $u['pseudo'],
    'genre' => $u['genre'],
    'notes' => (string) $u['notes'],
    'phone' => (string) $u['phone'],
    'sms' => (bool) $u['sms'],
    'avertir' => ($u['prefs'] & PREF_AVERTIR) !== 0,
    'auditeur' => ($u['prefs'] & PREF_AUDITEUR) !== 0,
    'confirme' => (bool) $u['confirme'],
    'source' => $u['source'],
    'cree_le' => $u['cree_le'],
    'vu_le' => $u['vu_le'],
    'eleve' => $s ? ['id' => (int) $s['id'], 'actif' => (bool) $s['actif']] : null,
  ];
}

if (!est_admin(user_courant())) repondre(['ok' => false, 'erreur' => 'admin'], 403);

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
  if (isset($_GET['eleve'])) {
    $st = db()->prepare('SELECT u.* FROM users u JOIN students s ON s.user_id = u.id WHERE s.id = ?');
    $st->execute([(int) $_GET['eleve']]);
  } else {
    $st = db()->prepare('SELECT * FROM users WHERE lower(email) = lower(?)');
    $st->execute([trim((string) ($_GET['email'] ?? ''))]);
  }
  $u = $st->fetch();
  if (!$u) repondre(['ok' => false, 'erreur' => 'inconnu'], 404);
  repondre(['ok' => true, 'user' => fiche($u)]);
}

$e = entree_post();
if (($e['action'] ?? '') !== 'enregistrer') repondre(['ok' => false, 'erreur' => 'action'], 400);

$st = db()->prepare('SELECT * FROM users WHERE id = ?');
$st->execute([(int) ($e['id'] ?? 0)]);
$u = $st->fetch();
if (!$u) repondre(['ok' => false, 'erreur' => 'inconnu'], 404);

$email = strtolower(trim((string) ($e['email'] ?? '')));
if (!filter_var($email, FILTER_VALIDATE_EMAIL) || mb_strlen($email) > 200) repondre(['ok' => false, 'erreur' => 'email'], 422);
$st = db()->prepare('SELECT 1 FROM users WHERE lower(email) = ? AND id <> ?');
$st->execute([$email, $u['id']]);
if ($st->fetch()) repondre(['ok' => false, 'erreur' => 'email_pris'], 409);
$genre = in_array($e['genre'] ?? '', ['F', 'H', 'N'], true) ? $e['genre'] : 'N';
$phone = trim(preg_replace('/\s+/u', ' ', (string) ($e['phone'] ?? '')));
if ($phone !== '' && (tel_international($phone) === '' || mb_strlen($phone) > 30)) repondre(['ok' => false, 'erreur' => 'phone'], 422);
$sms = !empty($e['sms']);
if ($sms && $phone === '') repondre(['ok' => false, 'erreur' => 'sms'], 422);
$notes = trim(str_replace("\r\n", "\n", (string) ($e['notes'] ?? '')));
if (mb_strlen($notes) > NOTES_MAX) repondre(['ok' => false, 'erreur' => 'notes'], 422);
$prefs = ((int) $u['prefs'] & ~(PREF_AVERTIR | PREF_AUDITEUR))
  | (!empty($e['avertir']) ? PREF_AVERTIR : 0) | (!empty($e['auditeur']) ? PREF_AUDITEUR : 0);

db()->prepare('UPDATE users SET email = ?, prenom = ?, nom = ?, pseudo = ?, genre = ?, notes = ?, phone = ?, sms = ?, prefs = ? WHERE id = ?')
  ->execute([$email, texte($e['prenom'] ?? '', 60), texte($e['nom'] ?? '', 60), texte($e['pseudo'] ?? '', 60), $genre, $notes, $phone, $sms ? 1 : 0, $prefs, $u['id']]);
if (array_key_exists('actif', $e)) {
  db()->prepare('UPDATE students SET actif = ? WHERE user_id = ?')->execute([empty($e['actif']) ? 0 : 1, $u['id']]);
}

$st = db()->prepare('SELECT * FROM users WHERE id = ?');
$st->execute([$u['id']]);
repondre(['ok' => true, 'user' => fiche($st->fetch())]);
