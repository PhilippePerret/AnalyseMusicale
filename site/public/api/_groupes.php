<?php
// Cours collectif (Manuel/adocs/cours.adoc, page /cours/groupes/).
// Un groupe (table groupcursus) = un cours d'une heure, d'un type A à D (tarif, nombre d'élèves).
// Inscriptions : user_per_groupcursus (régulier / réserviste, paiement, code du virement).
// Échéances (tâche périodique) : J-5 avis de paiement, J-3 groupe incomplet annulé, J-2 cours non payé par tous annulé.
require_once __DIR__ . '/_cours.php';

// min : nombre d'élèves pour que le groupe soit formé ; max : places
const TYPES_GROUPE = [
  'A' => ['tarif' => 18, 'min' => 3, 'max' => 3],
  'B' => ['tarif' => 15, 'min' => 4, 'max' => 4],
  'C' => ['tarif' => 10, 'min' => 5, 'max' => 5],
  'D' => ['tarif' => 8, 'min' => 6, 'max' => 10],
];
const NOMS_GROUPES = ['Anacrouse', 'Après-midi', 'Bach', 'Batave', 'Beethoven', 'Broderie', 'Cadence', 'Chiffrage', 'Clair de Lune', 'Debussy',
  'Désinence', 'Dominante', 'Fauré', 'Faune', 'Harmonie', 'Italienne', 'Médiante', 'Mendelssohn', 'Modulation', 'Octave', 'Ravel', 'Scarlatti',
  'Schubert', 'Schumann', 'Sixte', 'Solfège', 'Sous-dominante', 'Stravinski', 'Syncope', 'Tacet', 'Tonique', 'Traviata', 'Verdi', 'Vivaldi'];
const NIVEAUX_GROUPE = ['debutant' => 'Débutant', 'intermediaire' => 'Intermédiaire', 'avance' => 'Avancé'];
const INVITATIONS_JOUR = 10;      // personnes invitées par un même user, par jour
const INVITATIONS_ABUS = 5;       // au-delà, chaque jour pendant ABUS_JOURS jours : abus signalé à Philippe
const ABUS_JOURS = 3;
const CREATIONS_MAX = 4;          // cours à venir créés par un même user, à la fois (issue : relecture du code)
const DELAI_CREATION_JOURS = 5;   // un cours se crée au moins 5 jours à l'avance
const HORIZON_CREATION_MOIS = 3;   // … et au plus 3 mois à l'avance
const DUREE_GROUPE = 60;
const OEUVRES_PAR_ELEVE = 3;   // issue #69 (3 au lieu de 2)
const LIMITE_ANNULATIONS = 3;         // annulations de cours payés, par élève
const VISIO_GROUPES = ZOOM_LIEN;      // lien unique et fixe des cours collectifs
const RAPPELS_GROUPES = [1440, 60];   // minutes avant le cours

function tarif_fr($t): string { return rtrim(rtrim(number_format((float) $t, 2, ',', ''), '0'), ',') . ' €'; }

// « lundi 11 janvier 2027, de 10:30 à 11:30 »
function quand_groupe(array $g): string {
  $fin = fin_cours($g['datetime'], (int) $g['duration']);
  $h = function ($hhmm) { return ltrim(substr($hhmm, 0, 1), '0') . substr($hhmm, 1); };
  return date_fr(substr($g['datetime'], 0, 10)) . ', de ' . $h(substr($g['datetime'], 11)) . ' à ' . $h(substr($fin, 11));
}

function groupcursus(int $id): ?array {
  $st = db()->prepare('SELECT * FROM groupcursus WHERE id = ?');
  $st->execute([$id]);
  return $st->fetch() ?: null;
}

// Statut effectif : running et complete déduits de l'heure
function statut_groupe(array $g): string {
  if ($g['status'] === 'cancelled') return 'cancelled';
  $t = strtotime($g['datetime']);
  $m = maintenant_cours();
  if ($m >= $t + (int) $g['duration'] * 60) return 'complete';
  if ($m >= $t) return 'running';
  return $g['status'];
}

