<?php
// Bibliothèque commune des scripts /api/ (inaccessible directement : voir .htaccess).
// Compatible PHP 7.4.
//
// Base SQLite hors du dossier web : /home/icare/data/analyse_musicale/cami.sqlite
// (variable d'environnement CAMI_DB pour les tests).

declare(strict_types=1);
date_default_timezone_set('Europe/Paris');
// Avertissements PHP : dans le journal, jamais dans les réponses JSON
ini_set('display_errors', '0');
ini_set('log_errors', '1');

const ADMINS     = ['philippe.perret@analyse-musicale.fr'];
const EXPEDITEUR = 'contact@analyse-musicale.fr';
define('SITE', getenv('CAMI_SITE') ?: 'https://www.analyse-musicale.fr');   // CAMI_SITE : simulation locale
const ZOOM_LIEN  = 'https://us06web.zoom.us/j/81245761799';   // salle des séances Zoom (issue #28)
const NOTIFICATIONS = 'philippe.perret@analyse-musicale.fr';   // reçoit les avis du site

// Préférences (users.prefs, champ de bits)
const PREF_AVERTIR  = 1;   // être averti des prochains jeudis
const PREF_AUDITEUR = 2;   // compte venir en auditeur/auditrice libre
// Alertes des directs refusées par palier (profil, issue #62) : bit posé = alerte NON voulue (défaut : toutes)
const PREF_SANS_ALERTE = ['3j' => 4, '1j' => 8, '1h' => 16];   // 3j = « En début de semaine » (lundi pour un jeudi)

