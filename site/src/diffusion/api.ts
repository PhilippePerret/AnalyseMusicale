// Section locale « Diffusion » : API du serveur de développement (jamais construite ni déployée).
// Safari (profil « CAMI », fenêtre à gauche : scripts/safari-diffusion.command) pour ouvrir les pages de dépôt ; presse-papier par pbcopy (une copie par texte, pour l'historique de Paste).
import type { APIRoute } from 'astro';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as A from './actions.ts';
import { db } from './db.ts';

export const prerender = false;

function copier(texte: string): Promise<void> {
  return new Promise((ok, ko) => {
    const p = spawn('pbcopy', [], { env: { ...process.env, LANG: 'fr_FR.UTF-8' } });
    p.on('error', ko);
    p.on('close', () => ok());
    p.stdin.end(texte);
  });
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function copierSuite(textes: string[]) {
  for (const [i, t] of textes.entries()) { if (i) await pause(700); await copier(t); }
}
const SAFARI_DIFFUSION = fileURLToPath(new URL('../../../scripts/safari-diffusion.command', import.meta.url));
function ouvrirSafari(url: string) {
  if (!/^https?:\/\//.test(url)) return;
  execFile(SAFARI_DIFFUSION, [url], (err) => { if (err) execFile('open', ['-a', 'Safari', url]); });
}

const json = (donnees: unknown, status = 200) => new Response(JSON.stringify(donnees), { status, headers: { 'Content-Type': 'application/json' } });

export const GET: APIRoute = ({ params }) => {
  if (params.action === 'etat') return json(A.etat());
  return json({ erreur: 'Action inconnue.' }, 404);
};

export const POST: APIRoute = async ({ params, request }) => {
  const d = await request.json().catch(() => ({}));
  try {
    switch (params.action) {
      case 'message': return json({ id: A.enregistrerMessage(d) });
      case 'supprimer-message': A.supprimerMessage(d.id); return json({ ok: true });
      case 'lieu': return json({ id: A.enregistrerLieu(d) });
      case 'lien-envoi': A.lienEnvoi(d.id, d.url); return json({ ok: true });
      case 'supprimer-envoi': A.supprimerEnvoi(d.id); return json({ ok: true });
      case 'supprimer-lieu': A.supprimerLieu(d.id); return json({ ok: true });
      case 'diffuser': {
        const p = A.preparerDiffusion(d.message_id, d.lieu_id);
        // Sans emplacement : page de présentation, sinon page d'inscription du lieu
        const url = p.emplacement?.url || p.lieu.url_presentation || p.lieu.inscription || '';
        if (url) ouvrirSafari(url);
        await copierSuite([p.titre, p.corps]);
        return json({ ok: true, emplacement: p.emplacement, url, titre: p.titre, corps: p.corps });
      }
      case 'copier-identifiants': {
        const l = db().prepare('SELECT pseudo, code FROM lieux WHERE id=?').get(Number(d.lieu_id)) as { pseudo: string; code: string } | undefined;
        if (!l) throw new Error('Lieu inconnu.');
        await copierSuite([l.pseudo, l.code].filter(Boolean));
        return json({ ok: true });
      }
      case 'copier': await copierSuite((Array.isArray(d.textes) ? d.textes : [d.texte]).map((t: unknown) => String(t ?? '')).filter(Boolean)); return json({ ok: true });
      case 'ouvrir': ouvrirSafari(String(d.url ?? '')); return json({ ok: true });
      case 'diffuse': A.marquerDiffuse(d.message_id, d.lieu_id, String(d.url ?? '')); return json({ ok: true });
    }
    return json({ erreur: 'Action inconnue.' }, 404);
  } catch (e) {
    return json({ erreur: (e as Error).message }, 400);
  }
};