// Inscrits : [{user_id, email, pseudo, genre, state, paid_at, code, choix, joined_at}]
function membres_groupe(int $gid): array {
  $st = db()->prepare('SELECT m.*, u.email, u.pseudo, u.genre FROM user_per_groupcursus m JOIN users u ON u.id = m.user_id
    WHERE m.groupcursus_id = ? ORDER BY m.joined_at, m.user_id');
  $st->execute([$gid]);
  return $st->fetchAll();
}

function reguliers(array $membres): array { return array_values(array_filter($membres, function ($m) { return (int) $m['state'] === 1; })); }
function reservistes(array $membres): array { return array_values(array_filter($membres, function ($m) { return (int) $m['state'] === 2; })); }

function places_libres(array $g, ?array $membres = null): int {
  $membres = $membres ?? membres_groupe((int) $g['id']);
  return max(0, TYPES_GROUPE[$g['type']]['max'] - count(reguliers($membres)));
}

// Code du virement : 2 lettres + 2 chiffres (sans I ni O), unique
function code_paiement(): string {
  $lettres = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  do {
    $code = $lettres[random_int(0, 23)] . $lettres[random_int(0, 23)] . sprintf('%02d', random_int(0, 99));
    $st = db()->prepare('SELECT 1 FROM user_per_groupcursus WHERE code = ? UNION SELECT 1 FROM lots_paiement WHERE code = ?');
    $st->execute([$code, $code]);
  } while ($st->fetchColumn());
  return $code;
}

// Nom tiré au hasard parmi ceux des groupes ni achevés ni annulés
function nom_libre(): string {
  $st = db()->prepare("SELECT name FROM groupcursus WHERE status != 'cancelled' AND datetime > ?");
  $st->execute([date('Y-m-d H:i', maintenant_cours() - 2 * 3600)]);
  $libres = array_values(array_diff(NOMS_GROUPES, $st->fetchAll(PDO::FETCH_COLUMN)));
  return $libres ? $libres[random_int(0, count($libres) - 1)] : 'Groupe ' . random_int(100, 999);
}

// Aucun cours collectif (non annulé) ne chevauche ce créneau, ni n'en est à moins de INTERVALLE_COURS
function creneau_libre_groupes(string $debut, int $duree, int $sauf = 0): bool {
  $s = strtotime($debut);
  $e = $s + $duree * 60;
  $st = db()->prepare("SELECT datetime, duration FROM groupcursus WHERE status != 'cancelled' AND id != ? AND datetime >= ? AND datetime < ?");
  $st->execute([$sauf, date('Y-m-d', $s - 86400), date('Y-m-d', $e + 86400)]);
  foreach ($st->fetchAll() as $g) {
    $gs = strtotime($g['datetime']);
    if ($gs - INTERVALLE_COURS * 60 < $e && $s < $gs + ((int) $g['duration'] + INTERVALLE_COURS) * 60) return false;
  }
  return true;
}

function solde_credit(int $uid): float {
  $st = db()->prepare('SELECT COALESCE(SUM(montant), 0) FROM credits WHERE user_id = ?');
  $st->execute([$uid]);
  return (float) $st->fetchColumn();
}

function vars_mail_membre(array $g, array $m): array {
  return ['pseudo' => (string) $m['pseudo'], 'quand' => quand_groupe($g), 'tarif' => tarif_fr(TYPES_GROUPE[$g['type']]['tarif']),
    'code' => $m['code'], 'nom' => $g['name'], 'visio' => VISIO_GROUPES];
}

function mail_membre(array $g, array $m, string $modele, array $plus = []): void {
  [$sujet, $corps] = mail_modele($modele, $plus + vars_mail_membre($g, $m), $m['genre']);
  brevo_mail($m['email'], $sujet, $corps, NOTIFICATIONS);
}

// Statut recalculé d'après les inscrits ; mails des passages (formé → à payer ; tous payé → programmé)
function recalculer_groupe(int $gid): void {
  $g = groupcursus($gid);
  if (!$g || $g['status'] === 'cancelled') return;
  $membres = membres_groupe($gid);
  $reg = reguliers($membres);
  $type = TYPES_GROUPE[$g['type']];
  $payes = array_filter($reg, function ($m) { return $m['paid_at']; });
  // Le cours a lieu (programmé) dès que l'effectif minimum a payé ; l'effectif atteint sans ce paiement : préprogrammé
  if (count($payes) >= $type['min']) $nouveau = 'set';
  elseif (count($reg) < $type['min']) $nouveau = 'opened';
  else $nouveau = 'preset';
  if ($nouveau === $g['status']) return;
  db()->prepare('UPDATE groupcursus SET status = ? WHERE id = ?')->execute([$nouveau, $gid]);
  if ($g['status'] === 'opened' && $nouveau === 'preset') {
    foreach ($reg as $m) if (!$m['paid_at']) mail_membre($g, $m, 'cours/groupes/a-payer');
  }
  if ($nouveau === 'set') {
    foreach ($reg as $m) mail_membre($g, $m, 'cours/groupes/programme');
  }
}

// Base verrouillée en écriture le temps de $f (lecture des places, du crédit puis écriture) : deux demandes ne se
// chevauchent jamais (dernière place, même crédit). Jamais de mail dans $f (verrou court).
function verrouille(callable $f) {
  db()->exec('BEGIN IMMEDIATE');
  try { $r = $f(); db()->exec('COMMIT'); return $r; }
  catch (Throwable $t) { db()->exec('ROLLBACK'); throw $t; }
}

// Inscription d'un user à un cours : régulier s'il reste une place, réserviste si le groupe est formé mais pas payé par tous
// Renvoie l'inscription, ou le code d'erreur
function rejoindre_groupe(array $user, int $gid) {
  $g = groupcursus($gid);
  if (!$g) return 'cours';
  if (statut_groupe($g) === 'cancelled' || strtotime($g['datetime']) <= maintenant_cours()) return 'statut';
  $r = verrouille(function () use ($gid, $user) {
    $g = groupcursus($gid);
    $membres = membres_groupe($gid);
    foreach ($membres as $m) if ((int) $m['user_id'] === (int) $user['id']) return 'deja';
    if (places_libres($g, $membres) > 0) $state = 1;
    elseif ($g['status'] === 'preset') $state = 2;
    else return 'complet';
    $code = code_paiement();
    $paye = null;
    $tarif = TYPES_GROUPE[$g['type']]['tarif'];
    // Crédit suffisant : cours payé d'office (régulier seulement)
    if ($state === 1 && solde_credit((int) $user['id']) >= $tarif) {
      $paye = date('Y-m-d H:i:s');
      db()->prepare('INSERT INTO credits (user_id, montant, libelle, le) VALUES (?, ?, ?, ?)')
        ->execute([$user['id'], -$tarif, 'Cours collectif du ' . quand_groupe($g), $paye]);
    }
    db()->prepare('INSERT INTO user_per_groupcursus (groupcursus_id, user_id, state, paid_at, code, joined_at) VALUES (?, ?, ?, ?, ?, ?)')
      ->execute([$gid, $user['id'], $state, $paye, $code, date('Y-m-d H:i:s')]);
    return [$state, $code, $paye, $g['status']];
  });
  if (is_string($r)) return $r;
  [$state, $code, $paye, $avant] = $r;
  recalculer_groupe($gid);
  // Groupe déjà formé : invitation à payer (le passage à « formé » prévient lui-même les réguliers)
  if ($state === 1 && !$paye && $avant === 'preset') {
    $m = ['pseudo' => $user['pseudo'], 'email' => $user['email'], 'genre' => $user['genre'], 'code' => $code];
    mail_membre($g, $m, 'cours/groupes/a-payer');
  }
  return ['state' => $state, 'code' => $code, 'paid' => (bool) $paye];
}

// Niveau de l'user (cours collectif) : indiqué par lui, obligatoire pour rejoindre ou créer un cours
function niveau_user(array $user): string { return (string) ($user['niveau'] ?? ''); }
function fixer_niveau(array &$user, string $niveau): bool {
  if (!isset(NIVEAUX_GROUPE[$niveau])) return false;
  db()->prepare('UPDATE users SET niveau = ? WHERE id = ?')->execute([$niveau, $user['id']]);
  $user['niveau'] = $niveau;
  return true;
}

// Invitations (bouton « Inviter… ») : nombre de personnes invitées par user et par jour
function invitations_du_jour(int $uid): int {
  $st = db()->prepare('SELECT nombre FROM invitations_envois WHERE user_id = ? AND jour = ?');
  $st->execute([$uid, date('Y-m-d', maintenant_cours())]);
  return (int) $st->fetchColumn();
}
function compter_invitations(int $uid, int $n): void {
  $jour = date('Y-m-d', maintenant_cours());
  db()->prepare('INSERT OR IGNORE INTO invitations_envois (user_id, jour, nombre) VALUES (?, ?, 0)')->execute([$uid, $jour]);
  db()->prepare('UPDATE invitations_envois SET nombre = nombre + ? WHERE user_id = ? AND jour = ?')->execute([$n, $uid, $jour]);
  signaler_abus_invitations($uid);
}
// Abus : plus de INVITATIONS_ABUS personnes invitées par jour, ABUS_JOURS jours de suite (aujourd'hui compris) → Philippe prévenu une fois
function signaler_abus_invitations(int $uid): void {
  $jours = [];
  for ($k = ABUS_JOURS - 1; $k >= 0; $k--) $jours[] = date('Y-m-d', strtotime("-$k day", maintenant_cours()));
  $st = db()->prepare('SELECT jour, nombre, signale FROM invitations_envois WHERE user_id = ? AND jour >= ? ORDER BY jour');
  $st->execute([$uid, $jours[0]]);
  $lignes = array_column($st->fetchAll(), null, 'jour');
  foreach ($jours as $j) if ((int) ($lignes[$j]['nombre'] ?? 0) <= INVITATIONS_ABUS) return;
  foreach ($jours as $j) if ((int) $lignes[$j]['signale']) return;   // série déjà signalée
  db()->prepare('UPDATE invitations_envois SET signale = 1 WHERE user_id = ? AND jour = ?')->execute([$uid, end($jours)]);
  $u = db()->prepare('SELECT pseudo, email FROM users WHERE id = ?');
  $u->execute([$uid]);
  $u = $u->fetch();
  $mois = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];
  $detail = implode(', ', array_map(function ($j) use ($lignes, $mois) {
    return (int) substr($j, 8, 2) . ' ' . $mois[(int) substr($j, 5, 2) - 1] . ' : ' . (int) $lignes[$j]['nombre'];
  }, $jours));
  mail_prof('prof/invitations-abus', ['nom' => $u['pseudo'] ?: $u['email'], 'email' => $u['email'], 'jours' => $detail], $u['email']);
}

