<?php
// Facturation des cours (issue #37). Les factures sont produites sur le Mac (section locale « Facturation des cours »,
// DATA de l'entreprise) ; le serveur fournit le bilan du mois, enregistre les factures produites, les envoie
// (commandes de _factures_cli.php, lancées par SSH) et rappelle à Philippe les factures à produire (_taches.php).
require_once __DIR__ . '/_cami.php';
require_once __DIR__ . '/_brevo.php';
require_once __DIR__ . '/_alertes.php';   // MOIS_FR, maintenant_alertes
require_once __DIR__ . '/_cours.php';     // cours_passe, nom_eleve, mail_prof

const FACTURES_DEBUT = '2026-12';        // premier mois de cours facturé par le site
const FACTURES_JOUR_RAPPEL = 15;         // rappel à partir du 15 du mois suivant…
const FACTURES_HEURE_RAPPEL = '09:00';   // … à cette heure
const FACTURES_INTERVALLE = 5 * 86400;   // puis tous les cinq jours

// « 2026-12 » → « décembre 2026 »
function mois_fr(string $mois): string {
  [$a, $m] = explode('-', $mois);
  return MOIS_FR[(int) $m - 1] . ' ' . $a;
}

function mois_precedent(int $t): string { return date('Y-m', strtotime(date('Y-m-01', $t) . ' -1 month')); }

