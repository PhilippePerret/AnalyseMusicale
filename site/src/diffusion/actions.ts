// Section locale « Diffusion » : lecture et écriture des données (messages, lieux, envois).
import { db } from './db.ts';
import { corpsComplet, type Format, type Lien } from './format.ts';

const maintenant = () => new Date().toISOString();
const texte = (v: unknown, max = 20000) => String(v ?? '').slice(0, max);

export function etat() {
  const b = db();
  const messages = b.prepare('SELECT * FROM messages ORDER BY id DESC').all();
  const liens = b.prepare('SELECT * FROM liens ORDER BY ordre, id').all();
  const lieux = b.prepare('SELECT * FROM lieux ORDER BY nom COLLATE NOCASE').all();
  const emplacements = b.prepare('SELECT * FROM emplacements ORDER BY id').all();
  const envois = b.prepare('SELECT * FROM envois ORDER BY le DESC, id DESC').all();
  const participations = b.prepare('SELECT * FROM participations ORDER BY id').all();
  return { messages, liens, lieux, emplacements, envois, participations };
}

export function enregistrerMessage(m: any) {
  const b = db();
  const champs = [texte(m.titre, 300), texte(m.corps), texte((m.sujets ?? []).join(',')), ['phil', 'aucune'].includes(m.signature) ? m.signature : 'cami',
    JSON.stringify((m.liens ?? []).map(Number)), ['texte', 'signature'].includes(m.placement) ? m.placement : 'fin'];
  if (!champs[0].trim()) throw new Error('Titre manquant.');
  if (m.id) {
    b.prepare('UPDATE messages SET titre=?, corps=?, sujets=?, signature=?, liens=?, placement=?, modifie_le=? WHERE id=?').run(...champs, maintenant(), Number(m.id));
    return Number(m.id);
  }
  return Number(b.prepare('INSERT INTO messages (titre, corps, sujets, signature, liens, placement, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?)').run(...champs, maintenant()).lastInsertRowid);
}

export function supprimerMessage(id: number) { db().prepare('DELETE FROM messages WHERE id=?').run(Number(id)); }

export function enregistrerLieu(l: any) {
  const b = db();
  if (!texte(l.nom).trim()) throw new Error('Nom manquant.');
  const champs = [texte(l.nom, 200), texte(l.type, 20), texte(l.format, 20), texte(l.inscription, 1000), texte(l.url_regles, 1000),
    texte(l.regles), texte(l.notes), texte(l.pseudo, 200), texte(l.code, 200), texte(l.url_presentation, 1000), l.presente ? 1 : 0, l.presentation_impossible ? 1 : 0, l.sans_inscription ? 1 : 0];
  const inscrit = Boolean(champs[7].trim() && champs[8].trim());   // pseudo ET code
  let id = Number(l.id) || 0;
  if (id) {
    const avant = b.prepare('SELECT code, code_le, inscrit_le FROM lieux WHERE id=?').get(id) as { code: string; code_le: string | null; inscrit_le: string | null } | undefined;
    if (!avant) throw new Error('Lieu inconnu.');
    const codeLe = avant.code !== champs[8] ? (champs[8] ? maintenant() : null) : avant.code_le;
    const inscritLe = inscrit ? (avant.inscrit_le ?? maintenant()) : null;
    b.prepare('UPDATE lieux SET nom=?, type=?, format=?, inscription=?, url_regles=?, regles=?, notes=?, pseudo=?, code=?, url_presentation=?, presente=?, presentation_impossible=?, sans_inscription=?, code_le=?, inscrit_le=?, modifie_le=? WHERE id=?')
      .run(...champs, codeLe, inscritLe, maintenant(), id);
  } else {
    id = Number(b.prepare('INSERT INTO lieux (nom, type, format, inscription, url_regles, regles, notes, pseudo, code, url_presentation, presente, presentation_impossible, sans_inscription, code_le, inscrit_le, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(...champs, champs[8] ? maintenant() : null, inscrit ? maintenant() : null, maintenant()).lastInsertRowid);
  }
  b.prepare('DELETE FROM emplacements WHERE lieu_id=?').run(id);
  const ins = b.prepare('INSERT INTO emplacements (lieu_id, sujet, section, url) VALUES (?, ?, ?, ?)');
  for (const e of l.emplacements ?? []) {
    if (!texte(e.url).trim() && !texte(e.section).trim()) continue;
    ins.run(id, ['jeudis', 'table', 'cours'].includes(e.sujet) ? e.sujet : 'tous', texte(e.section, 300), texte(e.url, 1000));
  }
  b.prepare('DELETE FROM participations WHERE lieu_id=?').run(id);
  const insP = b.prepare('INSERT INTO participations (lieu_id, titre, resume, url) VALUES (?, ?, ?, ?)');
  for (const p of l.participations ?? []) {
    if (!texte(p.titre).trim()) continue;
    insP.run(id, texte(p.titre, 300), texte(p.resume, 1000), texte(p.url, 1000));
  }
  return id;
}

export function lienEnvoi(id: number, url: string) { db().prepare('UPDATE envois SET url=? WHERE id=?').run(String(url ?? '').trim().slice(0, 2000), Number(id)); }
export function supprimerEnvoi(id: number) { db().prepare('DELETE FROM envois WHERE id=?').run(Number(id)); }
export function supprimerLieu(id: number) { db().prepare('DELETE FROM lieux WHERE id=?').run(Number(id)); }

// Emplacement d'un lieu pour un message : celui du premier sujet du message, sinon « tous », sinon le premier.
export function emplacementPour(lieuId: number, sujets: string[]) {
  const empl = db().prepare('SELECT * FROM emplacements WHERE lieu_id=? ORDER BY id').all(lieuId) as any[];
  for (const s of sujets) { const e = empl.find((x) => x.sujet === s); if (e) return e; }
  return empl.find((x) => x.sujet === 'tous') ?? empl[0] ?? null;
}

// Texte à déposer : titre et corps mis en forme pour le lieu.
export function preparerDiffusion(messageId: number, lieuId: number) {
  const b = db();
  const m = b.prepare('SELECT * FROM messages WHERE id=?').get(Number(messageId)) as any;
  const l = b.prepare('SELECT * FROM lieux WHERE id=?').get(Number(lieuId)) as any;
  if (!m || !l) throw new Error('Message ou lieu inconnu.');
  const ids: number[] = JSON.parse(m.liens || '[]');
  const tous = b.prepare('SELECT * FROM liens ORDER BY ordre, id').all() as unknown as Lien[];
  const liens = tous.filter((x) => ids.includes(x.id));
  const empl = emplacementPour(l.id, m.sujets ? m.sujets.split(',') : []);
  const corps = corpsComplet({ corps: m.corps, signature: m.signature, placement: m.placement, liens }, l.format as Format);
  return { message: m, lieu: l, emplacement: empl, titre: m.titre, corps };
}

// URL de l'annonce publiée : propre à cet envoi (ce message dans ce lieu)
export function marquerDiffuse(messageId: number, lieuId: number, url = '') {
  const { message, lieu, emplacement } = preparerDiffusion(messageId, lieuId);
  db().prepare('INSERT INTO envois (message_id, lieu_id, titre, lieu, section, pseudo, url, le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(message.id, lieu.id, message.titre, lieu.nom, emplacement?.section ?? '', lieu.pseudo, url.trim().slice(0, 2000), maintenant());
}
