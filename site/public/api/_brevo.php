<?php
// Brevo (compte « Icare Éditions ») : adresses du site enregistrées comme contacts,
// une liste par source dans le dossier « CAMI ».
// Clé API : <dossier des données>/brevo.key (hors dossier web). Sans clé (tests, local) : rien n'est fait.
// Un échec de Brevo ne bloque jamais le site : il est consigné dans <dossier des données>/brevo.log.
require_once __DIR__ . '/_cami.php';

const BREVO_API = 'https://api.brevo.com/v3';
// Listes du dossier « CAMI » (id 21) sur Brevo
const BREVO_LISTES = [
  'inscrit'        => 22,   // Inscrits (à la confirmation de l'inscription)
  'telechargement' => 23,   // Téléchargements Table d’analyse (au premier téléchargement)
  'contact'        => 24,   // Contacts (saisis à la main dans /admin/)
];

function brevo_cle(): string {
  $fichier = dossier_donnees() . '/brevo.key';
  return is_readable($fichier) ? trim((string) file_get_contents($fichier)) : '';
}

function brevo_journal(string $texte): void {
  @file_put_contents(dossier_donnees() . '/brevo.log', date('Y-m-d H:i:s') . ' ' . $texte . "\n", FILE_APPEND);
}

// Appel de l'API ; renvoie le code HTTP (0 : pas de clé ou échec réseau)
function brevo_appel(string $methode, string $chemin, ?array $donnees = null): int {
  $cle = brevo_cle();
  if ($cle === '' || !function_exists('curl_init')) return 0;
  $c = curl_init(BREVO_API . $chemin);
  curl_setopt_array($c, [
    CURLOPT_CUSTOMREQUEST => $methode,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 4,
    CURLOPT_TIMEOUT => 8,
    CURLOPT_HTTPHEADER => ['api-key: ' . $cle, 'accept: application/json', 'content-type: application/json'],
  ]);
  if ($donnees !== null) curl_setopt($c, CURLOPT_POSTFIELDS, json_encode($donnees, JSON_UNESCAPED_UNICODE));
  $reponse = curl_exec($c);
  $code = (int) curl_getinfo($c, CURLINFO_HTTP_CODE);
  if ($reponse === false || $code >= 300) {
    brevo_journal("$methode $chemin → " . ($reponse === false ? curl_error($c) : "$code $reponse"));
  }
  return $code;
}

// Enregistre (ou complète) le contact et l'ajoute à la liste de la source.
// Genre H|F → attribut SEXE.
function brevo_ajouter(string $email, string $source, string $genre = ''): bool {
  if (!isset(BREVO_LISTES[$source])) return false;
  $donnees = ['email' => strtolower(trim($email)), 'listIds' => [BREVO_LISTES[$source]], 'updateEnabled' => true];
  if (in_array($genre, ['H', 'F'], true)) $donnees['attributes'] = ['SEXE' => $genre];
  $code = brevo_appel('POST', '/contacts', $donnees);
  return $code >= 200 && $code < 300;
}

// Supprime le contact de Brevo
function brevo_supprimer(string $email): bool {
  $code = brevo_appel('DELETE', '/contacts/' . rawurlencode(strtolower(trim($email))) . '?identifierType=email_id');
  return ($code >= 200 && $code < 300) || $code === 404;
}

// Mail transactionnel par Brevo (texte + version mise en page) ; sans clé ou en cas d'échec : envoi direct par le serveur.
function brevo_mail(string $a, string $sujet, string $corps, string $repondre_a = ''): bool {
  $donnees = [
    'sender' => ['name' => 'CAMI — Classe d’Analyse Musicale', 'email' => EXPEDITEUR],
    'to' => [['email' => $a]],
    'subject' => $sujet,
    'textContent' => $corps,
    'htmlContent' => mail_html($corps),
  ];
  if ($repondre_a !== '') $donnees['replyTo'] = ['email' => $repondre_a];
  $code = brevo_appel('POST', '/smtp/email', $donnees);
  if ($code >= 200 && $code < 300) { avis_sms_mail($a, $sujet); return true; }
  return envoyer_mail($a, $sujet, $corps, null, $repondre_a);   // SMS d'avis envoyé par envoyer_mail
}

