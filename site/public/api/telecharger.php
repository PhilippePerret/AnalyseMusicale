<?php
// Lien de téléchargement de la Table d'analyse → fichier envoyé (« Table Analyse.<ext> », cf. servir_fichier_ta).
// GET ?jeton=… : lien envoyé par mail ; le premier clic confirme l'adresse (telecharge_le).
// GET ?fichier=…&systeme=… : visiteur identifié (liens directs de /table-analyse/), téléchargement enregistré.
// Actualisation (adresse ayant déjà téléchargé) : version enregistrée, sans signalement (issue #53).
require __DIR__ . '/_brevo.php';

function aller(string $url): void {
  header('Location: ' . $url, true, 302);
  exit;
}

function signaler(array $t): void {
  brevo_ajouter($t['email'], 'telechargement');
  [$objet, $corps] = mail_modele('prof-telechargement', ['email' => $t['email'], 'systeme' => $t['systeme'], 'version' => $t['version'], 'date' => $t['telecharge_le']], null);
  envoyer_mail(NOTIFICATIONS, $objet, $corps);
}

// Adresse ayant déjà mené un téléchargement à son terme (lien du mail utilisé ou lien direct)
function deja_telecharge(string $email, int $sauf = 0): bool {
  $st = db()->prepare('SELECT 1 FROM telechargements WHERE lower(email) = ? AND telecharge_le IS NOT NULL AND id != ? LIMIT 1');
  $st->execute([strtolower($email), $sauf]);
  $oui = (bool) $st->fetchColumn();
  $st->closeCursor();
  return $oui;
}

$maintenant = date('Y-m-d H:i:s');
$jeton = (string) ($_GET['jeton'] ?? '');

if ($jeton !== '') {
  $st = db()->prepare('SELECT * FROM telechargements WHERE jeton = ?');
  $st->execute([$jeton]);
  $t = preg_match('/^[0-9a-f]{32}$/', $jeton) ? ($st->fetch() ?: null) : null;
  $st->closeCursor();
  unset($st);   // connexion libérable avant l'envoi du fichier (servir_fichier_ta)
  if (!$t) aller('/table-analyse/');
  $actualisation = $t['telecharge_le'] !== null || deja_telecharge($t['email'], (int) $t['id']);
  // Version effectivement servie (ancienne demande : celle de son lien GitHub)
  $version = version_fichier($t['fichier']);
  // Premier clic : adresse confirmée ; chaque clic compte comme un téléchargement
  db()->prepare('UPDATE telechargements SET telecharge_le = COALESCE(telecharge_le, ?), actualise_le = ?, version = ?, clics = clics + 1 WHERE id = ?')
    ->execute([$maintenant, $maintenant, $version, $t['id']]);
  if (!$actualisation) signaler(array_merge($t, ['version' => $version, 'telecharge_le' => $maintenant]));
  // Ancienne demande : lien d'une Release GitHub
  if (str_starts_with($t['fichier'], 'https://github.com/')) aller($t['fichier']);
  servir_fichier_ta($t['fichier']);
}

$fichier = (string) ($_GET['fichier'] ?? '');
$user = user_courant();
if (!$user || !fichier_disponible($fichier)) aller('/table-analyse/');
$t = [
  'email' => strtolower($user['email']),
  'systeme' => texte($_GET['systeme'] ?? '', 40),
  'fichier' => $fichier,
  'version' => version_fichier($fichier),
  'telecharge_le' => $maintenant,
];
$actualisation = deja_telecharge($t['email']);
db()->prepare('INSERT INTO telechargements (email, systeme, fichier, version, le, telecharge_le, actualise_le, clics) VALUES (?, ?, ?, ?, ?, ?, ?, 1)')
  ->execute([$t['email'], $t['systeme'], $fichier, $t['version'], $maintenant, $maintenant, $maintenant]);
if (!$actualisation) signaler($t);
servir_fichier_ta($fichier);
