<?php
// Cours collectif — page /cours/groupes/ (visiteurs, users identifiés) et paiements (/cours/admin/).
// GET : cours à venir de tous les types, cours de l'user, disponibilités, créneaux occupés, catalogue des œuvres,
//       cours à payer ; administrateur : paiements en attente (avec les adresses).
// GET ?iban : IBAN de Philippe (fichier iban.pdf du dossier des données), pour tous (lien {iban} des mails).
// POST JSON {action, …} : rejoindre, creer (niveau du cours), niveau (niveau_user : niveau de l'user, aussi accepté avec rejoindre/creer), quitter, oeuvre_proposer, oeuvre_pousser (id, proposition), suite (cours annulé payé : credit | remboursement) ;
//       administrateur : paiements_valider {codes}.
require __DIR__ . '/_groupes.php';

$user = user_courant();
$admin = est_admin($user);

function erreur(string $code, int $http = 422): void { repondre(['ok' => false, 'erreur' => $code], $http); }
function entier($v): int { return is_numeric($v) ? (int) $v : 0; }

if ($_SERVER['REQUEST_METHOD'] === 'GET' && isset($_GET['iban'])) {
  $f = dossier_donnees() . '/iban.pdf';
  if (!is_file($f)) { http_response_code(404); exit; }
  header('Content-Type: application/pdf');
  header('Content-Disposition: attachment; filename="IBAN Philippe Perret.pdf"');
  header('Content-Length: ' . filesize($f));
  readfile($f);
  exit;
}

