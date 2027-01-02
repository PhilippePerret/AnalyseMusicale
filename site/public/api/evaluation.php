<?php
// POST {resultats: {lecture: {niveau, secondes, points, le}, theorie: {niveau, points, sur, le}}}
// Résultats de l'évaluation du niveau enregistrés sur le compte du visiteur identifié (le plus récent de chaque test gardé).
require __DIR__ . '/_cami.php';

$e = entree_post();
$user = user_courant();
if (!$user) repondre(['ok' => false, 'erreur' => 'anonyme'], 401);

$NIVEAUX = ['padawan', 'debutant', 'intermediaire', 'avance'];
$garde = json_decode((string) $user['evaluation'], true);
if (!is_array($garde)) $garde = [];
$recus = is_array($e['resultats'] ?? null) ? $e['resultats'] : [];
$nouveau_resultat = false;

foreach (['lecture', 'theorie'] as $test) {
  $r = $recus[$test] ?? null;
  if (!is_array($r) || !in_array($r['niveau'] ?? '', $NIVEAUX, true)) continue;
  $le = (string) ($r['le'] ?? '');
  if (!preg_match('/^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$/', $le)) $le = gmdate('Y-m-d\TH:i:s\Z');
  if (isset($garde[$test]['le']) && strcmp($garde[$test]['le'], $le) >= 0) continue;   // déjà enregistré (ou plus récent)
  $nouveau = ['niveau' => $r['niveau'], 'le' => $le];
  foreach (['secondes', 'points', 'sur'] as $cle) if (isset($r[$cle]) && is_numeric($r[$cle])) $nouveau[$cle] = $r[$cle] + 0;
  $garde[$test] = $nouveau;
  $nouveau_resultat = true;
}

db()->prepare('UPDATE users SET evaluation = ? WHERE id = ?')->execute([json_encode($garde, JSON_UNESCAPED_UNICODE), $user['id']]);
// Les deux tests passés : niveau du compte = moyenne des deux, arrondie vers le haut (padawan 0 … avancé 3) ;
// padawan → débutant (niveaux des cours) (issue #67)
$niveau = (string) $user['niveau'];
// … seulement quand un nouveau résultat vient d'être enregistré (jamais d'écrasement d'un niveau choisi à la main)
if ($nouveau_resultat && isset($garde['lecture']['niveau'], $garde['theorie']['niveau'])) {
  $rang = (int) ceil((array_search($garde['lecture']['niveau'], $NIVEAUX, true) + array_search($garde['theorie']['niveau'], $NIVEAUX, true)) / 2);
  $niveau = $NIVEAUX[max(1, $rang)];
  db()->prepare('UPDATE users SET niveau = ? WHERE id = ?')->execute([$niveau, $user['id']]);
}
repondre(['ok' => true, 'evaluation' => $garde, 'niveau' => $niveau]);
