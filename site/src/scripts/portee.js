// Portée et notes du test de lecture (/evaluation/lecture/) : tirage d'une note, nom exact (altérations en toutes lettres),
// réponses proposées, dessin de la portée (SVG, police musicale Leland, SMuFL).
// Position p d'une note : 0 = ligne du bas de la portée, +1 par demi-interligne (ligne, interligne…).

export const LETTRES = ['Do', 'Ré', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
const ALTERATIONS = { '-2': ' double-bémol', '-1': ' bémol', 0: '', 1: ' dièse', 2: ' double-dièse' };
// Ordre des dièses (fa, do, sol, ré, la, mi, si) et des bémols (si, mi, la, ré, sol, do, fa) : indices dans LETTRES
const ORDRE_DIESES = [3, 0, 4, 1, 5, 2, 6];
const ORDRE_BEMOLS = [6, 2, 5, 1, 4, 0, 3];
// Position (clé de sol) de chaque signe de l'armure ; clé de fa : deux positions plus bas
const POS_DIESES = [8, 5, 9, 6, 3, 7, 4];
const POS_BEMOLS = [4, 7, 3, 6, 2, 5, 1];
const GLYPHES = { cleSol: '\uE050', cleFa: '\uE062', ronde: '\uE0A2', '-2': '\uE264', '-1': '\uE260', 0: '\uE261', 1: '\uE262', 2: '\uE263' };

// Lettre (indice dans LETTRES) d'une position : clé de sol, ligne du bas = mi ; clé de fa, ligne du bas = sol
export const lettre = (cle, p) => (((cle === 'sol' ? 2 : 4) + p) % 7 + 7) % 7;

// Altération portée par l'armure pour une lettre (armure : > 0 dièses, < 0 bémols)
export function alterationArmure(armure, l) {
  if (armure > 0) return ORDRE_DIESES.slice(0, armure).includes(l) ? 1 : 0;
  if (armure < 0) return ORDRE_BEMOLS.slice(0, -armure).includes(l) ? -1 : 0;
  return 0;
}

export const nomNote = (l, alt) => LETTRES[l] + ALTERATIONS[alt];

// Altération effective : l'altération accidentelle (si elle existe) remplace celle de l'armure
export function nomExact(n) {
  const l = lettre(n.cle, n.p);
  return nomNote(l, n.accident ?? alterationArmure(n.armure, l));
}

// Tirage d'une note : clé, armure (jusqu'à armureMax signes), position (-3 à 11 : deux lignes supplémentaires au plus),
// altération accidentelle (pourcentage des notes) différente de celle de l'armure
export function tirerNote({ armureMax = 4, alterations = 25 } = {}, hasard = Math.random) {
  const entier = (a, b) => a + Math.floor(hasard() * (b - a + 1));
  const cle = hasard() < 0.5 ? 'sol' : 'fa';
  const armure = entier(-armureMax, armureMax);
  const p = entier(-3, 11);
  const n = { cle, armure, p, accident: null };
  if (hasard() * 100 < alterations) {
    const deArmure = alterationArmure(armure, lettre(cle, p));
    const possibles = [-2, -1, 0, 1, 2].filter((a) => a !== deArmure);
    n.accident = possibles[entier(0, possibles.length - 1)];
  }
  return n;
}

// Cinq réponses (bonne comprise), mélangées : même lettre autrement altérée, lettres voisines
export function reponses(n, hasard = Math.random) {
  const l = lettre(n.cle, n.p);
  const alt = n.accident ?? alterationArmure(n.armure, l);
  const bonne = nomNote(l, alt);
  const candidats = [];
  for (const a of [-2, -1, 0, 1, 2]) if (a !== alt) candidats.push(nomNote(l, a));
  for (const d of [-1, 1, -2, 2]) {
    const v = (l + d + 7) % 7;
    candidats.push(nomNote(v, alt), nomNote(v, alterationArmure(n.armure, v)), nomNote(v, 0));
  }
  const melange = (t) => { for (let i = t.length - 1; i > 0; i--) { const j = Math.floor(hasard() * (i + 1)); [t[i], t[j]] = [t[j], t[i]]; } return t; };
  const autres = melange([...new Set(candidats)].filter((c) => c !== bonne)).slice(0, 4);
  return { bonne, choix: melange([bonne, ...autres]) };
}

// Portée (SVG) : s = interligne en pixels, w = largeur ; note absente si n.p est null
export function svgPortee(n, { s = 18, w = 300, couleur = '#222' } = {}) {
  const h = s * 12, y0 = s * 4, fs = 4 * s;
  const y = (q) => y0 + 4 * s - (q * s) / 2;
  const txt = (x, q, g) => `<text x="${x}" y="${y(q)}" font-family="Leland" font-size="${fs}" fill="${couleur}">${g}</text>`;
  const trait = (x1, x2, yy, ep) => `<line x1="${x1}" x2="${x2}" y1="${yy}" y2="${yy}" stroke="${couleur}" stroke-width="${ep}"/>`;
  let el = '';
  for (let i = 0; i < 5; i++) el += trait(0, w, y0 + i * s, (s * 0.07).toFixed(2));
  el += `<line x1="0.6" x2="0.6" y1="${y0}" y2="${y0 + 4 * s}" stroke="${couleur}" stroke-width="1.3"/>`;
  const sol = n.cle === 'sol';
  el += txt(s * 0.5, sol ? 2 : 6, sol ? GLYPHES.cleSol : GLYPHES.cleFa);
  let x = s * 3.4;
  const dec = sol ? 0 : -2;
  if (n.armure) {
    const pos = (n.armure > 0 ? POS_DIESES : POS_BEMOLS).slice(0, Math.abs(n.armure));
    for (const q of pos) { el += txt(x, q + dec, GLYPHES[n.armure > 0 ? 1 : -1]); x += s * 1.05; }
  }
  if (n.p !== null && n.p !== undefined) {
    const acc = n.accident !== null && n.accident !== undefined;
    const nx = Math.max(x + s * (acc ? 3.4 : 2.2), w * 0.55);
    for (let q = -2; q >= n.p; q -= 2) el += trait(nx - s * 0.45, nx + s * 2.1, y(q), (s * 0.12).toFixed(2));
    for (let q = 10; q <= n.p; q += 2) el += trait(nx - s * 0.45, nx + s * 2.1, y(q), (s * 0.12).toFixed(2));
    if (acc) el += txt(nx - s * (n.accident === -2 ? 2.2 : 1.5), n.p, GLYPHES[n.accident]);
    el += txt(nx, n.p, GLYPHES.ronde);
  }
  return `<svg class="portee" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Portée">${el}</svg>`;
}

// Durée en toutes lettres, au centième de seconde, sans arrondi : « 41,27 secondes », « 2 minutes et 32,05 secondes »,
// « 3 minutes » (secondes nulles)
export function duree(secondes) {
  const c = Math.floor(secondes * 100 + 1e-6);   // centièmes, tronqués
  const m = Math.floor(c / 6000), reste = c % 6000;
  const sec = reste % 100 ? `${Math.floor(reste / 100)},${String(reste % 100).padStart(2, '0')}` : String(reste / 100);
  const motSec = reste >= 200 ? 'secondes' : 'seconde';
  const mots = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
  if (!m) return `${sec} ${motSec}`;
  return reste ? `${mots(m, 'minute')} et ${sec} ${motSec}` : mots(m, 'minute');
}

// Niveau selon le temps (seuils en secondes : { avance, intermediaire, debutant }) ; au-delà : padawan
export function niveauLecture(secondes, seuils) {
  if (secondes <= seuils.avance) return 'avance';
  if (secondes <= seuils.intermediaire) return 'intermediaire';
  if (secondes <= seuils.debutant) return 'debutant';
  return 'padawan';
}
