// Section locale « Diffusion » : mise en forme d'un message pour un lieu (BBCode, Markdown, texte).
// Partagé par le serveur (presse-papier) et la page (aperçu).

export type Format = 'bbcode' | 'markdown' | 'texte';
export type Placement = 'fin' | 'signature' | 'texte';
export interface Lien { id: number; nom: string; url: string }
export interface MessageMis { corps: string; signature: string; placement: Placement; liens: Lien[] }

export const SIGNATURES: Record<string, string> = {
  cami: 'La CAMI — Classe d’Analyse Musicale',
  phil: 'Philippe Perret (CAMI)',
};
export const SUJETS: Record<string, string> = { jeudis: 'Jeudis de l’analyse', table: 'Table d’analyse', cours: 'Cours' };
export const FORMATS: Record<Format, string> = { bbcode: 'BBCode (forums)', markdown: 'Markdown (Discord…)', texte: 'Texte' };

function lienFormate(nom: string, url: string, format: Format): string {
  if (format === 'bbcode') return `[url=${url}]${nom}[/url]`;
  if (format === 'markdown') return `[${nom}](${url})`;
  return `${nom} (${url})`;
}

function italique(texte: string, format: Format): string {
  if (format === 'bbcode') return `[i]${texte}[/i]`;
  if (format === 'markdown') return `*${texte}*`;
  return texte;
}

// Corps complet (sans le titre, copié à part) : texte, liens, signature.
export function corpsComplet(m: MessageMis, format: Format): string {
  let corps = m.corps.trim();
  const morceaux: string[] = [];
  if (m.placement === 'texte') {
    // Chaque désignation de lien présente dans le texte devient un lien
    for (const l of m.liens) corps = corps.split(l.nom).join(lienFormate(l.nom, l.url, format));
  } else if (m.liens.length) {
    morceaux.push(m.liens.map((l) => `→ ${l.nom} : ${format === 'texte' ? l.url : lienFormate(l.url, l.url, format)}`).join('\n'));
  }
  const signature = SIGNATURES[m.signature] ?? '';
  const signe = signature && italique(signature, format);
  // « sous la signature » : liens après la signature
  const ordre = m.placement === 'signature' ? [corps, signe, ...morceaux] : [corps, ...morceaux, signe];
  return ordre.filter(Boolean).join('\n\n');
}

const echapper = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Rendu HTML d'un texte formaté (aperçu), tel que le lieu l'affichera.
export function rendreHtml(texte: string, format: Format): string {
  let h = echapper(texte);
  if (format === 'bbcode') {
    h = h.replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/g, '<a href="$1" target="_blank" rel="noopener">$2</a>')
      .replace(/\[url\]([\s\S]*?)\[\/url\]/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
      .replace(/\[b\]([\s\S]*?)\[\/b\]/g, '<b>$1</b>')
      .replace(/\[i\]([\s\S]*?)\[\/i\]/g, '<i>$1</i>')
      .replace(/\[u\]([\s\S]*?)\[\/u\]/g, '<u>$1</u>');
  } else if (format === 'markdown') {
    h = h.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\*([^*]+)\*/g, '<i>$1</i>');
  } else {
    h = h.replace(/(https?:\/\/[^\s)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }
  return h.split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
}

// Code secret : 24 caractères (lettres, chiffres, symboles sans ambiguïté)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!#$%&*+-=?@';
export function genererCode(longueur = 24): string {
  const octets = new Uint32Array(longueur);
  crypto.getRandomValues(octets);
  return Array.from(octets, (n) => ALPHABET[n % ALPHABET.length]).join('');
}

export const SIX_MOIS = 182 * 24 * 3600 * 1000;
export const UN_AN = 365 * 24 * 3600 * 1000;
