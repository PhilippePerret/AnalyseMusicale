// Section LOCALE « Facturation cours » (issue #37) : API du serveur de développement (jamais construite ni déployée).
// Données des cours lues EN LIGNE (SSH : api/_factures_cli.php) ; DATA de l'entreprise et PDF : facturer.rb (code d'edic).
// GET  bilan            : cours du mois précédent, clients des DATA, factures déjà produites ou envoyées
// GET  pdf?f=<fichier>  : une facture PDF (dossier des exportations d'edic)
// POST produire         : {eleves: [{user_id, prenom, nom, adresse}]} (prénom, nom, adresse : nouveaux clients)
// POST envoyer          : envoi des factures produites et non envoyées (élève + copie à Philippe)
import type { APIRoute } from 'astro';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const prerender = false;

const SSH = 'icare@ssh-icare.alwaysdata.net';
const CLI = 'www/analyse_musicale/api/_factures_cli.php';
const ENVOI = 'data/analyse_musicale/factures-envoi';   // PDF déposés le temps de l'envoi (effacés après)
const EDIC = join(homedir(), 'Programmes/Icare_editions/edic');
const FACTURER = fileURLToPath(new URL('./facturer.rb', import.meta.url));
// Essais : FACTURES_TEST=<dossier> → base, mails, DATA, PDF et journal dans ce dossier (rien en ligne, DATA réelles intactes)
const TEST = process.env.FACTURES_TEST;
const EXPORTS = TEST ? join(TEST, 'exports') : join(EDIC, 'exports');
const JOURNAL = TEST ? join(TEST, 'journal') : join(homedir(), 'Library/Application Support/CAMI/factures');
const ENV_TEST = TEST ? { CAMI_DB: join(TEST, 'cami.sqlite'), FACTURES_DATA: join(TEST, 'data'), FACTURES_JOURNAL: JOURNAL, FACTURES_EXPORT: EXPORTS } : {};
const API_TEST = fileURLToPath(new URL('../../dist/api/_factures_cli.php', import.meta.url));

type Cours = { id: number; debut: string; eleves: number };
type FactureDistante = { longid: string; facture_id: number; montant: number; produite_le: string; envoyee_le: string | null };
type EleveDistant = { user_id: number; email: string; pseudo: string; genre: string; cours: Cours[]; facture: FactureDistante | null };
type Journal = Record<string, { client_id?: number; facture_id?: number; longid?: string; montant?: number; pdf?: string }>;

function lancer(cmd: string, args: string[], entree = '', cwd?: string): Promise<string> {
  return new Promise((ok, ko) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...ENV_TEST, PATH: `${RBENV}:${process.env.PATH}` } });
    let sortie = '', erreur = '';
    p.stdout.on('data', (d) => (sortie += d));
    p.stderr.on('data', (d) => (erreur += d));
    p.on('error', ko);
    p.on('close', (code) => (code === 0 ? ok(sortie) : ko(new Error(erreur.trim() || `${cmd} : code ${code}`))));
    p.stdin.end(entree);
  });
}

const derniereLigne = (sortie: string) => JSON.parse(sortie.trim().split('\n').pop() || 'null');

async function distant(args: string, donnees?: unknown) {
  const entree = donnees ? JSON.stringify(donnees) : '';
  const r = derniereLigne(TEST
    ? await lancer('php', ['-d', `sendmail_path=cat >> ${join(TEST, 'mails.txt')}`, API_TEST, ...args.split(' ')], entree)
    : await lancer('ssh', [SSH, `php ${CLI} ${args}`], entree));
  if (r?.ok === false) throw new Error(`serveur : ${r.erreur}`);
  return r;
}

// facturer.rb dans le dossier d'edic, avec son Bundler et le Ruby de rbenv
const RBENV = join(homedir(), '.rbenv/shims');
async function facturer(commande: 'chercher' | 'produire', donnees: unknown) {
  const r = derniereLigne(await lancer(join(RBENV, 'bundle'), ['exec', 'ruby', '-Ku', FACTURER, commande], JSON.stringify(donnees), EDIC));
  if (r?.ok === false) throw new Error(`DATA : ${r.erreur}`);
  return r;
}

