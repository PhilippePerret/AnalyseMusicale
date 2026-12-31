// Données fictives des maquettes des cours en groupe
export const H0 = 9 * 60, H1 = 21 * 60;
export const JOURS = ['lun. 11', 'mar. 12', 'mer. 13', 'jeu. 14', 'ven. 15', 'sam. 16', 'dim. 17'];
export const DATES = ['lundi 11 janvier', 'mardi 12 janvier', 'mercredi 13 janvier', 'jeudi 14 janvier', 'vendredi 15 janvier', 'samedi 16 janvier', 'dimanche 17 janvier'];
export const DISPOS = [[[540, 720], [840, 1080]], [[600, 720]], [[840, 1140]], [[1080, 1200]], [[600, 720], [840, 1080]], [[600, 780]], []];
// etat : acheve (cours de l'élève, passé) | ouvert | reserve (complet, non payé) | complet | moi (l'élève y est inscrit)
export const COURS = [
  { id: 1, jour: 0, debut: 540, etat: 'acheve', groupe: 'Octave', oeuvre: 'Bach, Prélude BWV 846' },
  { id: 2, jour: 0, debut: 630, etat: 'ouvert', places: 1 },
  { id: 3, jour: 2, debut: 930, etat: 'reserve' },
  { id: 4, jour: 3, debut: 1110, etat: 'moi', groupe: 'Désinence' },
  { id: 5, jour: 4, debut: 960, etat: 'complet' },
  { id: 6, jour: 5, debut: 690, etat: 'ouvert', places: 3 },
];
export const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
export const horaire = (c: { debut: number }) => `de ${hm(c.debut)} à ${hm(c.debut + 60)}`;
export const places = (c: any) => c.etat === 'ouvert' ? `${c.places} place${c.places > 1 ? 's' : ''}` : c.etat === 'moi' ? 'inscrit' : 'complet';
export const bouton = (c: any) => c.etat === 'ouvert' ? 'Rejoindre' : c.etat === 'reserve' ? 'Rejoindre quand même' : '';
// Panneau ouvert par un clic sur le cours
export const versCours = (c: any) => c.etat === 'ouvert' || c.etat === 'reserve' ? 'D' : c.etat === 'moi' || c.etat === 'acheve' ? 'I' : '';
export const PRIX = ['18', '15', '10', '8'];
export const RESERVE = 'Ce cours est complet, mais tous ses élèves n’ont pas encore payé. Vous êtes sur la liste de réserve : si une place se libère, vous serez prévenu par mail et pourrez la prendre en payant le cours.';