// --- SMS (crédits SMS Brevo) ---
// Users aux alertes par SMS (users.sms = 1, numéro saisi par l'administrateur) :
// - rappel de cours le plus proche du cours et alerte des jeudis 1 heure avant : SMS À LA PLACE du mail ;
// - tout autre mail : mail + SMS d'avis (modèle sms-avis-mail).
// Modèles : src/content/mails/sms/*.txt (sans ligne « Objet »).
// CAMI_SMS_FICHIER (tests) : SMS écrits dans ce fichier au lieu d'être envoyés.

const SMS_EXPEDITEUR = 'CAMI';
const SMS_MAX = 160;   // au-delà : SMS en plusieurs parties (plusieurs crédits)

// « 06 12 34 56 78 », « +33 6 … », « 0033 6 … » → « 33612345678 » ; '' si invalide
function tel_international(string $tel): string {
  $t = preg_replace('/[\s.\-()]/u', '', $tel);
  if (preg_match('/^0[1-9]\d{8}$/', $t)) return '33' . substr($t, 1);
  if (preg_match('/^(?:\+|00)([1-9]\d{5,14})$/', $t, $m)) return $m[1];
  return '';
}

// Caractères hors alphabet SMS (GSM) remplacés : un SMS = 160 caractères (70 sinon)
function sms_texte(string $t): string {
  $t = preg_replace(['/«[\s\x{00A0}\x{202F}]*/u', '/[\s\x{00A0}\x{202F}]*»/u'], '"', $t);   // « … » → "…"
  $t = strtr($t, [
    '’' => "'", '‘' => "'", '“' => '"', '”' => '"', '—' => '-', '–' => '-', '…' => '...',
    "\u{00A0}" => ' ', "\u{202F}" => ' ', 'œ' => 'oe', 'Œ' => 'OE', 'æ' => 'ae', 'â' => 'a', 'ê' => 'e', 'î' => 'i',
    'ô' => 'o', 'û' => 'u', 'ë' => 'e', 'ï' => 'i', 'ü' => 'u', 'ç' => 'c', 'Â' => 'A', 'Ê' => 'E', 'È' => 'E',
    'Î' => 'I', 'Ô' => 'O', 'Û' => 'U', 'À' => 'A', 'Ë' => 'E', 'Ï' => 'I',
  ]);
  return trim(preg_replace('/[ \t]+/', ' ', $t));
}

function brevo_sms(string $tel, string $texte): bool {
  $numero = tel_international($tel);
  if ($numero === '') return false;
  $texte = sms_texte($texte);
  $fichier = (string) getenv('CAMI_SMS_FICHIER');
  if ($fichier !== '') return file_put_contents($fichier, "$numero\t$texte\n", FILE_APPEND) !== false;
  if (getenv('CAMI_SMS_MAIL')) return mail("sms-$numero@simulation.local", 'SMS', $texte, 'From: ' . SMS_EXPEDITEUR . ' <sms@simulation.local>');   // simulation locale : SMS -> Mailpit
  $code = brevo_appel('POST', '/transactionalSMS/send', ['sender' => SMS_EXPEDITEUR, 'recipient' => $numero, 'content' => $texte, 'type' => 'transactional']);
  return $code >= 200 && $code < 300;
}

// User aux alertes par SMS (null sinon)
function user_sms(string $email): ?array {
  $st = db()->prepare("SELECT id, email, pseudo, genre, phone FROM users WHERE lower(email) = lower(?) AND sms = 1 AND phone <> ''");
  $st->execute([trim($email)]);
  return $st->fetch() ?: null;
}

// SMS d'un modèle (variables comme mail_modele)
function sms_modele(string $nom, array $v, string $genre): string {
  return trim(mail_modele($nom, $v, $genre)[1]);
}

// SMS d'avis d'un mail : sujet raccourci pour tenir dans un SMS
function avis_sms_mail(string $a, string $sujet): void {
  $u = user_sms($a);
  if (!$u) return;
  $reste = SMS_MAX - mb_strlen(sms_texte(sms_modele('sms/avis-mail', ['sujet' => ''], $u['genre'])));
  $sujet = trim($sujet);
  if (mb_strlen($sujet) > $reste) $sujet = rtrim(mb_substr($sujet, 0, max(0, $reste - 3))) . '...';
  brevo_sms($u['phone'], sms_modele('sms/avis-mail', ['sujet' => $sujet], $u['genre']));
}