function moisPrecedent(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const journal = (mois: string): Journal => {
  const f = join(JOURNAL, `${mois}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
};

const solo = (e: EleveDistant) => e.cours.filter((c) => c.eleves < 2).length;
const binome = (e: EleveDistant) => e.cours.filter((c) => c.eleves >= 2).length;

async function bilan() {
  const mois = moisPrecedent();
  const b = await distant(`bilan ${mois}`);
  const eleves: EleveDistant[] = b.eleves;
  const data = eleves.length ? await facturer('chercher', { emails: eleves.map((e) => e.email) }) : { clients: {}, prix: { solo: 0, binome: 0 } };
  const j = journal(mois);
  return {
    mois, mois_fr: b.mois_fr, derniere: b.derniere,
    eleves: eleves.map((e) => ({
      user_id: e.user_id, pseudo: e.pseudo, email: e.email,
      cours: e.cours.map((c) => c.debut), solo: solo(e), binome: binome(e),
      montant: solo(e) * data.prix.solo + binome(e) * data.prix.binome,
      client: data.clients[e.email] ?? null,
      facture: e.facture ? { ...e.facture, pdf: j[e.user_id]?.pdf ? basename(j[e.user_id].pdf!) : null } : null,
    })),
  };
}

async function produire(saisies: { user_id: number; prenom?: string; nom?: string; adresse?: string }[]) {
  const mois = moisPrecedent();
  const b = await distant(`bilan ${mois}`);
  const parId = new Map(saisies.map((s) => [s.user_id, s]));
  const a_produire = (b.eleves as EleveDistant[]).filter((e) => !e.facture);
  if (a_produire.length) {
    const r = await facturer('produire', {
      mois,
      eleves: a_produire.map((e) => ({
        user_id: e.user_id, email: e.email, genre: e.genre, solo: solo(e), binome: binome(e),
        prenom: parId.get(e.user_id)?.prenom ?? '', nom: parId.get(e.user_id)?.nom ?? '', adresse: parId.get(e.user_id)?.adresse ?? '',
      })),
    });
    for (const f of r.factures) {
      const e = a_produire.find((x) => x.user_id === f.user_id)!;
      await distant('enregistrer', { mois, user_id: f.user_id, longid: f.longid, facture_id: f.facture_id, montant: f.montant, cours: e.cours.map((c) => c.id) });
    }
  }
  return bilan();
}

async function envoyer() {
  const mois = moisPrecedent();
  const b = await distant(`bilan ${mois}`);
  const j = journal(mois);
  const resultats: { user_id: number; ok: boolean; envoyee_le?: string; erreur?: string }[] = [];
  const depot = TEST ? join(TEST, 'envoi') : `/home/icare/${ENVOI}`;
  await (TEST ? lancer('mkdir', ['-p', depot]) : lancer('ssh', [SSH, `mkdir -p ${ENVOI}`]));
  for (const e of b.eleves as EleveDistant[]) {
    if (!e.facture || e.facture.envoyee_le) continue;
    const pdf = j[e.user_id]?.pdf;
    if (!pdf || !existsSync(pdf)) { resultats.push({ user_id: e.user_id, ok: false, erreur: 'PDF introuvable sur le Mac' }); continue; }
    const nom = basename(pdf);
    try {
      await (TEST ? lancer('cp', [pdf, join(depot, nom)]) : lancer('scp', ['-q', pdf, `${SSH}:${ENVOI}/${nom}`]));
      const r = await distant('envoyer', { mois, user_id: e.user_id, pdf: `${depot}/${nom}`, nom_pdf: nom });
      resultats.push({ user_id: e.user_id, ok: true, envoyee_le: r.envoyee_le });
    } catch (err) {
      resultats.push({ user_id: e.user_id, ok: false, erreur: (err as Error).message });
    }
  }
  return { resultats, bilan: await bilan() };
}

const json = (donnees: unknown, status = 200) => new Response(JSON.stringify(donnees), { status, headers: { 'Content-Type': 'application/json' } });

export const GET: APIRoute = async ({ params, url }) => {
  try {
    if (params.action === 'bilan') return json(await bilan());
    if (params.action === 'pdf') {
      const f = join(EXPORTS, basename(url.searchParams.get('f') || ''));
      if (!f.endsWith('.pdf') || !existsSync(f)) return new Response('PDF introuvable', { status: 404 });
      return new Response(readFileSync(f), { headers: { 'Content-Type': 'application/pdf' } });
    }
    return json({ erreur: 'action inconnue' }, 404);
  } catch (e) {
    return json({ erreur: (e as Error).message }, 500);
  }
};

export const POST: APIRoute = async ({ params, request }) => {
  const d = await request.json().catch(() => ({}));
  try {
    if (params.action === 'produire') return json(await produire(Array.isArray(d.eleves) ? d.eleves : []));
    if (params.action === 'envoyer') return json(await envoyer());
    return json({ erreur: 'action inconnue' }, 404);
  } catch (e) {
    return json({ erreur: (e as Error).message }, 500);
  }
};