function groupe_public(array $g, ?array $user, bool $admin): array {
  $membres = membres_groupe((int) $g['id']);
  $moi = null;
  foreach ($membres as $m) if ($user && (int) $m['user_id'] === (int) $user['id']) $moi = $m;
  $statut = statut_groupe($g);
  $type = TYPES_GROUPE[$g['type']];
  $r = [
    'id' => (int) $g['id'], 'type' => $g['type'], 'niveau' => $g['niveau'], 'tarif' => $type['tarif'], 'debut' => $g['datetime'], 'duree' => (int) $g['duration'],
    'statut' => $statut, 'places' => places_libres($g, $membres),
    'reserve' => $g['status'] === 'preset',   // complet mais pas payé par tous : liste de réserve ouverte
  ];
  if ($moi || $admin) {
    $r['nom'] = $g['name'];
    $r['eleves'] = array_map(function ($m) { return $m['pseudo'] ?: 'élève'; }, reguliers($membres));
    $props = propositions_groupe((int) $g['id']);
    $r['oeuvres'] = array_map(function ($p) { return $p['texte']; }, $props);
    // Détail pour le panneau « Œuvres proposées pour ce cours » (issue #63)
    $r['propositions'] = array_map(function ($p) use ($user) {
      $uid = $user ? (int) $user['id'] : 0;
      return ['id' => $p['id'], 'texte' => $p['texte'], 'par' => $p['user_id'] === $uid ? 'Vous' : ($p['pseudo'] ?: 'élève'),
        'soutiens' => count($p['soutiens']), 'moi' => $p['user_id'] === $uid, 'pousse' => in_array($uid, $p['soutiens'], true)];
    }, $props);
    $r['raison'] = $g['raison'];
    if ($statut === 'set' || $statut === 'running') $r['visio'] = VISIO_GROUPES;
  }
  if ($moi) {
    $r['moi'] = [
      'state' => (int) $moi['state'], 'paye' => (bool) $moi['paid_at'], 'code' => $moi['code'], 'choix' => $moi['choix'],
      'oeuvres' => count(array_filter(propositions_groupe((int) $g['id']), function ($p) use ($user) { return $p['user_id'] === (int) $user['id']; })),
    ];
  }
  return $r;
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
  $depuis = date('Y-m-d H:i', maintenant_cours() - 60 * 86400);
  $st = db()->prepare('SELECT * FROM groupcursus WHERE datetime >= ? ORDER BY datetime');
  $st->execute([$depuis]);
  $groupes = [];
  $mes = [];
  if ($user) {
    $s = db()->prepare('SELECT groupcursus_id FROM user_per_groupcursus WHERE user_id = ?');
    $s->execute([$user['id']]);
    $mes = array_map('intval', $s->fetchAll(PDO::FETCH_COLUMN));
  }
  foreach ($st->fetchAll() as $g) {
    $membre = in_array((int) $g['id'], $mes, true);
    $statut = statut_groupe($g);
    // Visible : cours à venir non annulés ; cours de l'user (achevés, annulés) ; administrateur : tout
    if (!$admin && !$membre && !in_array($statut, ['opened', 'preset', 'set'], true)) continue;
    $groupes[] = groupe_public($g, $user, $admin);
  }
  // Créneaux occupés : cours solo/binôme
  $occupes = [];
  $st = db()->prepare("SELECT debut, duree FROM cours WHERE statut IN ('place', 'demande') AND debut >= ?");
  $st->execute([date('Y-m-d', maintenant_cours() - 60 * 86400)]);
  foreach ($st->fetchAll() as $c) $occupes[] = ['debut' => $c['debut'], 'duree' => (int) $c['duree']];
  // Disponibilités (mêmes données que /api/cours.php)
  $dispos = ['generales' => [], 'semaines' => []];
  $semaines = [];
  foreach (db()->query('SELECT semaine FROM semaines_reglees') as $r) $semaines[$r['semaine']] = [];
  foreach (db()->query('SELECT semaine, jour, debut, fin FROM dispos ORDER BY jour, debut') as $d) {
    $creneau = ['jour' => (int) $d['jour'], 'debut' => $d['debut'], 'fin' => $d['fin']];
    if ($d['semaine'] === '') $dispos['generales'][] = $creneau;
    elseif (isset($semaines[$d['semaine']])) $semaines[$d['semaine']][] = $creneau;
  }
  $dispos['semaines'] = (object) $semaines;
  $types = [];
  foreach (TYPES_GROUPE as $t => $v) $types[] = ['type' => $t] + $v;
  $reponse = [
    'ok' => true, 'maintenant' => date('Y-m-d H:i', maintenant_cours()), 'user' => user_public($user),
    'types' => $types, 'niveaux' => NIVEAUX_GROUPE, 'niveau' => $user ? niveau_user($user) : '', 'groupes' => $groupes, 'occupes' => $occupes, 'dispos' => $dispos, 'duree' => DUREE_GROUPE,
    'oeuvres_max' => OEUVRES_PAR_ELEVE,
  ];
  if ($user) {
    $reponse['catalogue'] = catalogue_oeuvres();
    $reponse['credit'] = solde_credit((int) $user['id']);
    $reponse['iban'] = is_file(dossier_donnees() . '/iban.pdf');
  }
  if ($admin) {
    $st = db()->prepare("SELECT m.code, m.state, u.email, u.pseudo, u.id AS user_id, g.id AS gid, g.type, g.datetime, g.duration, g.name
      FROM user_per_groupcursus m JOIN users u ON u.id = m.user_id JOIN groupcursus g ON g.id = m.groupcursus_id
      WHERE m.paid_at IS NULL AND g.status != 'cancelled' AND g.datetime > ? ORDER BY g.datetime, m.joined_at");
    $st->execute([date('Y-m-d H:i', maintenant_cours())]);
    // Codes groupés (un virement pour plusieurs cours) : ceux qui contiennent le code de chaque inscription
    $lots = db()->query('SELECT code, codes FROM lots_paiement ORDER BY cree_le')->fetchAll();
    $reponse['paiements'] = array_map(function ($p) use ($lots) {
      return ['code' => $p['code'], 'reserviste' => (int) $p['state'] === 2, 'email' => $p['email'], 'pseudo' => (string) $p['pseudo'],
        'debut' => $p['datetime'], 'duree' => (int) $p['duration'], 'groupe' => $p['name'], 'tarif' => TYPES_GROUPE[$p['type']]['tarif'],
        'credit' => solde_credit((int) $p['user_id']),
        'lots' => array_values(array_map(function ($l) { return $l['code']; }, array_filter($lots, function ($l) use ($p) { return in_array($p['code'], explode(' ', $l['codes']), true); })))];
    }, $st->fetchAll());
  }
  repondre($reponse);
}

// --- POST ---

$e = entree_post();
$action = $e['action'] ?? '';
if (!$user) erreur('connexion', 403);

$resultat = function ($r) { if (is_string($r)) erreur($r); repondre(['ok' => true] + $r); };

// Rejoindre ou créer : niveau de l'user obligatoire (donné avec la demande s'il n'est pas encore connu)
if (in_array($action, ['rejoindre', 'creer', 'niveau'], true) && isset($e['niveau_user']) && !fixer_niveau($user, (string) $e['niveau_user'])) erreur('niveau_user');
if ($action === 'niveau') repondre(['ok' => true, 'niveau' => niveau_user($user)]);
// Niveau de l'user demandé pour créer un cours seulement, jamais pour en rejoindre un (issue #68)
if ($action === 'creer' && niveau_user($user) === '') erreur('niveau_user');
if ($action === 'rejoindre') $resultat(rejoindre_groupe($user, entier($e['id'] ?? 0)));
if ($action === 'creer') $resultat(creer_groupe($user, (string) ($e['type'] ?? ''), $e['debut'] ?? null, (string) ($e['niveau'] ?? 'debutant')));
if ($action === 'quitter') $resultat(quitter_groupe($user, entier($e['id'] ?? 0), (string) ($e['choix'] ?? '')));
if ($action === 'oeuvre_proposer') $resultat(proposer_oeuvre($user, entier($e['id'] ?? 0), $e));
if ($action === 'oeuvre_pousser') $resultat(pousser_oeuvre($user, entier($e['id'] ?? 0), entier($e['proposition'] ?? 0)));
// Inviter : invitation aux cours collectifs (depuis ce cours) envoyée à des adresses jamais mémorisées
if ($action === 'inviter') {
  $g = groupcursus(entier($e['id'] ?? 0));
  if (!$g) erreur('cours');
  // Seulement un participant d'un cours à venir (créé ou rejoint) ; au plus INVITATIONS_JOUR personnes par jour
  $st = db()->prepare('SELECT 1 FROM user_per_groupcursus WHERE groupcursus_id = ? AND user_id = ?');
  $st->execute([$g['id'], $user['id']]);
  if (!$st->fetchColumn() || !in_array($g['status'], ['opened', 'preset', 'set'], true) || strtotime($g['datetime']) <= maintenant_cours()) erreur('membre', 403);
  $adresses = array_values(array_unique(array_filter(array_map(function ($a) { return strtolower(trim((string) $a)); }, (array) ($e['adresses'] ?? [])), 'strlen')));
  if (!$adresses) erreur('adresses');
  if (count($adresses) > INVITATIONS_JOUR) erreur('trop');
  $deja = invitations_du_jour((int) $user['id']);
  if ($deja + count($adresses) > INVITATIONS_JOUR) repondre(['ok' => false, 'erreur' => 'quota', 'restant' => max(0, INVITATIONS_JOUR - $deja)], 429);
  foreach ($adresses as $a) if (!filter_var($a, FILTER_VALIDATE_EMAIL)) repondre(['ok' => false, 'erreur' => 'adresse', 'adresse' => $a], 422);
  [$objet, $corps] = mail_modele('cours/groupes/invitation', [
    'invitant' => (string) $user['pseudo'], 'quand' => quand_groupe($g), 'niveau' => mb_strtolower(NIVEAUX_GROUPE[$g['niveau']] ?? $g['niveau']),
    'lien' => SITE . '/cours/groupes/?cours=' . $g['id'], 'lien-groupes' => SITE . '/cours/groupes/',
  ], 'N');
  compter_invitations((int) $user['id'], count($adresses));
  foreach ($adresses as $a) envoyer_mail($a, $objet, $corps, null, (string) $user['email']);
  repondre(['ok' => true, 'envoyees' => count($adresses)]);
}
if ($action === 'lot') $resultat(lot_paiement($user, (array) ($e['codes'] ?? [])));
if ($action === 'suite') $resultat(choisir_suite($user, entier($e['id'] ?? 0), (string) ($e['choix'] ?? '')));

if ($action === 'paiements_valider') {
  if (!$admin) erreur('acces', 403);
  $codes = array_values(array_filter(array_map(function ($c) { return strtoupper(trim((string) $c)); }, (array) ($e['codes'] ?? [])),
    function ($c) { return preg_match('/^[A-Z]{2}\d{2}$/', $c); }));
  repondre(['ok' => true, 'valides' => valider_paiements($codes)]);
}

erreur('action', 400);