// Cours créés par l'user encore à venir et non annulés (au plus CREATIONS_MAX à la fois)
function nb_cours_crees_ouverts(int $uid): int {
  $st = db()->prepare("SELECT COUNT(*) FROM groupcursus WHERE created_by = ? AND status != 'cancelled' AND datetime > ?");
  $st->execute([$uid, date('Y-m-d H:i', maintenant_cours())]);
  return (int) $st->fetchColumn();
}

// Création d'un cours par un user : créneau dans les disponibilités, hors cours solo/binôme et autres groupes
function creer_groupe(array $user, string $type, $debut, string $niveau = 'debutant') {
  if (!isset(TYPES_GROUPE[$type])) return 'type';
  if (!isset(NIVEAUX_GROUPE[$niveau])) return 'niveau';
  if (!debut_valide($debut)) return 'debut';
  if (strtotime($debut) <= maintenant_cours()) return 'passe';
  if (strtotime($debut) < maintenant_cours() + DELAI_CREATION_JOURS * 86400) return 'delai';
  if (strtotime($debut) > strtotime('+' . HORIZON_CREATION_MOIS . ' months', maintenant_cours())) return 'trop_loin';
  if (!dans_dispos($debut, DUREE_GROUPE)) return 'indisponible';
  $gid = verrouille(function () use ($type, $niveau, $debut, $user) {
    if (!creneau_libre($debut, DUREE_GROUPE) || !creneau_libre_groupes($debut, DUREE_GROUPE)) return 'occupe';
    if (nb_cours_crees_ouverts((int) $user['id']) >= CREATIONS_MAX) return 'creations';
    db()->prepare('INSERT INTO groupcursus (type, niveau, name, status, duration, datetime, created_by, created_at) VALUES (?, ?, ?, \'opened\', ?, ?, ?, ?)')
      ->execute([$type, $niveau, nom_libre(), DUREE_GROUPE, $debut, $user['id'], date('Y-m-d H:i:s')]);
    return (int) db()->lastInsertId();
  });
  if (is_string($gid)) return $gid;
  $nom = groupcursus($gid)['name'];
  $r = rejoindre_groupe($user, $gid);
  $g = groupcursus($gid);
  mail_prof('prof/groupe-cree', ['nom' => $user['pseudo'] ?: $user['email'], 'quand' => quand_groupe($g),
    'type' => $type . ' — ' . tarif_fr(TYPES_GROUPE[$type]['tarif']), 'groupe' => $nom], $user['email']);
  return ['id' => $gid] + (is_array($r) ? $r : []);
}

