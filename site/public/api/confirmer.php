<?php
// GET ?jeton=… : lien du mail de confirmation → compte confirmé, visiteur identifié.
require __DIR__ . '/_brevo.php';

$jeton = (string) ($_GET['jeton'] ?? '');
// Changement d'adresse (profil) : son propre jeton, jamais celui de l'inscription ; aucune connexion par ce lien
if (preg_match('/^[0-9a-f]{32}$/', $jeton)) {
  $st = db()->prepare("SELECT * FROM users WHERE jeton_adresse = ? AND email_attente != ''");
  $st->execute([$jeton]);
  if ($u = $st->fetch()) {
    $libre = db()->prepare('SELECT 1 FROM users WHERE lower(email) = ? AND id != ?');
    $libre->execute([$u['email_attente'], $u['id']]);
    if ($libre->fetch()) {
      db()->prepare("UPDATE users SET email_attente = '', jeton_adresse = NULL WHERE id = ?")->execute([$u['id']]);
      header('Location: /profil/?confirmation=adresse-prise', true, 303);
      exit;
    }
    if ($u['confirme']) brevo_supprimer($u['email']);
    db()->prepare("UPDATE users SET email = ?, email_attente = '', jeton_adresse = NULL WHERE id = ?")->execute([$u['email_attente'], $u['id']]);
    if ($u['confirme']) brevo_ajouter($u['email_attente'], 'inscrit', (string) $u['genre']);
    header('Location: /profil/?confirmation=adresse', true, 303);
    exit;
  }
}
$st = db()->prepare('SELECT * FROM users WHERE jeton = ? AND jeton IS NOT NULL');
$st->execute([$jeton]);
$user = preg_match('/^[0-9a-f]{32}$/', $jeton) ? ($st->fetch() ?: null) : null;

if (!$user) {
  header('Location: /jeudis-analyse/?confirmation=invalide', true, 303);
  exit;
}

db()->prepare('UPDATE users SET confirme = 1, jeton = NULL, presence_attente = NULL, mdp = COALESCE(mdp_attente, mdp), mdp_attente = NULL, vu_le = ? WHERE id = ?')->execute([date('Y-m-d H:i:s'), $user['id']]);
brevo_ajouter($user['email'], 'inscrit', (string) $user['genre']);
if ($user['presence_attente']) ajouter_presence((int) $user['id'], $user['presence_attente']);
connecter($user);
// Page d'origine (donnée à l'inscription) ou calendrier des Jeudis : message de confirmation affiché
$retour = (string) $user['retour_confirmation'] ?: '/jeudis-analyse/';
db()->prepare("UPDATE users SET retour_confirmation = '' WHERE id = ?")->execute([$user['id']]);
header('Location: ' . $retour . (strpos($retour, '?') === false ? '?' : '&') . 'confirmation=ok', true, 303);
