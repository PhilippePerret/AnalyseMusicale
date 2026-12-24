// Section LOCALE « Analyses en direct » : API du serveur de développement (jamais construite ni déployée).
// GET seances / seance?nom= (fichiers de export/, séance du calendrier en ligne, PDF déjà déposés) / suivi.
// POST lancer : exécution des tâches cochées (operations.ts).
import type { APIRoute } from 'astro';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SITE, MARQUE, ANNULATION, dossierAnalyses, nomValide, pdfsServeur, demarrer, suivi, annuler } from './operations.ts';

export const prerender = false;

const DUREE_MIN = 3600;

function duree(chemin: string): number {
  try {
    return parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', chemin], { encoding: 'utf8' })) || 0;
  } catch { return 0; }
}

function vignettes(rep: string, exp: string, fichiers: string[]): string[] {
  const trouvees: string[] = [];
  const parcourir = (d: string) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      if (f.name.startsWith('.') || f.name === 'backups') continue;
      const c = join(d, f.name);
      if (f.isDirectory() && !f.name.endsWith('.screenflow')) parcourir(c);
      else if (f.name === 'vignette.png') trouvees.push(relative(rep, c));
    }
  };
  parcourir(rep);
  return trouvees.length ? trouvees : fichiers.filter((f) => f.toLowerCase().endsWith('.png')).map((f) => relative(rep, join(exp, f)));
}

async function seance(nom: string) {
  const rep = join(dossierAnalyses(), nom);
  const exp = join(rep, 'export');
  const fichiers = existsSync(exp) ? readdirSync(exp).filter((f) => !f.startsWith('.')).sort() : [];
  const pdfs = fichiers.filter((f) => f.toLowerCase().endsWith('.pdf'));
  const jour = nom.slice('Direct-YT-'.length);
  const etat = await fetch(`${SITE}/api/etat.php`).then((r) => r.json()).catch(() => null);
  return {
    nom, jour,
    publication: existsSync(join(rep, MARQUE)) ? readFileSync(join(rep, MARQUE), 'utf8') : null,
    annulable: existsSync(join(rep, ANNULATION)),
    videos: fichiers.filter((f) => f.toLowerCase().endsWith('.mp4')).map((f) => {
      const d = duree(join(exp, f));
      return { nom: f, duree: d, valide: d > DUREE_MIN, taille: statSync(join(exp, f)).size };
    }),
    pdfs,
    pdfsServeur: await pdfsServeur(),
    vignettes: vignettes(rep, exp, fichiers),
    calendrier: etat ? (etat.seances?.[jour] ?? null) : undefined,
  };
}

const json = (donnees: unknown, status = 200) => new Response(JSON.stringify(donnees), { status, headers: { 'Content-Type': 'application/json' } });

export const GET: APIRoute = async ({ params, url }) => {
  try {
    switch (params.action) {
      case 'seances': {
        const dossier = dossierAnalyses();
        if (!existsSync(dossier)) return json({ erreur: `Dossier des analyses introuvable : ${dossier}` }, 404);
        const noms = readdirSync(dossier).filter(nomValide).sort().reverse();
        return json({ seances: noms, suivi: suivi() });
      }
      case 'seance': {
        const nom = url.searchParams.get('nom') || '';
        if (!nomValide(nom)) return json({ erreur: 'Séance invalide.' }, 400);
        return json(await seance(nom));
      }
      case 'suivi': return json(suivi());
    }
    return json({ erreur: 'Action inconnue.' }, 404);
  } catch (err) {
    return json({ erreur: String((err as Error).message || err) }, 500);
  }
};

export const POST: APIRoute = async ({ params, request }) => {
  const d = await request.json().catch(() => ({}));
  try {
    if (params.action === 'lancer') { demarrer(d); return json({ ok: true }); }
    if (params.action === 'annuler') return json({ resultats: await annuler(d.nom) });
    return json({ erreur: 'Action inconnue.' }, 404);
  } catch (err) {
    return json({ erreur: String((err as Error).message || err) }, 400);
  }
};