// Place libérée : le premier réserviste devient régulier
function promouvoir_reserviste(array $g): void {
  if (places_libres($g) <= 0) return;
  $res = reservistes(membres_groupe((int) $g['id']));
  if (!$res) return;
  $m = $res[0];
  db()->prepare('UPDATE user_per_groupcursus SET state = 1 WHERE groupcursus_id = ? AND user_id = ?')->execute([$g['id'], $m['user_id']]);
  mail_membre($g, $m, 'cours/groupes/place-liberee', ['payer' => $g['status'] !== 'opened' && !$m['paid_at'] ? '1' : '']);
}

// Annulation de sa participation par l'élève ; $choix (cours payé) : credit | remboursement
function quitter_groupe(array $user, int $gid, string $choix) {
  $g = groupcursus($gid);
  if (!$g) return 'cours';
  if (!in_array(statut_groupe($g), ['opened', 'preset', 'set'], true)) return 'statut';
  $st = db()->prepare('SELECT * FROM user_per_groupcursus WHERE groupcursus_id = ? AND user_id = ?');
  $st->execute([$gid, $user['id']]);
  $m = $st->fetch();
  if (!$m) return 'cours';
  $paye = (bool) $m['paid_at'];
  if ($paye) {
    if (!in_array($choix, ['credit', 'remboursement'], true)) return 'choix';
    $st = db()->prepare('SELECT COUNT(*) FROM groupes_annulations WHERE user_id = ? AND paye = 1');
    $st->execute([$user['id']]);
    if ((int) $st->fetchColumn() >= LIMITE_ANNULATIONS) return 'limite';
  }
  db()->prepare('DELETE FROM user_per_groupcursus WHERE groupcursus_id = ? AND user_id = ?')->execute([$gid, $user['id']]);
  db()->prepare('DELETE FROM propositions WHERE groupcursus_id = ? AND user_id = ?')->execute([$gid, $user['id']]);
  db()->prepare('INSERT INTO groupes_annulations (user_id, groupcursus_id, paye, choix, le) VALUES (?, ?, ?, ?, ?)')
    ->execute([$user['id'], $gid, $paye ? 1 : 0, $paye ? $choix : '', date('Y-m-d H:i:s')]);
  $tarif = TYPES_GROUPE[$g['type']]['tarif'];
  $suite = '';
  if ($paye) $suite = rembourser_ou_crediter($user, $g, $choix);
  if ((int) $m['state'] === 1) promouvoir_reserviste($g);
  recalculer_groupe($gid);
  mail_prof('prof/groupe-desistement', ['nom' => $user['pseudo'] ?: $user['email'], 'quand' => quand_groupe($g), 'groupe' => $g['name'], 'suite' => $suite], $user['email']);
  return ['ok' => true];
}

