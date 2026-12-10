// Section locale « Diffusion » : base SQLite sur le Mac (~/Library/Application Support/CAMI/diffusion.sqlite).
// Jamais sur le serveur. Lieux initiaux : lieux-initiaux.json (à la création de la base).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHEMIN_BASE = process.env.CAMI_DIFFUSION_DB
  ?? join(homedir(), 'Library', 'Application Support', 'CAMI', 'diffusion.sqlite');

const LIENS_INITIAUX: [string, string][] = [
  ['Site de la CAMI', 'https://www.analyse-musicale.fr'],
  ['Les Jeudis de l’analyse musicale', 'https://www.analyse-musicale.fr/jeudis-analyse/'],
  ['Table d’analyse', 'https://www.analyse-musicale.fr/table-analyse/'],
  ['Cours', 'https://www.analyse-musicale.fr/cours/'],
  ['Chaîne YouTube', 'https://www.youtube.com/@philperret'],
  ['Initiation à l’analyse musicale', 'https://www.youtube.com/watch?v=dT6RSHmyoN0'],
  ['Gammes et Accords dans tous les Tons', 'https://www.amazon.fr/dp/248761305X'],
  ['Icare éditions', 'https://www.icare-edition.fr'],
];

let base: DatabaseSync | null = null;

export function db(): DatabaseSync {
  if (base) return base;
  mkdirSync(dirname(CHEMIN_BASE), { recursive: true });
  base = new DatabaseSync(CHEMIN_BASE);
  base.exec(`
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  titre TEXT NOT NULL,
  corps TEXT NOT NULL DEFAULT '',
  sujets TEXT NOT NULL DEFAULT '',          -- jeudis,table,cours
  signature TEXT NOT NULL DEFAULT 'cami',   -- cami | phil | aucune
  liens TEXT NOT NULL DEFAULT '[]',         -- ids des liens (JSON)
  placement TEXT NOT NULL DEFAULT 'fin',    -- fin | signature | texte
  cree_le TEXT NOT NULL,
  modifie_le TEXT
);
CREATE TABLE IF NOT EXISTS liens (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  url TEXT NOT NULL,
  ordre INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS lieux (
  id INTEGER PRIMARY KEY,
  nom TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'forum',       -- forum | agenda | annonces | discord | social
  format TEXT NOT NULL DEFAULT 'bbcode',    -- bbcode | markdown | texte
  inscription TEXT NOT NULL DEFAULT '',
  url_regles TEXT NOT NULL DEFAULT '',
  regles TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  pseudo TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL DEFAULT '',
  code_le TEXT,                             -- date de dernière mise à jour du code (à renouveler chaque année)
  url_presentation TEXT NOT NULL DEFAULT '', -- fil où se présenter
  inscrit_le TEXT,                          -- date à laquelle pseudo et code ont été enregistrés
  presente INTEGER NOT NULL DEFAULT 0,      -- présenté sur le site (case cochée)
  presentation_impossible INTEGER NOT NULL DEFAULT 0,
  sans_inscription INTEGER NOT NULL DEFAULT 0, -- lieu sans inscription (identifiants désactivés)
  cree_le TEXT NOT NULL,
  modifie_le TEXT
);
CREATE TABLE IF NOT EXISTS emplacements (   -- où déposer, selon le sujet
  id INTEGER PRIMARY KEY,
  lieu_id INTEGER NOT NULL REFERENCES lieux(id) ON DELETE CASCADE,
  sujet TEXT NOT NULL DEFAULT 'tous',       -- jeudis | table | cours | tous
  section TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS participations ( -- messages laissés sur le lieu, hors annonces
  id INTEGER PRIMARY KEY,
  lieu_id INTEGER NOT NULL REFERENCES lieux(id) ON DELETE CASCADE,
  titre TEXT NOT NULL,
  resume TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS envois (
  id INTEGER PRIMARY KEY,
  message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  lieu_id INTEGER REFERENCES lieux(id) ON DELETE SET NULL,
  titre TEXT NOT NULL,                      -- conservés si message ou lieu supprimé
  lieu TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT '',
  pseudo TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',             -- adresse de l'annonce publiée
  le TEXT NOT NULL
);`);
  migrer(base);
  if (!(base.prepare('SELECT COUNT(*) n FROM liens').get() as { n: number }).n) {
    const ins = base.prepare('INSERT INTO liens (nom, url, ordre) VALUES (?, ?, ?)');
    LIENS_INITIAUX.forEach(([nom, url], i) => ins.run(nom, url, i));
  }
  if (!(base.prepare('SELECT COUNT(*) n FROM lieux').get() as { n: number }).n) importerLieux(base);
  return base;
}

const lieuxInitiaux = () => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'lieux-initiaux.json'), 'utf-8'));

// Colonnes ajoutées après la création de la base (inscription, présentation)
function migrer(b: DatabaseSync) {
  const colonnes = (b.prepare('PRAGMA table_info(lieux)').all() as { name: string }[]).map((c) => c.name);
  if (!colonnes.includes('url_presentation')) {
    b.exec(`ALTER TABLE lieux ADD COLUMN url_presentation TEXT NOT NULL DEFAULT '';
ALTER TABLE lieux ADD COLUMN inscrit_le TEXT;
ALTER TABLE lieux ADD COLUMN presente INTEGER NOT NULL DEFAULT 0;`);
    const maj = b.prepare('UPDATE lieux SET url_presentation=? WHERE nom=?');
    for (const l of lieuxInitiaux()) if (l.presentation) maj.run(l.presentation, l.nom);
    b.exec("UPDATE lieux SET inscrit_le = COALESCE(code_le, modifie_le, cree_le) WHERE pseudo <> '' AND code <> ''");
  }
  const colEnvois = (b.prepare('PRAGMA table_info(envois)').all() as { name: string }[]).map((c) => c.name);
  if (!colEnvois.includes('url')) b.exec("ALTER TABLE envois ADD COLUMN url TEXT NOT NULL DEFAULT ''");
  if (!colonnes.includes('sans_inscription')) {
    b.exec(`ALTER TABLE lieux ADD COLUMN presentation_impossible INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lieux ADD COLUMN sans_inscription INTEGER NOT NULL DEFAULT 0;`);
  }
}

function importerLieux(b: DatabaseSync) {
  const lieux = lieuxInitiaux();
  const maintenant = new Date().toISOString();
  const insLieu = b.prepare('INSERT INTO lieux (nom, type, format, inscription, url_regles, regles, notes, url_presentation, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insEmpl = b.prepare('INSERT INTO emplacements (lieu_id, sujet, section, url) VALUES (?, ?, ?, ?)');
  for (const l of lieux) {
    const { lastInsertRowid } = insLieu.run(l.nom, l.type, l.format, l.inscription ?? '', l.url_regles ?? '', l.regles ?? '', l.notes ?? '', l.presentation ?? '', maintenant);
    for (const e of l.emplacements ?? []) insEmpl.run(lastInsertRowid, e.sujet, e.section, e.url);
  }
}

export function fermer() { base?.close(); base = null; }