// Cours effectués du mois, par élève : [user_id => {user_id, email, pseudo, genre, cours: [{id, debut, eleves}]}]
// +eleves+ : nombre d'élèves du groupe (1 : cours solo ; 2 et plus : binôme)
function cours_a_facturer(string $mois): array {
  $st = db()->prepare("SELECT c.id, c.debut, c.duree, c.statut,
      (SELECT COUNT(*) FROM groupe_eleves g2 WHERE g2.groupe_id = c.groupe_id) AS eleves,
      u.id AS user_id, u.email, u.pseudo, u.genre
    FROM cours c JOIN groupe_eleves ge ON ge.groupe_id = c.groupe_id
      JOIN students s ON s.id = ge.student_id JOIN users u ON u.id = s.user_id
    WHERE c.statut = 'place' AND substr(c.debut, 1, 7) = ? ORDER BY c.debut");
  $st->execute([$mois]);
  $par_eleve = [];
  foreach ($st->fetchAll() as $c) {
    if (!cours_passe($c['debut'], (int) $c['duree'], $c['statut'])) continue;
    $uid = (int) $c['user_id'];
    if (!isset($par_eleve[$uid])) {
      $par_eleve[$uid] = ['user_id' => $uid, 'email' => $c['email'], 'pseudo' => nom_eleve($c), 'genre' => $c['genre'], 'cours' => []];
    }
    $par_eleve[$uid]['cours'][] = ['id' => (int) $c['id'], 'debut' => $c['debut'], 'eleves' => (int) $c['eleves']];
  }
  return $par_eleve;
}

// Factures enregistrées du mois : [user_id => ligne de factures_cours]
function factures_du_mois(string $mois): array {
  $st = db()->prepare('SELECT * FROM factures_cours WHERE mois = ?');
  $st->execute([$mois]);
  $r = [];
  foreach ($st->fetchAll() as $f) $r[(int) $f['user_id']] = $f;
  return $r;
}

// Bilan du mois : élèves ayant eu des cours, avec leur facture si elle existe déjà
function bilan_factures(string $mois): array {
  $factures = factures_du_mois($mois);
  $r = [];
  foreach (cours_a_facturer($mois) as $uid => $e) {
    $e['facture'] = $factures[$uid] ?? null;
    $r[] = $e;
  }
  return $r;
}

// Mois dont les factures restent à produire alors que le rappel est dû
function mois_factures_en_retard(int $t): array {
  $r = [];
  $mois = FACTURES_DEBUT;
  $courant = date('Y-m', $t);
  while ($mois < $courant) {
    $suivant = date('Y-m', strtotime("$mois-01 +1 month"));
    $echeance = strtotime(sprintf('%s-%02d %s', $suivant, FACTURES_JOUR_RAPPEL, FACTURES_HEURE_RAPPEL));
    if ($t >= $echeance) {
      $factures = factures_du_mois($mois);
      foreach (array_keys(cours_a_facturer($mois)) as $uid) {
        if (!isset($factures[$uid])) { $r[] = $mois; break; }
      }
    }
    $mois = $suivant;
  }
  return $r;
}

// Tâche périodique : mail à Philippe pour chaque mois aux factures non produites (le 15, puis tous les cinq jours)
function rappeler_factures_cours(): int {
  $t = maintenant_alertes();
  $n = 0;
  foreach (mois_factures_en_retard($t) as $mois) {
    $st = db()->prepare('SELECT * FROM factures_rappels WHERE mois = ?');
    $st->execute([$mois]);
    $rappel = $st->fetch();
    if ($rappel && strtotime($rappel['dernier']) + FACTURES_INTERVALLE > $t) continue;
    mail_prof($rappel ? 'prof/factures-rappel' : 'prof/factures-a-produire', ['mois' => mois_fr($mois)]);
    $maintenant = date('Y-m-d H:i', $t);
    if ($rappel) {
      db()->prepare('UPDATE factures_rappels SET nombre = nombre + 1, dernier = ? WHERE mois = ?')->execute([$maintenant, $mois]);
    } else {
      db()->prepare('INSERT INTO factures_rappels (mois, nombre, dernier) VALUES (?, 1, ?)')->execute([$mois, $maintenant]);
    }
    $n++;
  }
  return $n;
}

// Enregistre (ou complète) la facture produite d'un élève pour le mois
function enregistrer_facture_cours(array $f): void {
  $v = [$f['longid'], (int) $f['facture_id'], (float) $f['montant'], json_encode($f['cours'] ?? []), $f['mois'], (int) $f['user_id']];
  $st = db()->prepare('UPDATE factures_cours SET longid = ?, facture_id = ?, montant = ?, cours = ? WHERE mois = ? AND user_id = ?');
  $st->execute($v);
  if ($st->rowCount() === 0) {
    db()->prepare('INSERT INTO factures_cours (longid, facture_id, montant, cours, mois, user_id, produite_le) VALUES (?, ?, ?, ?, ?, ?, ?)')
      ->execute(array_merge($v, [date('Y-m-d H:i')]));
  }
}

// Envoie à l'élève (copie à Philippe) la facture du mois ; +$pdf+ : chemin du PDF sur le serveur
function envoyer_facture_cours(string $mois, int $uid, string $pdf, string $nom_pdf): array {
  $f = factures_du_mois($mois)[$uid] ?? null;
  if (!$f) return ['ok' => false, 'erreur' => 'facture non enregistrée'];
  if ($f['envoyee_le']) return ['ok' => true, 'envoyee_le' => $f['envoyee_le']];
  $st = db()->prepare('SELECT * FROM users WHERE id = ?');
  $st->execute([$uid]);
  $u = $st->fetch();
  if (!$u) return ['ok' => false, 'erreur' => 'élève introuvable'];
  if (!is_file($pdf)) return ['ok' => false, 'erreur' => 'PDF absent du serveur'];
  [$a, $m] = explode('-', $mois);
  [$objet, $corps] = mail_modele('cours/particuliers/facture', ['pseudo' => nom_eleve($u), 'mois' => mois_fr($mois), 'mm' => $m, 'aaaa' => $a], $u['genre']);
  $piece = ['nom' => $nom_pdf, 'type' => 'application/pdf', 'contenu' => (string) file_get_contents($pdf)];
  if (!envoyer_mail($u['email'], $objet, $corps, $piece, NOTIFICATIONS)) return ['ok' => false, 'erreur' => 'envoi refusé'];
  envoyer_mail(NOTIFICATIONS, $objet, $corps, $piece);   // copie à Philippe
  $quand = date('Y-m-d H:i');
  db()->prepare('UPDATE factures_cours SET envoyee_le = ? WHERE mois = ? AND user_id = ?')->execute([$quand, $mois, $uid]);
  @unlink($pdf);
  return ['ok' => true, 'envoyee_le' => $quand];
}