// Cours payé puis annulé : crédit (en euros) ou demande de remboursement à Philippe
function rembourser_ou_crediter(array $user, array $g, string $choix): string {
  $tarif = TYPES_GROUPE[$g['type']]['tarif'];
  if ($choix === 'credit') {
    db()->prepare('INSERT INTO credits (user_id, montant, libelle, le) VALUES (?, ?, ?, ?)')
      ->execute([$user['id'], $tarif, 'Cours collectif annulé du ' . quand_groupe($g), date('Y-m-d H:i:s')]);
    return 'crédit de ' . tarif_fr($tarif);
  }
  mail_prof('prof/groupe-remboursement', ['nom' => $user['pseudo'] ?: $user['email'], 'email' => $user['email'], 'quand' => quand_groupe($g), 'tarif' => tarif_fr($tarif)], $user['email']);
  return 'remboursement demandé (' . tarif_fr($tarif) . ')';
}

// Cours annulé (échéances) : élèves et Philippe prévenus
function annuler_groupe(array $g, string $raison): void {
  db()->prepare("UPDATE groupcursus SET status = 'cancelled', raison = ? WHERE id = ?")->execute([$raison, $g['id']]);
  $payes = [];
  foreach (membres_groupe((int) $g['id']) as $m) {
    if ($m['paid_at']) $payes[] = '- ' . ($m['pseudo'] ?: $m['email']) . ' (' . $m['email'] . ')';
    mail_membre($g, $m, 'cours/groupes/annule', ['raison' => $raison, 'paye' => $m['paid_at'] ? '1' : '']);
  }
  mail_prof('prof/groupe-annule', ['quand' => quand_groupe($g), 'groupe' => $g['name'], 'raison' => $raison, 'payes' => implode("\n", $payes)]);
}