const SCHEMA = <<<SQL
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  pseudo TEXT,
  mdp TEXT NOT NULL,                -- password_hash()
  genre TEXT NOT NULL DEFAULT 'N',  -- F, H ou N (discret)
  prefs INTEGER NOT NULL DEFAULT 0,
  confirme INTEGER NOT NULL DEFAULT 0,
  jeton TEXT,                       -- jeton de confirmation de l'adresse
  presence_attente TEXT,            -- jeudi à enregistrer à la confirmation
  cree_le TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'site',  -- site | main (saisi par l'administrateur)
  cgu_le TEXT,                      -- acceptation des CGU
  vu_le TEXT                        -- dernière connexion (dernier contact)
);
CREATE TABLE IF NOT EXISTS seances (
  jour TEXT PRIMARY KEY,            -- AAAA-MM-JJ (un jeudi)
  compositeur TEXT NOT NULL DEFAULT '',
  oeuvre TEXT NOT NULL DEFAULT '',
  analyste TEXT NOT NULL DEFAULT 'Ph. Perret',
  debut TEXT NOT NULL DEFAULT '19:00',
  fin TEXT NOT NULL DEFAULT '22:00',
  youtube TEXT NOT NULL DEFAULT '',
  partition TEXT NOT NULL DEFAULT '',  -- URL de la partition
  vignette TEXT NOT NULL DEFAULT '',   -- titre affiché dans la case du calendrier (issue #27)
  diffusion TEXT NOT NULL DEFAULT 'youtube'  -- youtube (direct) | zoom (issue #28)
);
CREATE TABLE IF NOT EXISTS telechargements (   -- Table d'analyse : demandes de lien et téléchargements
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  systeme TEXT NOT NULL,
  fichier TEXT NOT NULL,
  le TEXT NOT NULL,                 -- date de la demande (ou de la saisie)
  version TEXT NOT NULL DEFAULT '',
  jeton TEXT,                       -- jeton du lien envoyé par mail
  telecharge_le TEXT,               -- premier clic sur le lien : adresse confirmée
  source TEXT NOT NULL DEFAULT 'site',  -- site | main (saisi par l'administrateur)
  cgu_le TEXT,                      -- acceptation des CGU
  clics INTEGER NOT NULL DEFAULT 0,  -- téléchargements effectifs par ce lien (issue #29)
  actualise_le TEXT                 -- dernier téléchargement par ce lien (issue #53)
);
CREATE TABLE IF NOT EXISTS contacts (   -- adresses seules, saisies par l'administrateur
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  pseudo TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT 'N',
  cree_le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invitations (   -- invitations de l'administrateur (adresses : JSON)
  id INTEGER PRIMARY KEY,
  objet TEXT NOT NULL,
  message TEXT NOT NULL,
  adresses TEXT NOT NULL,     -- JSON [{email, genre (H|F)}]
  programmee_le TEXT,        -- envoi programmé (AAAA-MM-JJ HH:MM), NULL sinon
  envoyee_le TEXT,
  envoyes INTEGER,
  echecs TEXT,               -- adresses en échec (JSON)
  cree_le TEXT NOT NULL,
  modifiee_le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (   -- une ligne par personne et par invitation envoyée
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  genre TEXT NOT NULL,
  invitation_id INTEGER NOT NULL,
  invite_le TEXT NOT NULL,
  UNIQUE (email, invitation_id)
);
CREATE TABLE IF NOT EXISTS alertes_envoyees (   -- alertes des directs : palier (3j, 1j, 1h) traité pour une séance
  jour TEXT NOT NULL,
  palier TEXT NOT NULL,
  envoyee_le TEXT NOT NULL,
  envoyes INTEGER,              -- NULL : palier sauté (un palier plus proche était déjà dû)
  PRIMARY KEY (jour, palier)
);
CREATE TABLE IF NOT EXISTS alertes_refus (   -- refus des alertes : jour = '' → toutes les séances
  email TEXT NOT NULL,
  jour TEXT NOT NULL DEFAULT '',
  le TEXT NOT NULL,
  PRIMARY KEY (email, jour)
);
CREATE TABLE IF NOT EXISTS presences (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jour TEXT NOT NULL REFERENCES seances(jour) ON DELETE CASCADE,
  PRIMARY KEY (user_id, jour)
);
-- Cours (issue #13) : élèves, groupes (chaque groupe = des élèves + le professeur), cours, disponibilités du professeur
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  rappels TEXT NOT NULL DEFAULT '[1440,60]',   -- délais des rappels, en minutes avant le cours (JSON)
  cree_le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS groupes (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL DEFAULT '',     -- vide : groupe solo (affiché au nom de l'élève)
  solo INTEGER NOT NULL DEFAULT 0,  -- groupe créé d'office avec l'élève
  lieu TEXT NOT NULL DEFAULT '',    -- lieu habituel (lien visio ou adresse)
  cree_le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS groupe_eleves (
  groupe_id INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  PRIMARY KEY (groupe_id, student_id)
);
CREATE TABLE IF NOT EXISTS cours (
  id INTEGER PRIMARY KEY,
  groupe_id INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE,
  debut TEXT,                       -- AAAA-MM-JJ HH:MM ; NULL : cours accordé, créneau à placer par l'élève
  duree INTEGER NOT NULL,           -- minutes
  statut TEXT NOT NULL,             -- a_placer | place | demande | refuse
  lieu TEXT NOT NULL DEFAULT '',
  oeuvres TEXT NOT NULL DEFAULT '',
  programme TEXT NOT NULL DEFAULT '',
  travail TEXT NOT NULL DEFAULT '',
  raison TEXT NOT NULL DEFAULT '',  -- raison du refus d'une demande
  serie TEXT,                       -- rendez-vous régulier : identifiant commun aux cours de la série
  cree_le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dispos (   -- disponibilités du professeur
  id INTEGER PRIMARY KEY,
  semaine TEXT NOT NULL DEFAULT '', -- '' : générales ; AAAA-MM-JJ (lundi) : propres à cette semaine
  jour INTEGER NOT NULL,            -- 1 lundi … 7 dimanche
  debut TEXT NOT NULL,              -- HH:MM
  fin TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS semaines_reglees (semaine TEXT PRIMARY KEY);   -- semaines aux disponibilités propres
CREATE TABLE IF NOT EXISTS lieux (   -- lieux mémorisés (lien visio ou adresse)
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL UNIQUE,
  valeur TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS demandes_cours (   -- formulaire « Je veux prendre des cours » (/cours/demande/)
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  email TEXT NOT NULL,
  frequence TEXT NOT NULL,          -- clé de FREQUENCES (_cours.php)
  creneaux TEXT NOT NULL,           -- JSON [{jour (1 lundi … 7 dimanche), debut HH:MM, fin HH:MM}], par ordre de préférence
  niveaux TEXT NOT NULL,            -- JSON {cle de CONNAISSANCES: cle de NIVEAUX}
  jeton TEXT,                       -- jeton du lien de confirmation de l'adresse
  confirmee_le TEXT,                -- adresse confirmée : demande transmise à l'administrateur
  cree_le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rappels_cours (   -- rappel traité : cours, destinataire, délai, horaire du cours
  cours_id INTEGER NOT NULL REFERENCES cours(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  delai INTEGER NOT NULL,
  debut TEXT NOT NULL,
  envoye INTEGER NOT NULL DEFAULT 0,   -- 0 : sauté (déjà passé à la programmation, ou délai plus proche dû)
  PRIMARY KEY (cours_id, user_id, delai, debut)
);
CREATE TABLE IF NOT EXISTS factures_cours (   -- factures mensuelles des cours (section locale « Facturation des cours »)
  mois TEXT NOT NULL,               -- AAAA-MM : mois des cours facturés
  user_id INTEGER NOT NULL,
  longid TEXT NOT NULL,             -- n° de la facture (DATA de l'entreprise), ex. CAM-20270102-179
  facture_id INTEGER NOT NULL,      -- identifiant de la facture dans les DATA
  montant REAL NOT NULL,
  cours TEXT NOT NULL DEFAULT '[]', -- identifiants des cours facturés (JSON)
  produite_le TEXT NOT NULL,
  envoyee_le TEXT,
  PRIMARY KEY (mois, user_id)
);
CREATE TABLE IF NOT EXISTS factures_rappels (   -- rappels à Philippe : factures du mois à produire
  mois TEXT PRIMARY KEY,
  nombre INTEGER NOT NULL,
  dernier TEXT NOT NULL
);
-- Cours collectif (Manuel/adocs/cours.adoc) : un groupe = un cours d'une heure, d'un type (A à D : tarif et nombre d'élèves)
CREATE TABLE IF NOT EXISTS groupcursus (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,               -- A | B | C | D (TYPES_GROUPE, _groupes.php)
  name TEXT NOT NULL,               -- nom « humain », tiré au hasard parmi les noms libres
  status TEXT NOT NULL DEFAULT 'opened',   -- opened | preset | set | cancelled (running, complete : déduits de l'heure)
  duration INTEGER NOT NULL DEFAULT 60,
  datetime TEXT NOT NULL,           -- AAAA-MM-JJ HH:MM
  raison TEXT NOT NULL DEFAULT '',  -- raison de l'annulation
  created_by INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_per_groupcursus (
  groupcursus_id INTEGER NOT NULL REFERENCES groupcursus(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state INTEGER NOT NULL DEFAULT 1, -- 1 régulier | 2 réserviste
  paid_at TEXT,
  code TEXT NOT NULL UNIQUE,        -- code du virement (2 lettres, 2 chiffres), propre à l'inscription
  choix TEXT NOT NULL DEFAULT '',   -- cours annulé et payé : credit | remboursement (choix de l'élève)
  joined_at TEXT NOT NULL,
  PRIMARY KEY (groupcursus_id, user_id)
);
CREATE TABLE IF NOT EXISTS lots_paiement (   -- cours collectif : un virement pour plusieurs cours (un code pour tous)
  code TEXT PRIMARY KEY,             -- même forme que les codes des inscriptions
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  codes TEXT NOT NULL,               -- codes des inscriptions réglées, séparés par une espace (triés)
  cree_le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS compositeurs (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS oeuvres (
  id INTEGER PRIMARY KEY,
  compositeur_id INTEGER NOT NULL REFERENCES compositeurs(id) ON DELETE CASCADE,
  titre TEXT NOT NULL COLLATE NOCASE,
  UNIQUE (compositeur_id, titre)
);
CREATE TABLE IF NOT EXISTS propositions (   -- œuvres proposées par un élève pour un cours collectif (2 au plus)
  id INTEGER PRIMARY KEY,
  groupcursus_id INTEGER NOT NULL REFERENCES groupcursus(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  oeuvre_id INTEGER NOT NULL REFERENCES oeuvres(id),
  mouvement TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  cree_le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS soutiens (   -- œuvre proposée « poussée » par un autre élève du cours, une fois par élève (issue #63)
  proposition_id INTEGER NOT NULL REFERENCES propositions(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cree_le TEXT NOT NULL,
  PRIMARY KEY (proposition_id, user_id)
);
CREATE TABLE IF NOT EXISTS credits (   -- crédits des élèves (cours payé puis annulé), en euros ; montant négatif : crédit utilisé
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  montant REAL NOT NULL,
  libelle TEXT NOT NULL,
  le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS groupes_annulations (   -- participations annulées par l'élève (limite des annulations de cours payés)
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  groupcursus_id INTEGER NOT NULL,
  paye INTEGER NOT NULL DEFAULT 0,
  choix TEXT NOT NULL DEFAULT '',
  le TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invitations_envois (   -- cours collectifs : personnes invitées par user et par jour (quota, abus signalés)
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jour TEXT NOT NULL,                -- AAAA-MM-JJ
  nombre INTEGER NOT NULL DEFAULT 0,
  signale INTEGER NOT NULL DEFAULT 0,   -- 1 : série abusive signalée à Philippe
  PRIMARY KEY (user_id, jour)
);
CREATE TABLE IF NOT EXISTS groupes_echeances (   -- échéance traitée pour un cours collectif (j5, j3, j2, rappels r1440, r60)
  groupcursus_id INTEGER NOT NULL REFERENCES groupcursus(id) ON DELETE CASCADE,
  palier TEXT NOT NULL,
  le TEXT NOT NULL,
  PRIMARY KEY (groupcursus_id, palier)
);
SQL;

function dossier_donnees(): string {
  return dirname(getenv('CAMI_DB') ?: '/home/icare/data/analyse_musicale/cami.sqlite');
}

// Connexion unique à la base. db(true) la ferme (avant un envoi long : téléchargement).
function db(bool $fermer = false): ?PDO {
  static $pdo = null;
  if ($fermer) { $pdo = null; return null; }
  if ($pdo) return $pdo;
  $fichier = getenv('CAMI_DB') ?: '/home/icare/data/analyse_musicale/cami.sqlite';
  if (!is_dir(dirname($fichier))) mkdir(dirname($fichier), 0750, true);
  $pdo = new PDO('sqlite:' . $fichier, null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_TIMEOUT => 10,   // base occupée : attente maximale de 10 s (60 s par défaut)
  ]);
  $pdo->exec('PRAGMA foreign_keys = ON');
  $pdo->exec(SCHEMA);
  migrer($pdo);
  return $pdo;
}

// Colonnes ajoutées après la création de la base
function migrer(PDO $pdo): void {
  $ajouts = [
    'seances' => ['partition' => "TEXT NOT NULL DEFAULT ''", 'vignette' => "TEXT NOT NULL DEFAULT ''", 'diffusion' => "TEXT NOT NULL DEFAULT 'youtube'"],
    'users' => [
      'source' => "TEXT NOT NULL DEFAULT 'site'", 'cgu_le' => 'TEXT', 'vu_le' => 'TEXT',
      'phone' => "TEXT NOT NULL DEFAULT ''",   // téléphone, saisi par l'administrateur
      'sms' => 'INTEGER NOT NULL DEFAULT 0',   // 1 : alertes par SMS (numéro obligatoire)
      'notes' => "TEXT NOT NULL DEFAULT ''",   // notes de l'administrateur
      'prenom' => "TEXT NOT NULL DEFAULT ''",
      'nom' => "TEXT NOT NULL DEFAULT ''",
      'niveau' => "TEXT NOT NULL DEFAULT ''",   // cours collectif : '' (non indiqué) | debutant | intermediaire | avance
      'evaluation' => "TEXT NOT NULL DEFAULT ''",   // évaluation du niveau, JSON {lecture: {niveau, secondes, points, le}, theorie: {niveau, points, sur, le}}
      'retour_confirmation' => "TEXT NOT NULL DEFAULT ''",
      'email_attente' => "TEXT NOT NULL DEFAULT ''",   // nouvelle adresse (profil), active au clic sur le lien du mail envoyé à cette adresse   // page où revenir après le clic sur le lien de confirmation du mail
      'jeton_adresse' => 'TEXT',   // lien de confirmation d'un changement d'adresse (profil) : seul ce jeton active email_attente
      'mdp_attente' => 'TEXT',   // mot de passe choisi à l'inscription d'un user ajouté par l'administrateur, actif après confirmation (issue #45)
    ],
    'cours' => ['programme' => "TEXT NOT NULL DEFAULT ''"],
    'user_per_groupcursus' => ['deplace_le' => 'TEXT'],
    'invitations_envois' => ['signale' => 'INTEGER NOT NULL DEFAULT 0'],   // régulier passé sur la liste de réserve (un réserviste a payé avant lui)
    'groupcursus' => ['niveau' => "TEXT NOT NULL DEFAULT 'debutant'"],   // debutant | intermediaire | avance
    'students' => ['actif' => 'INTEGER NOT NULL DEFAULT 1'],   // 0 : élève inactif, sans accès à /cours/student/ (issue #20)
    'telechargements' => [
      'version' => "TEXT NOT NULL DEFAULT ''",
      'jeton' => 'TEXT',
      'telecharge_le' => 'TEXT',
      'source' => "TEXT NOT NULL DEFAULT 'site'",
      'cgu_le' => 'TEXT',
      'clics' => 'INTEGER NOT NULL DEFAULT 0',
      'actualise_le' => 'TEXT',   // dernier téléchargement par ce lien (issue #53)
    ],
  ];
  foreach ($ajouts as $table => $definitions) {
    $colonnes = $pdo->query("PRAGMA table_info($table)")->fetchAll(PDO::FETCH_COLUMN, 1);
    foreach ($definitions as $colonne => $definition) {
      if (!in_array($colonne, $colonnes, true)) $pdo->exec("ALTER TABLE $table ADD COLUMN $colonne $definition");
    }
  }
  // Version 1 : le texte saisi dans l'ancien champ « Travail effectué » des cours devient leur « Programme »
  if ((int) $pdo->query('PRAGMA user_version')->fetchColumn() < 1) {
    $pdo->exec("UPDATE cours SET programme = travail, travail = '' WHERE programme = '' AND travail != ''");
    $pdo->exec('PRAGMA user_version = 1');
  }
  // Version 2 : titre de vignette des séances existantes = leur compositeur (issue #27)
  if ((int) $pdo->query('PRAGMA user_version')->fetchColumn() < 2) {
    $pdo->exec("UPDATE seances SET vignette = compositeur WHERE vignette = ''");
    $pdo->exec('PRAGMA user_version = 2');
  }
  // Version 3 : un téléchargement compté pour chaque lien déjà utilisé (issue #29)
  if ((int) $pdo->query('PRAGMA user_version')->fetchColumn() < 3) {
    $pdo->exec('UPDATE telechargements SET clics = 1 WHERE telecharge_le IS NOT NULL AND clics = 0');
    $pdo->exec('PRAGMA user_version = 3');
  }
}

// --- Session (fichiers dans le dossier des données, 90 jours) ---

function demarrer_session(): void {
  if (session_status() === PHP_SESSION_ACTIVE) return;
  $duree = 60 * 60 * 24 * 90;
  $dossier = dossier_donnees() . '/sessions';
  if (!is_dir($dossier)) mkdir($dossier, 0700, true);
  ini_set('session.gc_maxlifetime', (string) $duree);
  session_save_path($dossier);
  session_name('cami');
  $https = ($_SERVER['HTTPS'] ?? '') === 'on' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
  session_set_cookie_params(['lifetime' => $duree, 'path' => '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
  session_start();
}

function user_courant(): ?array {
  if (!isset($_COOKIE['cami'])) return null;   // pas de session ouverte pour un simple visiteur
  demarrer_session();
  $uid = (int) ($_SESSION['uid'] ?? 0);
  // Session libérée aussitôt lue : les requêtes simultanées d'un même visiteur ne s'attendent plus
  // (connecter() et la déconnexion la rouvrent)
  session_write_close();
  if (!$uid) return null;
  $st = db()->prepare('SELECT * FROM users WHERE id = ? AND confirme = 1');
  $st->execute([$uid]);
  $user = $st->fetch() ?: null;
  $st->closeCursor();
  return $user;
}

function connecter(array $user): void {
  demarrer_session();
  session_regenerate_id(true);
  $_SESSION['uid'] = (int) $user['id'];
}

function est_admin(?array $user): bool {
  return $user !== null && in_array(strtolower($user['email']), ADMINS, true);
}

function user_public(?array $user): ?array {
  if ($user === null) return null;
  return ['pseudo' => $user['pseudo'] ?: '', 'genre' => $user['genre'], 'admin' => est_admin($user)];
}

// --- Requêtes / réponses ---

function repondre(array $donnees, int $code = 200): void {
  http_response_code($code);
  header('Content-Type: application/json; charset=utf-8');
  header('Cache-Control: no-store');
  echo json_encode($donnees, JSON_UNESCAPED_UNICODE);
  exit;
}

// POST JSON avec l'en-tête X-Cami (un autre site ne peut pas l'envoyer sans autorisation CORS)
function entree_post(): array {
  if ($_SERVER['REQUEST_METHOD'] !== 'POST' || ($_SERVER['HTTP_X_CAMI'] ?? '') !== '1') {
    repondre(['ok' => false, 'erreur' => 'requete'], 400);
  }
  $donnees = json_decode((string) file_get_contents('php://input'), true);
  return is_array($donnees) ? $donnees : [];
}

function texte($valeur, int $max): string {
  return mb_substr(trim(str_replace(["\r", "\n"], ' ', (string) $valeur)), 0, $max);
}

// --- Conservation des données (page Confidentialité) ---

const CONSERVATION = '-3 years';   // après le dernier contact

// Adresses sans contact (inscription, connexion, téléchargement, saisie) depuis CONSERVATION :
// toutes leurs données supprimées (adresses administrateur exceptées).
function purger_anciens(): void {
  $limite = date('Y-m-d H:i:s', strtotime(CONSERVATION));
  $st = db()->prepare("SELECT email FROM (
      SELECT lower(email) AS email, COALESCE(vu_le, cree_le) AS d FROM users
      UNION ALL SELECT lower(email), COALESCE(telecharge_le, le) FROM telechargements
      UNION ALL SELECT lower(email), cree_le FROM contacts
    ) GROUP BY email HAVING MAX(d) < ?");
  $st->execute([$limite]);
  foreach (array_diff($st->fetchAll(PDO::FETCH_COLUMN), ADMINS) as $email) {
    foreach (['users', 'telechargements', 'contacts'] as $table) {
      db()->prepare("DELETE FROM $table WHERE lower(email) = ?")->execute([$email]);
    }
  }
}

// --- Séances ---

// Jeudi qui a lieu (issue #2 des Jeudis) : séance Zoom, ou séance avec son programme et son lien de direct YouTube
const SEANCE_A_LIEU = "(diffusion = 'zoom' OR (oeuvre != '' AND youtube != ''))";

function jour_valide($jour): bool {
  if (!is_string($jour) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $jour)) return false;
  $d = DateTime::createFromFormat('!Y-m-d', $jour);
  return $d && $d->format('Y-m-d') === $jour && $d->format('N') === '4';
}

// 'avant' | 'direct' | 'apres'
function etat_seance(array $s, ?DateTime $maintenant = null): string {
  $maintenant = $maintenant ?: new DateTime();
  if ($maintenant < new DateTime($s['jour'] . ' ' . $s['debut'])) return 'avant';
  if ($maintenant < new DateTime($s['jour'] . ' ' . $s['fin'])) return 'direct';
  return 'apres';
}

function seance(string $jour): ?array {
  $st = db()->prepare('SELECT * FROM seances WHERE jour = ?');
  $st->execute([$jour]);
  return $st->fetch() ?: null;
}

function ajouter_presence(int $uid, string $jour): bool {
  $s = seance($jour);
  if (!$s || etat_seance($s) === 'apres') return false;
  db()->prepare('INSERT OR IGNORE INTO presences (user_id, jour) VALUES (?, ?)')->execute([$uid, $jour]);
  return true;
}

// --- Table d'analyse ---

const SYSTEMES = ['macOS', 'Windows', 'Linux'];

// Fichiers téléchargeables, déposés par _scripts/publier.command de
// l'application dans le dossier des données (hors du site publié) avec le
// numéro de leur version (fichier « version »)
const FICHIERS_TA = ['Table Analyse.dmg', 'Table Analyse.exe', 'Table Analyse.AppImage'];

function dossier_ta(): string {
  return dossier_donnees() . '/table-analyse';
}

function fichier_valide(string $fichier): bool {
  return in_array($fichier, FICHIERS_TA, true);
}

function fichier_disponible(string $fichier): bool {
  return fichier_valide($fichier) && is_file(dossier_ta() . '/' . $fichier);
}

// Version : celle des fichiers déposés ; ancienne demande (lien d'une
// Release GitHub) : celle de son adresse
function version_fichier(string $fichier): string {
  if (preg_match('#/download/v([\d.]+)/#', $fichier, $m)) return $m[1];
  $v = @file_get_contents(dossier_ta() . '/version');
  return $v === false ? '' : trim($v);
}

// Envoi du fichier au navigateur, sous son nom (« Table Analyse.dmg »…)
function servir_fichier_ta(string $fichier): void {
  $chemin = dossier_ta() . '/' . $fichier;
  if (!fichier_valide($fichier) || !is_file($chemin)) {
    header('Location: /table-analyse/', true, 302);
    exit;
  }
  @set_time_limit(0);
  // Envoi long : base et session libérées pendant tout l'envoi du fichier
  if (session_status() === PHP_SESSION_ACTIVE) session_write_close();
  db(true);
  while (ob_get_level()) ob_end_clean();
  header('Content-Type: application/octet-stream');
  header('Content-Disposition: attachment; filename="' . $fichier . '"; filename*=UTF-8\'\'' . rawurlencode($fichier));
  header('Content-Length: ' . filesize($chemin));
  header('Cache-Control: no-store');
  readfile($chemin);
  exit;
}

// --- Mails ---

// Texte genré : [masculin|féminin] — « inscrit[|e] » ; N (discret) → masculin
// Modèles des mails (fichiers modifiables : src/content/mails/, copiés dans api/mails/ au build).
// Fichier : lignes « // » = commentaires ; 1re ligne « Objet : … » ; puis le corps.
// {variable} remplacée ; blocs {if x} … {/if x} (gardés si x non vide), {if !x} … {/if !x} (si x vide) ;
// marques genrées [masculin|féminin]. {site} toujours disponible. Renvoie [objet, corps].
function mail_modele(string $nom, array $v = [], ?string $genre = 'N', string $ext = 'txt'): array {
  $brut = (string) file_get_contents(getenv('CAMI_MAILS')   // site local : src/content/mails/ lu directement
    ? getenv('CAMI_MAILS') . "/$nom.$ext"
    : __DIR__ . "/mails/$nom." . ($ext === 'html' ? 'html.txt' : $ext));   // .html publiés en .html.txt
  $lignes = array_values(array_filter(explode("\n", str_replace("\r", '', $brut)), function ($l) { return strpos(ltrim($l), '//') !== 0; }));
  $objet = '';
  if ($lignes && preg_match('/^Objet\s*:\s*(.*)$/u', $lignes[0], $m)) { $objet = trim($m[1]); array_shift($lignes); }
  // {iban} vide tant que le fichier de l'IBAN n'est pas sur le serveur (jamais de lien vers une page d'erreur)
  $v += ['site' => SITE, 'iban' => is_file(dossier_donnees() . '/iban.pdf') ? 'Pour procéder au paiement, télécharger l’IBAN : ' . SITE . '/api/groupes.php?iban' : ''];   // {iban} : téléchargement de l'IBAN (bouton dans la version mise en page)
  $remplir = function (string $t) use ($v, $genre): string {
    do {
      $avant = $t;
      $garder = function ($m) use ($v) {
        $plein = isset($v[$m[2]]) && $v[$m[2]] !== '' && $v[$m[2]] !== false && $v[$m[2]] !== null;
        return ($m[1] === '!' ? !$plein : $plein) ? $m[3] : '';
      };
      // Balises seules sur leur ligne : lignes retirées avec elles ; sinon, dans la ligne
      $t = preg_replace_callback('/^\{if (!?)([\w-]+)\}\n(.*?)^\{\/if \1\2\}(?:\n|$)/smu', $garder, $t);
      $t = preg_replace_callback('/\{if (!?)([\w-]+)\}(.*?)\{\/if \1\2\}/su', $garder, $t);
    } while ($t !== $avant);
    $t = preg_replace_callback('/\{([\w-]+)\}/u', function ($m) use ($v) { return array_key_exists($m[1], $v) ? (string) $v[$m[1]] : $m[0]; }, $t);
    return $genre === null ? $t : g($t, $genre);   // null : marques genrées laissées telles quelles (textes saisis)
  };
  $corps = preg_replace("/\n{3,}/", "\n\n", trim($remplir(implode("\n", $lignes)))) . "\n";
  $GLOBALS['cami_boutons'][SITE . '/api/groupes.php?iban'] = 'Télécharger l’IBAN';   // bouton {iban}
  // Textes des boutons de la version mise en page : commentaire « // Bouton {variable} : texte du bouton »
  if (preg_match_all('~^\s*//\s*Bouton\s+\{([\w-]+)\}\s*:\s*(.+?)\s*$~mu', $brut, $bs, PREG_SET_ORDER))
    foreach ($bs as $b) if (!empty($v[$b[1]])) $GLOBALS['cami_boutons'][(string) $v[$b[1]]] = $remplir($b[2]);
  return [$remplir($objet), $corps];
}

function g(string $texte, string $genre): string {
  return preg_replace_callback('/\[([^\[\]|]*)\|([^\[\]|]*)\]/u', function ($m) use ($genre) {
    return $genre === 'F' ? $m[2] : $m[1];
  }, $texte);
}

// Version mise en page (HTML) d'un mail à partir de son texte, dans le gabarit commun (src/content/mails/gabarit.html) :
// paragraphes, liens cliquables, lien seul sur sa ligne = bouton.
function mail_html(string $corps): string {
  $brut = (string) @file_get_contents(getenv('CAMI_MAILS') ? getenv('CAMI_MAILS') . '/gabarit.html' : __DIR__ . '/mails/gabarit.html.txt');
  $gabarit = implode("\n", array_filter(explode("\n", str_replace("\r", '', $brut)), function ($l) { return strpos(ltrim($l), '//') !== 0; }));
  $lien = function (string $url, string $style): string { return '<a href="' . $url . '" style="' . $style . '">' . $url . '</a>'; };
  $paragraphes = [];
  foreach (preg_split("/\n\s*\n/", trim(str_replace("\r", '', $corps))) as $p) {
    $lignes = [];
    foreach (explode("\n", htmlspecialchars($p, ENT_QUOTES, 'UTF-8')) as $l) {
      $l = rtrim($l);
      // « Texte, libellé du bouton : lien » d'un bouton connu ({iban}…) : texte, puis le bouton (libellé retiré du texte)
      if (preg_match('~^\s*(.+?) : (https?://\S+)\s*$~u', $l, $b) && isset($GLOBALS['cami_boutons'][html_entity_decode($b[2], ENT_QUOTES, 'UTF-8')])) {
        $libelle = htmlspecialchars($GLOBALS['cami_boutons'][html_entity_decode($b[2], ENT_QUOTES, 'UTF-8')], ENT_QUOTES, 'UTF-8');
        $avant = trim(preg_replace('~\s*' . preg_quote($libelle, '~') . '$~iu', '', $b[1]));
        if ($avant !== '' && $avant !== $b[1]) $lignes[] = $avant;
        $l = $b[2];
      }
      if (preg_match('~^\s*(https?://\S+)\s*$~u', $l, $m)) {   // lien seul : bouton
        if ($lignes) { $paragraphes[] = '<p style="margin:0 0 10px;font-size:16px;line-height:1.5;">' . implode('<br>', $lignes) . '</p>'; $lignes = []; }
        $texte = $GLOBALS['cami_boutons'][html_entity_decode($m[1], ENT_QUOTES, 'UTF-8')] ?? preg_replace('~^https?://(www\.)?~', '', $m[1]);
        if (!isset($GLOBALS['cami_boutons'][html_entity_decode($m[1], ENT_QUOTES, 'UTF-8')]) && (mb_strlen($texte) > 48 || strpos($texte, '?') !== false)) $texte = 'Ouvrez le lien';   // lien à jeton, trop long
        $paragraphes[] = '<p style="margin:0 0 22px;text-align:center;"><a href="' . $m[1] . '" style="display:inline-block;background:#3e4a54;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 28px;border-radius:6px;">' . $texte . '</a></p>';
        continue;
      }
      $lignes[] = preg_replace_callback('~https?://[^\s<]+~u', function ($m) use ($lien) { return $lien($m[0], 'color:#3d6a96;'); }, $l);
    }
    if ($lignes) $paragraphes[] = '<p style="margin:0 0 16px;font-size:16px;line-height:1.5;">' . implode('<br>', $lignes) . '</p>';
  }
  // Signature (dernier paragraphe) : de l'air au-dessus (issue #71)
  $n = count($paragraphes);
  if ($n > 1 && strpos($paragraphes[$n - 1], '<a href') !== 0) $paragraphes[$n - 1] = preg_replace('~^<p style="margin:0 0 \d+px;~', '<p style="margin:30px 0 0;', $paragraphes[$n - 1]);
  return str_replace(['{contenu}', '{site}'], [implode("\n", $paragraphes), SITE], $gabarit);
}

// $piece : pièce jointe facultative ['nom' => …, 'type' => …, 'contenu' => …]
// +$html+ : version HTML du message, sinon celle du gabarit commun (mail_html) ; le texte +$corps+ reste
// la version de secours des messageries sans HTML. TOUJOURS les deux versions.
function envoyer_mail(string $a, string $sujet, string $corps, ?array $piece = null, string $repondre_a = '', ?string $html = null): bool {
  $entetes = [
    'From: ' . mb_encode_mimeheader('CAMI — Classe d’Analyse Musicale', 'UTF-8') . ' <' . EXPEDITEUR . '>',
    'MIME-Version: 1.0',
  ];
  if ($repondre_a !== '') $entetes[] = 'Reply-To: ' . $repondre_a;
  if ($html === null) $html = mail_html($corps);
  $alt = 'cami-' . bin2hex(random_bytes(12));
  $versions = "--$alt\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n$corps\r\n"
    . "--$alt\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
    . chunk_split(base64_encode($html)) . "--$alt--\r\n";
  if ($piece === null) {
    $entetes[] = 'Content-Type: multipart/alternative; boundary="' . $alt . '"';
    $corps = $versions;
  } else {
    $frontiere = 'cami-' . bin2hex(random_bytes(12));
    $nom = str_replace(['"', "\r", "\n"], '', $piece['nom']);
    $entetes[] = 'Content-Type: multipart/mixed; boundary="' . $frontiere . '"';
    $corps = "--$frontiere\r\nContent-Type: multipart/alternative; boundary=\"$alt\"\r\n\r\n$versions\r\n"
      . "--$frontiere\r\nContent-Type: {$piece['type']}; name=\"" . mb_encode_mimeheader($nom, 'UTF-8') . "\"\r\n"
      . "Content-Transfer-Encoding: base64\r\n"
      . "Content-Disposition: attachment; filename*=UTF-8''" . rawurlencode($nom) . "\r\n\r\n"
      . chunk_split(base64_encode($piece['contenu'])) . "--$frontiere--\r\n";
  }
  $ok = mail($a, mb_encode_mimeheader($sujet, 'UTF-8'), $corps, implode("\r\n", $entetes));
  if ($ok) {   // destinataire aux alertes par SMS : SMS d'avis du mail
    require_once __DIR__ . '/_brevo.php';
    avis_sms_mail($a, $sujet);
  }
  return $ok;
}
