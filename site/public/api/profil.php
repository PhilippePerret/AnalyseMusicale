<?php
// Profil du visiteur identifié (/profil/).
// GET : {ok, profil: {email, pseudo, prenom, nom, genre, niveau, avertir, auditeur, alertes: [3j|1j|1h], sms, phone, email_attente}, niveaux, cours: {type, niveau} | null}
// POST {action: enregistrer, …} : champs du profil ; adresse changée → mail de confirmation à la nouvelle adresse
//   (changement fait au clic sur le lien) ;
// POST {action: mdp, actuel, nouveau} : mot de passe changé.
require __DIR__ . '/_groupes.php';

$user = user_courant();
if (!$user) repondre(['ok' => false, 'erreur' => 'connexion'], 401);

$profil = function (array $u): array {
  return [
    'email' => $u['email'], 'pseudo' => (string) $u['pseudo'], 'prenom' => (string) $u['prenom'], 'nom' => (string) $u['nom'],
    'genre' => $u['genre'], 'niveau' => (string) $u['niveau'],
    'avertir' => (bool) ((int) $u['prefs'] & PREF_AVERTIR), 'auditeur' => (bool) ((int) $u['prefs'] & PREF_AUDITEUR),
    'alertes' => array_keys(array_filter(PREF_SANS_ALERTE, function ($bit) use ($u) { return !((int) $u['prefs'] & $bit); })),
    'sms' => (bool) $u['sms'], 'phone' => (string) $u['phone'], 'email_attente' => (string) ($u['email_attente'] ?? ''),
  ];
};
$relire = function () use ($user): array {
  $st = db()->prepare('SELECT * FROM users WHERE id = ?');
  $st->execute([$user['id']]);
  return $st->fetch();
};

// Cours de l'user (lien « → Voir vos cours », issue #60) : cours collectif (le prochain, sinon le dernier)
// → {type, niveau} ; sinon cours particuliers/binôme → {} ; aucun → null
$cours_user = function () use ($user): ?array {
  $st = db()->prepare("SELECT g.type, g.niveau FROM groupcursus g JOIN user_per_groupcursus u ON u.groupcursus_id = g.id
    WHERE u.user_id = ? AND g.status != 'cancelled' ORDER BY (g.datetime < ?), abs(julianday(g.datetime) - julianday(?)) LIMIT 1");
  $maintenant = date('Y-m-d H:i', maintenant_cours());
  $st->execute([$user['id'], $maintenant, $maintenant]);
  $g = $st->fetch();
  $st->closeCursor();
  if ($g) return ['type' => $g['type'], 'niveau' => $g['niveau']];
  $student = student_de_user($user);
  return $student && groupes_du_student((int) $student['id']) ? ['type' => '', 'niveau' => ''] : null;
};
if ($_SERVER['REQUEST_METHOD'] !== 'POST') repondre(['ok' => true, 'profil' => $profil($user), 'niveaux' => NIVEAUX_GROUPE, 'cours' => $cours_user()]);

$e = entree_post();
$action = $e['action'] ?? '';

if ($action === 'mdp') {
  if (!password_verify((string) ($e['actuel'] ?? ''), (string) $user['mdp'])) repondre(['ok' => false, 'erreur' => 'mdp_actuel'], 422);
  $nouveau = (string) ($e['nouveau'] ?? '');
  if ($nouveau === '') repondre(['ok' => false, 'erreur' => 'mdp'], 422);
  db()->prepare('UPDATE users SET mdp = ? WHERE id = ?')->execute([password_hash($nouveau, PASSWORD_DEFAULT), $user['id']]);
  repondre(['ok' => true]);
}

if ($action === 'enregistrer') {
  if (!in_array($e['genre'] ?? '', ['F', 'H', 'N'], true)) repondre(['ok' => false, 'erreur' => 'genre'], 422);
  $niveau = (string) ($e['niveau'] ?? '');
  if ($niveau !== '' && !isset(NIVEAUX_GROUPE[$niveau])) repondre(['ok' => false, 'erreur' => 'niveau'], 422);
  $phone = texte($e['phone'] ?? '', 30);
  $sms = !empty($e['sms']);
  if ($sms && $phone === '') repondre(['ok' => false, 'erreur' => 'telephone'], 422);
  $prefs = ((int) $user['prefs'] & ~(PREF_AVERTIR | PREF_AUDITEUR)) | (!empty($e['avertir']) ? PREF_AVERTIR : 0) | (!empty($e['auditeur']) ? PREF_AUDITEUR : 0);
  // Alertes des directs voulues (issue #62) : liste des paliers cochés ; absente = inchangées
  if (isset($e['alertes']) && is_array($e['alertes'])) {
    foreach (PREF_SANS_ALERTE as $palier => $bit) $prefs = in_array($palier, $e['alertes'], true) ? $prefs & ~$bit : $prefs | $bit;
  }
  db()->prepare('UPDATE users SET pseudo = ?, prenom = ?, nom = ?, genre = ?, niveau = ?, prefs = ?, sms = ?, phone = ? WHERE id = ?')
    ->execute([texte($e['pseudo'] ?? '', 60), texte($e['prenom'] ?? '', 60), texte($e['nom'] ?? '', 60), $e['genre'], $niveau, $prefs, $sms ? 1 : 0, $phone, $user['id']]);
  // Nouvelle adresse : confirmée par le lien du mail envoyé à cette adresse
  $email = strtolower(trim((string) ($e['email'] ?? '')));
  $mail_envoye = false;
  if ($email !== '' && $email !== strtolower($user['email'])) {
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) repondre(['ok' => false, 'erreur' => 'email'], 422);
    $st = db()->prepare('SELECT 1 FROM users WHERE lower(email) = ? AND id != ?');
    $st->execute([$email, $user['id']]);
    if ($st->fetch()) repondre(['ok' => false, 'erreur' => 'existe'], 409);
    $jeton = bin2hex(random_bytes(16));
    db()->prepare("UPDATE users SET email_attente = ?, jeton = ?, retour_confirmation = '/profil/' WHERE id = ?")->execute([$email, $jeton, $user['id']]);
    [$objet, $corps] = mail_modele('compte/adresse-changement', ['pseudo' => (string) $user['pseudo'], 'lien' => SITE . '/api/confirmer.php?jeton=' . $jeton, 'email' => $email], $e['genre']);
    envoyer_mail($email, $objet, $corps);
    $mail_envoye = true;
  }
  repondre(['ok' => true, 'profil' => $profil($relire()), 'mail' => $mail_envoye]);
}

repondre(['ok' => false, 'erreur' => 'action'], 400);