// Paiements validés par Philippe (codes des virements). Réserviste qui paie : prend la place d'un régulier qui n'a pas payé ;
// ce régulier passe sur la liste de réserve : places encore à payer → il peut en prendre une en payant (place-reprise) ;
// plus aucune → lui et les autres réguliers déplacés qui n'ont pas payé perdent leur place (place-perdue)
function valider_paiements(array $codes): int {
  $n = 0;
  // Code d'un lot (un virement pour plusieurs cours) : codes des inscriptions du lot
  $tous = [];
  foreach ($codes as $c) {
    $st = db()->prepare('SELECT codes FROM lots_paiement WHERE code = ?');
    $st->execute([$c]);
    $lot = $st->fetchColumn();
    $tous = array_merge($tous, $lot ? explode(' ', $lot) : [$c]);
  }
  $codes = $tous;
  foreach (array_unique($codes) as $code) {
    $st = db()->prepare('SELECT * FROM user_per_groupcursus WHERE code = ? AND paid_at IS NULL');
    $st->execute([$code]);
    $m = $st->fetch();
    if (!$m) continue;
    $gid = (int) $m['groupcursus_id'];
    db()->prepare('UPDATE user_per_groupcursus SET paid_at = ? WHERE code = ?')->execute([date('Y-m-d H:i:s'), $code]);
    $n++;
    $g = groupcursus($gid);
    if ((int) $m['state'] === 2 && $g && $g['status'] !== 'cancelled') {
      $sans = array_values(array_filter(reguliers(membres_groupe($gid)), function ($x) { return !$x['paid_at']; }));
      if ($sans) {
        $perdant = end($sans);   // le dernier inscrit des réguliers qui n'ont pas payé
        db()->prepare('UPDATE user_per_groupcursus SET state = 2, deplace_le = ? WHERE groupcursus_id = ? AND user_id = ?')->execute([date('Y-m-d H:i:s'), $gid, $perdant['user_id']]);
        db()->prepare('UPDATE user_per_groupcursus SET state = 1 WHERE code = ?')->execute([$code]);
        $restantes = count($sans) - 1;   // places de réguliers encore à payer
        if ($restantes > 0) mail_membre($g, $perdant, 'cours/groupes/place-reprise', ['restantes' => (string) $restantes]);
        else foreach (membres_groupe($gid) as $x)
          if ((int) $x['state'] === 2 && !$x['paid_at'] && $x['deplace_le']) mail_membre($g, $x, 'cours/groupes/place-perdue');
      } else {
        // Toutes les places déjà payées : somme mise en crédit, l'élève reste sur la liste de réserve (non payé)
        $tarif = TYPES_GROUPE[$g['type']]['tarif'];
        db()->prepare('UPDATE user_per_groupcursus SET paid_at = NULL WHERE code = ?')->execute([$code]);
        db()->prepare('INSERT INTO credits (user_id, montant, libelle, le) VALUES (?, ?, ?, ?)')
          ->execute([$m['user_id'], $tarif, 'Paiement du cours collectif du ' . quand_groupe($g) . ' (places déjà payées)', date('Y-m-d H:i:s')]);
        foreach (membres_groupe($gid) as $x) if ((int) $x['user_id'] === (int) $m['user_id']) mail_membre($g, $x, 'cours/groupes/reserve-credit');
      }
    }
    recalculer_groupe($gid);
  }
  return $n;
}

// Lot : un code pour payer d'un seul virement plusieurs cours de l'user (codes de ses inscriptions non payées) ;
// même ensemble de cours : même code
function lot_paiement(array $user, array $codes) {
  $codes = array_values(array_unique(array_map('strval', $codes)));
  sort($codes);
  if (count($codes) < 2) return 'lot';
  foreach ($codes as $c) {
    $st = db()->prepare('SELECT 1 FROM user_per_groupcursus WHERE code = ? AND user_id = ? AND paid_at IS NULL');
    $st->execute([$c, $user['id']]);
    if (!$st->fetchColumn()) return 'lot';
  }
  $liste = implode(' ', $codes);
  $st = db()->prepare('SELECT code FROM lots_paiement WHERE user_id = ? AND codes = ?');
  $st->execute([$user['id'], $liste]);
  $code = $st->fetchColumn();
  if (!$code) {
    $code = code_paiement();
    db()->prepare('INSERT INTO lots_paiement (code, user_id, codes, cree_le) VALUES (?, ?, ?, ?)')->execute([$code, $user['id'], $liste, date('Y-m-d H:i:s')]);
  }
  return ['code' => $code];
}

// Choix de l'élève pour un cours annulé qu'il avait payé
function choisir_suite(array $user, int $gid, string $choix) {
  if (!in_array($choix, ['credit', 'remboursement'], true)) return 'choix';
  $g = groupcursus($gid);
  if (!$g || $g['status'] !== 'cancelled') return 'statut';
  $st = db()->prepare("SELECT * FROM user_per_groupcursus WHERE groupcursus_id = ? AND user_id = ? AND paid_at IS NOT NULL AND choix = ''");
  $st->execute([$gid, $user['id']]);
  if (!$st->fetch()) return 'statut';
  db()->prepare('UPDATE user_per_groupcursus SET choix = ? WHERE groupcursus_id = ? AND user_id = ?')->execute([$choix, $gid, $user['id']]);
  rembourser_ou_crediter($user, $g, $choix);
  return ['ok' => true];
}

// --- Œuvres ---

function id_compositeur(string $nom): int {
  db()->prepare('INSERT OR IGNORE INTO compositeurs (nom) VALUES (?)')->execute([$nom]);
  $st = db()->prepare('SELECT id FROM compositeurs WHERE nom = ?');   // COLLATE NOCASE : « schubert » = « Schubert »
  $st->execute([$nom]);
  return (int) $st->fetchColumn();
}

