<?php
// GET ?jeton=… : lien du mail de confirmation → compte confirmé, visiteur identifié.
require __DIR__ . '/_brevo.php';

$jeton = (string) ($_GET['jeton'] ?? '');
$st = db()->prepare('SELECT * FROM users WHERE jeton = ? AND jeton IS NOT NULL');
$st->execute([$jeton]);
$user = preg_match('/^[0-9a-f]{32}$/', $jeton) ? ($st->fetch() ?: null) : null;

if (!$user) {
  header('Location: /jeudis-analyse/?confirmation=invalide', true, 303);
  exit;
}

db()->prepare('UPDATE users SET confirme = 1, jeton = NULL, presence_attente = NULL, mdp = COALESCE(mdp_attente, mdp), mdp_attente = NULL, vu_le = ? WHERE id = ?')->execute([date('Y-m-d H:i:s'), $user['id']]);
// Nouvelle adresse (profil) : active maintenant (Brevo : ancienne adresse retirée)
$changement = $user['email_attente'] !== '';
if ($changement) {
  $libre = db()->prepare('SELECT 1 FROM users WHERE lower(email) = ? AND id != ?');
  $libre->execute([$user['email_attente'], $user['id']]);
  if (!$libre->fetch()) {
    if ($user['confirme']) brevo_supprimer($user['email']);
    db()->prepare("UPDATE users SET email = ?, email_attente = '' WHERE id = ?")->execute([$user['email_attente'], $user['id']]);
    $user['email'] = $user['email_attente'];
  }
}
brevo_ajouter($user['email'], 'inscrit', (string) $user['genre']);
if ($user['presence_attente']) ajouter_presence((int) $user['id'], $user['presence_attente']);
connecter($user);
// Page d'origine (donnée à l'inscription) ou calendrier des Jeudis : message de confirmation affiché
$retour = (string) $user['retour_confirmation'] ?: '/jeudis-analyse/';
db()->prepare("UPDATE users SET retour_confirmation = '' WHERE id = ?")->execute([$user['id']]);
header('Location: ' . $retour . (strpos($retour, '?') === false ? '?' : '&') . 'confirmation=' . ($changement ? 'adresse' : 'ok'), true, 303);
