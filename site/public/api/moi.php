<?php
// GET : visiteur identifié ({pseudo, genre, admin}) ou null ; compte : son identifiant.
require __DIR__ . '/_cami.php';

$user = user_courant();
repondre(['ok' => true, 'user' => user_public($user), 'compte' => $user ? (int) $user['id'] : null]);   // compte : propriétaire des résultats d'évaluation gardés par le navigateur
