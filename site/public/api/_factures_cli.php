<?php
// Commandes de la facturation des cours (issue #37), lancées par SSH depuis la section locale « Facturation des cours ».
// Ligne de commande seulement. Réponse : JSON sur la sortie standard.
//   php _factures_cli.php bilan AAAA-MM
//   php _factures_cli.php enregistrer   < {mois, user_id, longid, facture_id, montant, cours}
//   php _factures_cli.php envoyer       < {mois, user_id, pdf, nom_pdf}
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/_factures.php';

$commande = $argv[1] ?? '';
$entree = json_decode((string) stream_get_contents(STDIN), true);
try {
  switch ($commande) {
    case 'bilan':
      $mois = $argv[2] ?? '';
      if (!preg_match('/^\d{4}-\d{2}$/', $mois)) throw new Exception('mois invalide');
      $derniere = db()->query('SELECT mois, COUNT(*) AS nombre, MAX(produite_le) AS produite_le FROM factures_cours GROUP BY mois ORDER BY mois DESC LIMIT 1')->fetch() ?: null;
      if ($derniere) $derniere['mois_fr'] = mois_fr($derniere['mois']);
      $r = ['mois' => $mois, 'mois_fr' => mois_fr($mois), 'eleves' => bilan_factures($mois), 'derniere' => $derniere];
      break;
    case 'enregistrer':
      enregistrer_facture_cours($entree);
      $r = ['ok' => true];
      break;
    case 'envoyer':
      $r = envoyer_facture_cours($entree['mois'], (int) $entree['user_id'], $entree['pdf'], $entree['nom_pdf']);
      break;
    default:
      throw new Exception("commande inconnue : $commande");
  }
} catch (Throwable $e) {
  $r = ['ok' => false, 'erreur' => $e->getMessage()];
}
echo json_encode($r, JSON_UNESCAPED_UNICODE), "\n";