function id_oeuvre(int $cid, string $titre): int {
  db()->prepare('INSERT OR IGNORE INTO oeuvres (compositeur_id, titre) VALUES (?, ?)')->execute([$cid, $titre]);
  $st = db()->prepare('SELECT id FROM oeuvres WHERE compositeur_id = ? AND titre = ?');
  $st->execute([$cid, $titre]);
  return (int) $st->fetchColumn();
}

// Catalogue : compositeurs et œuvres déjà proposés, plus ceux des Jeudis de l'analyse ;
// mouvements déjà proposés par œuvre. [{nom, oeuvres: [{titre, mouvements: [], reference}]}]
function catalogue_oeuvres(): array {
  $cat = [];
  $ajouter = function (string $c, string $o = '', string $mvt = '', string $ref = '') use (&$cat) {
    $c = trim($c); $o = trim($o);
    if ($c === '') return;
    $k = mb_strtolower($c);
    if (!isset($cat[$k])) $cat[$k] = ['nom' => $c, 'oeuvres' => []];
    if ($o === '') return;
    $ko = mb_strtolower($o);
    if (!isset($cat[$k]['oeuvres'][$ko])) $cat[$k]['oeuvres'][$ko] = ['titre' => $o, 'mouvements' => [], 'reference' => ''];
    if ($mvt !== '' && !in_array(mb_strtolower($mvt), array_map('mb_strtolower', $cat[$k]['oeuvres'][$ko]['mouvements']), true)) $cat[$k]['oeuvres'][$ko]['mouvements'][] = $mvt;
    if ($ref !== '' && $cat[$k]['oeuvres'][$ko]['reference'] === '') $cat[$k]['oeuvres'][$ko]['reference'] = $ref;
  };
  foreach (db()->query('SELECT c.nom, o.titre FROM compositeurs c LEFT JOIN oeuvres o ON o.compositeur_id = c.id') as $r) $ajouter($r['nom'], (string) $r['titre']);
  foreach (db()->query('SELECT c.nom, o.titre, p.mouvement, p.reference FROM propositions p JOIN oeuvres o ON o.id = p.oeuvre_id JOIN compositeurs c ON c.id = o.compositeur_id') as $r)
    $ajouter($r['nom'], $r['titre'], $r['mouvement'], $r['reference']);
  foreach (db()->query("SELECT compositeur, oeuvre FROM seances WHERE compositeur != ''") as $r) $ajouter($r['compositeur'], $r['oeuvre']);
  $out = array_values(array_map(function ($c) {
    $o = array_values($c['oeuvres']);
    usort($o, function ($a, $b) { return strcasecmp($a['titre'], $b['titre']); });
    return ['nom' => $c['nom'], 'oeuvres' => $o];
  }, $cat));
  usort($out, function ($a, $b) { return strcasecmp($a['nom'], $b['nom']); });
  return $out;
}

function proposer_oeuvre(array $user, int $gid, array $e) {
  $st = db()->prepare('SELECT 1 FROM user_per_groupcursus WHERE groupcursus_id = ? AND user_id = ?');
  $st->execute([$gid, $user['id']]);
  if (!$st->fetchColumn()) return 'cours';
  $compositeur = texte($e['compositeur'] ?? '', 80);
  $titre = texte($e['oeuvre'] ?? '', 160);
  if ($compositeur === '' || $titre === '') return 'oeuvre';
  $st = db()->prepare('SELECT COUNT(*) FROM propositions WHERE groupcursus_id = ? AND user_id = ?');
  $st->execute([$gid, $user['id']]);
  if ((int) $st->fetchColumn() >= OEUVRES_PAR_ELEVE) return 'oeuvres_max';
  $oid = id_oeuvre(id_compositeur($compositeur), $titre);
  db()->prepare('INSERT INTO propositions (groupcursus_id, user_id, oeuvre_id, mouvement, reference, cree_le) VALUES (?, ?, ?, ?, ?, ?)')
    ->execute([$gid, $user['id'], $oid, texte($e['mouvement'] ?? '', 120), texte($e['reference'] ?? '', 80), date('Y-m-d H:i:s')]);
  return ['ok' => true];
}

