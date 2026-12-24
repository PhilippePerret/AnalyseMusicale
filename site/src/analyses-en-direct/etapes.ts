// Section locale « Analyses en direct » : tâches de la publication et leurs sous-étapes (partagé serveur / interface).
export type IdTache = 'pdf' | 'youtube' | 'video' | 'description' | 'vignette' | 'calendrier' | 'suppression' | 'fiche' | 'studio';
export type Etat = 'attente' | 'encours' | 'fait' | 'echec' | 'ignoree';
export type EtatEtape = { etat: Etat; detail?: string; avancement?: number };
export type EtatTache = { etat: Etat; detail: string; etapes: EtatEtape[] };

export const ORDRE: IdTache[] = ['pdf', 'youtube', 'video', 'description', 'vignette', 'calendrier', 'suppression', 'fiche', 'studio'];

export const TITRES: Record<IdTache, string> = {
  pdf: 'Copie du PDF de l’analyse sur le serveur',
  youtube: 'Connexion à YouTube',
  video: 'Envoi de la vidéo sur YouTube',
  description: 'Mise à jour de la description de la vidéo actuelle',
  vignette: 'Pose de la vignette',
  calendrier: 'Remplacement de la vidéo dans le calendrier des Jeudis de l’analyse',
  suppression: 'Suppression de l’ancienne vidéo sur YouTube',
  fiche: 'Fiche de publication dans le dossier de la séance',
  studio: 'Ouverture de la vidéo dans YouTube Studio',
};

export const ETAPES: Record<IdTache, string[]> = {
  pdf: ['Connexion au serveur', 'Copie du fichier', 'Vérification de l’accès en ligne'],
  youtube: ['Lecture des clés sur le serveur', 'Obtention du jeton', 'Lecture de la vidéo actuelle'],
  video: ['Rédaction de la description', 'Ouverture de l’envoi', 'Envoi du fichier', 'Réception de l’adresse de la vidéo'],
  description: ['Rédaction de la description', 'Enregistrement sur la vidéo actuelle'],
  vignette: ['Lecture de l’image', 'Conversion en JPG', 'Envoi à YouTube'],
  calendrier: ['Envoi du nouveau lien au serveur', 'Vérification dans le calendrier en ligne'],
  suppression: ['Vérification du calendrier à jour', 'Suppression sur YouTube'],
  fiche: ['Écriture du fichier publication-cami.txt'],
  studio: ['Ouverture dans Safari'],
};