// Œuvres proposées pour un cours : [{id, user_id, texte, pseudo, soutiens: [user_id…]}]
function propositions_groupe(int $gid): array {
  $st = db()->prepare('SELECT p.id, p.user_id, c.nom, o.titre, p.mouvement, p.reference, u.pseudo FROM propositions p
    JOIN oeuvres o ON o.id = p.oeuvre_id JOIN compositeurs c ON c.id = o.compositeur_id LEFT JOIN users u ON u.id = p.user_id
    WHERE p.groupcursus_id = ? ORDER BY p.id');
  $st->execute([$gid]);
  $soutiens = db()->prepare('SELECT user_id FROM soutiens WHERE proposition_id = ?');
  return array_map(function ($p) use ($soutiens) {
    $t = $p['nom'] . ', ' . $p['titre'] . ($p['mouvement'] !== '' ? ', ' . $p['mouvement'] : '') . ($p['reference'] !== '' ? ' (' . $p['reference'] . ')' : '');
    $soutiens->execute([$p['id']]);
    return ['id' => (int) $p['id'], 'user_id' => (int) $p['user_id'], 'texte' => $t, 'pseudo' => (string) ($p['pseudo'] ?? ''),
      'soutiens' => array_map('intval', $soutiens->fetchAll(PDO::FETCH_COLUMN))];
  }, $st->fetchAll());
}

// « Pousser » une œuvre proposée par un autre élève du cours (issue #63) : une fois par élève et par œuvre,
// hors limite des œuvres proposées (OEUVRES_PAR_ELEVE)
function pousser_oeuvre(array $user, int $gid, int $pid) {
  $st = db()->prepare('SELECT 1 FROM user_per_groupcursus WHERE groupcursus_id = ? AND user_id = ?');
  $st->execute([$gid, $user['id']]);
  if (!$st->fetchColumn()) return 'cours';
  $st = db()->prepare('SELECT user_id FROM propositions WHERE id = ? AND groupcursus_id = ?');
  $st->execute([$pid, $gid]);
  $auteur = $st->fetchColumn();
  if ($auteur === false) return 'proposition';
  if ((int) $auteur === (int) $user['id']) return 'propre';
  $ins = db()->prepare('INSERT OR IGNORE INTO soutiens (proposition_id, user_id, cree_le) VALUES (?, ?, ?)');
  $ins->execute([$pid, $user['id'], date('Y-m-d H:i:s')]);
  if ($ins->rowCount() === 0) return 'deja_pousse';
  return ['ok' => true];
}

// --- Échéances (tâche périodique, _taches.php) ---

function echeance_traitee(int $gid, string $palier): bool {
  $st = db()->prepare('INSERT OR IGNORE INTO groupes_echeances (groupcursus_id, palier, le) VALUES (?, ?, ?)');
  $st->execute([$gid, $palier, date('Y-m-d H:i:s')]);
  return $st->rowCount() === 0;   // déjà traitée
}

function traiter_echeances_groupes(): int {
  $m = maintenant_cours();
  $st = db()->prepare("SELECT * FROM groupcursus WHERE status != 'cancelled' AND datetime > ? AND datetime <= ?");
  $st->execute([date('Y-m-d H:i', $m), date('Y-m-d H:i', $m + 6 * 86400)]);
  $n = 0;
  foreach ($st->fetchAll() as $g) {
    $reste = strtotime($g['datetime']) - $m;
    $gid = (int) $g['id'];
    // J-3 : groupe sous son nombre d'élèves → annulé
    if ($reste <= 3 * 86400 && $g['status'] === 'opened' && !echeance_traitee($gid, 'j3')) {
      annuler_groupe($g, 'le groupe n’a pas atteint son nombre d’élèves');
      $n++;
      continue;
    }
    // J-2 : effectif minimum pas encore payé → annulé
    if ($reste <= 2 * 86400 && $g['status'] === 'preset' && !echeance_traitee($gid, 'j2')) {
      annuler_groupe($g, 'le nombre minimum d’élèves n’a pas payé le cours');
      $n++;
      continue;
    }
    // J-5 : réservistes invités à payer, réguliers qui n'ont pas payé prévenus
    if ($reste <= 5 * 86400 && $g['status'] === 'preset' && !echeance_traitee($gid, 'j5')) {
      foreach (membres_groupe($gid) as $x) {
        if ($x['paid_at']) continue;
        mail_membre($g, $x, (int) $x['state'] === 1 ? 'cours/groupes/payer-vite' : 'cours/groupes/reserve-payer');
        $n++;
      }
    }
    // Rappels des cours programmés
    if ($g['status'] === 'set') {
      $dus = array_filter(RAPPELS_GROUPES, function ($d) use ($reste) { return $reste <= $d * 60; });
      if ($dus) {
        sort($dus);
        $envoyer = false;
        foreach ($dus as $i => $d) if (!echeance_traitee($gid, "r$d") && $i === 0) $envoyer = true;
        if ($envoyer) foreach (reguliers(membres_groupe($gid)) as $x) { mail_membre($g, $x, 'cours/groupes/rappel'); $n++; }
      }
    }
  }
  return $n;
}
