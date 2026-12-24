// Section locale « Analyses en direct » : opérations (serveur de développement du Mac seulement).
// Une seule exécution à la fois ; son état (tâches, avancement) est lu par l'interface toutes les secondes.
import { execFile, spawn } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE = 'https://www.analyse-musicale.fr';
export const SSH = 'icare@ssh-icare.alwaysdata.net';
export const DISTANT = 'www/analyse_musicale/analyses-en-direct';
export const MARQUE = 'publication-cami.txt';
export const JOURNAL = 'journal-publication.log';
export const ANNULATION = 'annulation-publication.json';
const MEMO = join(homedir(), '.cami/dossier-analyses');
const DEFAUT = join(homedir(), 'Documents/Musique/CAMI/Jeudis-de-lanalyse/Analyses');
const MODELE = fileURLToPath(new URL('../content/youtube/description-direct.txt', import.meta.url));
const LIGNE_PDF = '📄 Télécharger l’analyse en direct en PDF (inachevée) : ';
const MORCEAU = 16 * 1024 * 1024;
const ESSAIS_VIGNETTE = 6;
const ESSAIS_CALENDRIER = 20;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
export const journal = (rep: string, msg: string) => {
  try { appendFileSync(join(rep, JOURNAL), `[${new Date().toLocaleString('fr-FR')}] ${msg}\n`); } catch { /* dossier absent */ }
};

// Ce qu'il faut pour annuler une publication (écrit au fil des tâches dans ANNULATION)
type Annulation = {
  jour: string; ancienLien: string | null; compositeur: string; oeuvre: string;
  nouvelleVideo: string | null; calendrierModifie: boolean; ancienSupprime: boolean;
  pdf: { nom: string; existait: boolean } | null;
  description: { id: string; snippet: Record<string, unknown> } | null;
  ficheAvant: string | null;
};

async function jetonYoutube(): Promise<Record<string, string>> {
  const cles = JSON.parse(await ssh('cat data/analyse_musicale/youtube.json'));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cles.client_id, client_secret: cles.client_secret, refresh_token: cles.refresh_token, grant_type: 'refresh_token' }),
  }).then((x) => x.json());
  if (!r.access_token) throw new Error(`Jeton YouTube refusé : ${JSON.stringify(r)}`);
  return { Authorization: `Bearer ${r.access_token}` };
}

export const dossierAnalyses = () => (existsSync(MEMO) ? readFileSync(MEMO, 'utf8').trim() : DEFAUT);
export const nomValide = (nom: string) => /^Direct-YT-\d{4}-\d{2}-\d{2}$/.test(nom);

// Commandes
function lancer(cmd: string, args: string[], entree?: string): Promise<string> {
  return new Promise((ok, ko) => {
    const p = spawn(cmd, args);
    let sortie = '', erreur = '';
    p.stdout.on('data', (d) => (sortie += d));
    p.stderr.on('data', (d) => (erreur += d));
    p.on('error', ko);
    p.on('close', (code) => (code === 0 ? ok(sortie) : ko(new Error(erreur.trim() || `${cmd} : code ${code}`))));
    p.stdin.end(entree ?? '');
  });
}
export const ssh = (commande: string, entree?: string) => lancer('ssh', [SSH, commande], entree);

export async function pdfsServeur(): Promise<string[]> {
  const sortie = await ssh(`ls ${DISTANT}`).catch(() => '');
  return sortie.split('\n').filter((f) => f.toLowerCase().endsWith('.pdf')).sort();
}

const brut = (t?: string | null) => (t || '').replace(/\^([^\^\s]+)\^/g, '$1');
const idYoutube = (lien?: string | null) => (lien || '').match(/(?:v=|youtu\.be\/|\/live\/)([\w-]{11})/)?.[1] ?? null;

// État de l'exécution
import { ORDRE, ETAPES, type IdTache, type EtatTache } from './etapes.ts';
export type { IdTache };
type Execution = { nom: string; en_cours: boolean; debut: string; taches: Partial<Record<IdTache, EtatTache>>; message: string; erreur: boolean };
let execution: Execution | null = null;
export const suivi = () => execution;

export type Demande = {
  nom: string; taches: IdTache[];
  video?: string; pdf?: string; pdfServeur?: string; vignette?: string;
};

export function demarrer(d: Demande) {
  if (execution?.en_cours) throw new Error('Des opérations sont déjà en cours.');
  if (!nomValide(d.nom)) throw new Error('Séance invalide.');
  const taches = d.taches.filter((t) => ORDRE.includes(t));
  if (['video', 'description', 'vignette', 'suppression', 'studio'].some((t) => taches.includes(t as IdTache)) && !taches.includes('youtube')) taches.push('youtube');
  execution = {
    nom: d.nom, en_cours: true, debut: new Date().toISOString(), message: 'Publication en cours…', erreur: false,
    taches: Object.fromEntries(ORDRE.map((t) => {
      const etat = taches.includes(t) ? 'attente' : 'ignoree';
      return [t, { etat, detail: '', etapes: ETAPES[t].map(() => ({ etat })) }];
    })) as Partial<Record<IdTache, EtatTache>>,
  };
  executer({ ...d, taches }, execution).catch(() => {});
}

// Fonctions données à une tâche : étape(i) passe à la sous-étape i (les précédentes sont faites)
type Outils = { etape: (i: number, detail?: string) => void; detail: (texte: string, avancement?: number) => void };

async function executer(d: Demande, ex: Execution) {
  const rep = join(dossierAnalyses(), d.nom);
  const exp = join(rep, 'export');
  const jour = d.nom.slice('Direct-YT-'.length);
  const veut = (t: IdTache) => d.taches.includes(t);
  const log = (m: string) => journal(rep, m);
  log(`===== Publication de ${d.nom} — demande : ${JSON.stringify(d)}`);
  const tache = async (t: IdTache, f: (o: Outils) => Promise<string>, bloquante = true) => {
    if (!veut(t)) return;
    const e = ex.taches[t]!;
    let courante = -1;
    const etape = (i: number, detail?: string) => {
      for (let j = 0; j < i; j++) if (e.etapes[j].etat !== 'fait') e.etapes[j].etat = 'fait';
      courante = i;
      e.etapes[i].etat = 'encours';
      if (detail !== undefined) e.etapes[i].detail = detail;
      log(`  [${t}] ${ETAPES[t][i]}${detail ? ` : ${detail}` : ''}`);
    };
    const detail = (texte: string, avancement?: number) => {
      if (courante < 0) return;
      e.etapes[courante].detail = texte;
      e.etapes[courante].avancement = avancement;
    };
    e.etat = 'encours';
    log(`[${t}] début`);
    try {
      e.detail = await f({ etape, detail });
      log(`[${t}] fait${e.detail ? ` : ${e.detail}` : ''}`);
      e.etapes.forEach((x) => { x.etat = 'fait'; x.avancement = undefined; });
      e.etat = 'fait';
    } catch (err) {
      e.etat = 'echec';
      e.detail = String((err as Error).message || err);
      log(`[${t}] ÉCHEC : ${(err as Error).stack || err}`);
      if (courante >= 0) e.etapes[courante].etat = 'echec';
      e.etapes.forEach((x) => { if (x.etat === 'attente') x.etat = 'ignoree'; });
      if (bloquante) throw err;
    }
  };

  try {
    // Séance du calendrier
    const etat = await fetch(`${SITE}/api/etat.php`).then((r) => r.json());
    const s = etat.seances?.[jour];
    if (!s) throw new Error(`Aucune séance le ${jour} dans le calendrier.`);
    let ancien = idYoutube(s.youtube);
    const compositeur = s.compositeur || '', oeuvre = s.oeuvre || '';
    log(`Séance du calendrier : ${JSON.stringify(s)}`);
    const fiche = join(rep, MARQUE);
    const annul: Annulation = {
      jour, ancienLien: s.youtube || null, compositeur, oeuvre, nouvelleVideo: null, calendrierModifie: false, ancienSupprime: false,
      pdf: null, description: null, ficheAvant: existsSync(fiche) ? readFileSync(fiche, 'utf8') : null,
    };
    const sauver = () => writeFileSync(join(rep, ANNULATION), JSON.stringify(annul, null, 2));
    sauver();

    // PDF
    const nomPdf = veut('pdf') ? d.pdf : d.pdfServeur;
    const lienPdf = nomPdf ? `${SITE}/analyses-en-direct/${encodeURIComponent(nomPdf)}` : null;
    await tache('pdf', async ({ etape }) => {
      if (!d.pdf) throw new Error('Aucun PDF choisi.');
      etape(0, SSH);
      await ssh(`mkdir -p ${DISTANT}`);
      etape(1, d.pdf);
      const distant = `${DISTANT}/${d.pdf}`;
      const existait = (await ssh(`if [ -f ${quote(distant)} ]; then cp ${quote(distant)} ${quote(distant + '.avant-publication')} && echo oui; else echo non; fi`)).trim() === 'oui';
      log(`  PDF déjà sur le serveur : ${existait ? 'oui (sauvegardé en .avant-publication)' : 'non'}`);
      annul.pdf = { nom: d.pdf, existait };
      sauver();
      await lancer('scp', ['-q', join(exp, d.pdf), `${SSH}:${DISTANT}/${d.pdf}`]);
      etape(2, lienPdf!);
      const r = await fetch(lienPdf!, { method: 'HEAD' });
      if (!r.ok) throw new Error(`PDF déposé mais inaccessible (${r.status}) : ${lienPdf}`);
      return lienPdf!;
    });

    // Connexion à YouTube
    let auth: Record<string, string> = {};
    let snippetAncien: Record<string, unknown> | null = null;
    await tache('youtube', async ({ etape }) => {
      etape(0);
      etape(1);
      auth = await jetonYoutube();
      etape(2, s.youtube || 'aucune');
      if (ancien) {
        const v = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${ancien}`, { headers: auth }).then((x) => x.json());
        snippetAncien = v.items?.[0]?.snippet ?? null;
        if (!snippetAncien) ancien = null;
      }
      return snippetAncien ? `Vidéo actuelle : « ${snippetAncien.title} »` : 'Aucune vidéo actuelle sur YouTube.';
    });
    const nom = [brut(compositeur), brut(oeuvre)].filter(Boolean).join(' ');
    const titre = (snippetAncien?.title as string) || ('Analyse Musicale en Direct' + (nom ? ` — ${nom}` : '')).slice(0, 100);

    // Description
    const rediger = () => {
      const valeurs: Record<string, string> = {
        '{analyste}': s.analyste === 'Ph. Perret' ? 'Philippe Perret' : brut(s.analyste),
        '{oeuvre}': [brut(compositeur), brut(oeuvre)].filter(Boolean).join(', '),
        '{partition}': s.partition || '', '{site}': SITE,
      };
      let lignes: string[] = [];
      for (let ligne of readFileSync(MODELE, 'utf8').replace(/\r/g, '').split('\n')) {
        if (Object.entries(valeurs).some(([k, v]) => v === '' && ligne.includes(k))) continue;
        for (const [k, v] of Object.entries(valeurs)) ligne = ligne.split(k).join(v);
        lignes.push(ligne);
        if (lienPdf && ligne.startsWith('Œuvre analysée')) lignes.push(LIGNE_PDF + lienPdf);
      }
      if (lienPdf && !lignes.some((l) => l.startsWith(LIGNE_PDF))) lignes = [LIGNE_PDF + lienPdf, '', ...lignes];
      return lignes.join('\n').trim();
    };
    const avecPdf = lienPdf ? 'avec le lien du PDF' : 'sans lien PDF';

    // Vidéo
    let cible = ancien;
    await tache('video', async ({ etape, detail }) => {
      if (!d.video) throw new Error('Aucune vidéo choisie.');
      etape(0, avecPdf);
      const description = rediger();
      const chemin = join(exp, d.video);
      const taille = statSync(chemin).size;
      etape(1, `titre « ${titre} »`);
      const r = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(taille), 'X-Upload-Content-Type': 'video/*' },
        body: JSON.stringify({ snippet: { title: titre, description }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } }),
      });
      if (r.status !== 200) throw new Error(`YouTube a refusé l’envoi (${r.status}) : ${await r.text()}`);
      const adresse = r.headers.get('Location')!;
      etape(2);
      detail(`0 % (0 / ${Math.round(taille / 1e6)} Mo)`, 0);
      const f = await open(chemin, 'r');
      let corps = '';
      try {
        for (let debut = 0; debut < taille;) {
          const bloc = Buffer.alloc(Math.min(MORCEAU, taille - debut));
          await f.read(bloc, 0, bloc.length, debut);
          const fin = debut + bloc.length - 1;
          const p = await fetch(adresse, { method: 'PUT', headers: { ...auth, 'Content-Range': `bytes ${debut}-${fin}/${taille}` }, body: bloc });
          corps = await p.text();
          if (![200, 201, 308].includes(p.status)) throw new Error(`Envoi interrompu (${p.status}) : ${corps}`);
          debut = fin + 1;
          const pc = Math.floor((debut * 100) / taille);
          detail(`${pc} % (${Math.round(debut / 1e6)} / ${Math.round(taille / 1e6)} Mo)`, pc);
        }
      } finally { await f.close(); }
      etape(3);
      cible = JSON.parse(corps).id;
      annul.nouvelleVideo = cible;
      sauver();
      log(`  Réponse YouTube : ${corps}`);
      detail(`https://www.youtube.com/watch?v=${cible}`);
      return `https://www.youtube.com/watch?v=${cible}`;
    });

    // Description de la vidéo actuelle (sans nouvelle vidéo)
    await tache('description', async ({ etape }) => {
      if (!snippetAncien || !ancien) throw new Error('Aucune vidéo actuelle lisible sur YouTube.');
      etape(0, avecPdf);
      const snippet: Record<string, unknown> = { description: rediger() };
      for (const k of ['title', 'categoryId', 'tags', 'defaultLanguage']) if (k in snippetAncien) snippet[k] = snippetAncien[k];
      etape(1, s.youtube);
      annul.description = { id: ancien, snippet: { ...snippetAncien } };
      sauver();
      const r = await fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet', {
        method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ id: ancien, snippet }),
      });
      if (!r.ok) throw new Error(`Description refusée (${r.status}) : ${await r.text()}`);
      return '';
    });

    // Vignette
    await tache('vignette', async ({ etape }) => {
      if (!d.vignette) throw new Error('Aucune vignette choisie.');
      if (!cible) throw new Error('Aucune vidéo où poser la vignette.');
      etape(0, d.vignette.split('/').pop());
      const source = join(rep, d.vignette);
      etape(1);
      const jpg = join(tmpdir(), `vignette-${Date.now()}.jpg`);
      await lancer('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', source, '--out', jpg]);
      const image = readFileSync(jpg);
      rmSync(jpg, { force: true });
      // Vidéo tout juste envoyée : YouTube peut refuser la vignette quelques instants
      for (let essai = 1; ; essai++) {
        etape(2, essai > 1 ? `essai ${essai} / ${ESSAIS_VIGNETTE}` : undefined);
        const r = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${cible}`, {
          method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg' }, body: image,
        });
        if (r.ok) break;
        const corps = await r.text();
        if (essai >= ESSAIS_VIGNETTE) throw new Error(`Vignette refusée (${r.status}) : ${corps}`);
        await pause(10_000);
      }
      return '';
    }, false);

    const lienVideo = cible ? `https://www.youtube.com/watch?v=${cible}` : null;

    // Calendrier
    await tache('calendrier', async ({ etape }) => {
      if (!veut('video') || !lienVideo) throw new Error('Pas de nouvelle vidéo à lier.');
      etape(0, lienVideo);
      annul.calendrierModifie = true;
      sauver();
      await ssh('php www/analyse_musicale/api/_video_zoom.php', JSON.stringify({ jour, youtube: lienVideo, compositeur, oeuvre }));
      // Le calendrier en ligne peut tarder à montrer le nouveau lien : nouvel essai toutes les 3 s pendant 1 min
      for (let essai = 1; ; essai++) {
        etape(1, essai > 1 ? `essai ${essai} / ${ESSAIS_CALENDRIER}` : undefined);
        const apres = await fetch(`${SITE}/api/etat.php?t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
        if (apres?.seances?.[jour]?.youtube === lienVideo) break;
        if (essai >= ESSAIS_CALENDRIER) throw new Error('Le calendrier en ligne ne montre toujours pas le nouveau lien.');
        await pause(3_000);
      }
      return '';
    });

    // Suppression de l'ancienne vidéo
    await tache('suppression', async ({ etape }) => {
      etape(0);
      if (!ancien || ancien === cible) throw new Error('Aucune ancienne vidéo à supprimer.');
      if (ex.taches.calendrier?.etat !== 'fait') throw new Error('Calendrier non mis à jour : suppression non faite.');
      etape(1);
      const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?id=${ancien}`, { method: 'DELETE', headers: auth });
      if (!r.ok) throw new Error(`Suppression refusée (${r.status}) : ${await r.text()}`);
      annul.ancienSupprime = true;
      sauver();
      return '';
    }, false);

    // Fiche de publication
    await tache('fiche', async ({ etape }) => {
      etape(0);
      const maintenant = new Date();
      const date = maintenant.toLocaleDateString('fr-FR') + ' à ' + maintenant.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      writeFileSync(join(rep, MARQUE), `Publiée le ${date}\nVidéo : ${lienVideo ?? 'aucune'}\nPDF : ${lienPdf ?? 'aucun'}\n`);
      return '';
    }, false);

    // YouTube Studio
    await tache('studio', async ({ etape }) => {
      if (!cible) throw new Error('Aucune vidéo à ouvrir.');
      etape(0);
      execFile('open', ['-a', 'Safari', `https://studio.youtube.com/video/${cible}/edit`]);
      return '';
    }, false);

    const echecs = Object.values(ex.taches).filter((t) => t?.etat === 'echec').length;
    ex.erreur = echecs > 0;
    ex.message = echecs ? `Publication terminée avec ${echecs} échec(s).` : 'Publication terminée.';
    log(ex.message);
  } catch (err) {
    ex.erreur = true;
    ex.message = `Publication arrêtée : ${String((err as Error).message || err)}`;
    journal(rep, `ARRÊT : ${(err as Error).stack || err}`);
    for (const t of Object.values(ex.taches)) if (t?.etat === 'attente') { t.etat = 'ignoree'; t.etapes.forEach((x) => (x.etat = 'ignoree')); }
  } finally {
    ex.en_cours = false;
  }
}

// Annulation complète de la dernière publication (sauf suppression de l'ancienne vidéo, définitive)
export async function annuler(nom: string): Promise<{ ok: boolean; texte: string }[]> {
  if (execution?.en_cours) throw new Error('Des opérations sont en cours.');
  if (!nomValide(nom)) throw new Error('Séance invalide.');
  const rep = join(dossierAnalyses(), nom);
  const fichier = join(rep, ANNULATION);
  if (!existsSync(fichier)) throw new Error('Aucune publication à annuler.');
  const a: Annulation = JSON.parse(readFileSync(fichier, 'utf8'));
  const log = (m: string) => journal(rep, m);
  log(`===== Annulation de la publication de ${nom} : ${JSON.stringify(a)}`);
  const resultats: { ok: boolean; texte: string }[] = [];
  const faire = async (texte: string, f: () => Promise<string | void>) => {
    try {
      const plus = await f();
      resultats.push({ ok: true, texte: texte + (plus ? ` : ${plus}` : '') });
      log(`[annulation] ${texte} : fait${plus ? ` (${plus})` : ''}`);
    } catch (err) {
      resultats.push({ ok: false, texte: `${texte} : ${(err as Error).message || err}` });
      log(`[annulation] ${texte} : ÉCHEC : ${(err as Error).stack || err}`);
    }
  };
  let auth: Record<string, string> | null = null;
  const youtube = async () => (auth ??= await jetonYoutube());

  if (a.nouvelleVideo) await faire('Suppression de la nouvelle vidéo sur YouTube', async () => {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?id=${a.nouvelleVideo}`, { method: 'DELETE', headers: await youtube() });
    if (!r.ok && r.status !== 404) throw new Error(`${r.status} : ${await r.text()}`);
  });
  if (a.calendrierModifie) await faire('Lien précédent remis dans le calendrier', async () => {
    if (!a.ancienLien) throw new Error('la séance n’avait aucun lien : à retirer à la main');
    await ssh('php www/analyse_musicale/api/_video_zoom.php', JSON.stringify({ jour: a.jour, youtube: a.ancienLien, compositeur: a.compositeur, oeuvre: a.oeuvre }));
    return a.ancienLien + (a.ancienSupprime ? ' (vidéo supprimée de YouTube)' : '');
  });
  if (a.description) await faire('Ancienne description remise sur la vidéo actuelle', async () => {
    const snippet: Record<string, unknown> = {};
    for (const k of ['title', 'categoryId', 'tags', 'defaultLanguage', 'description']) if (k in a.description!.snippet) snippet[k] = a.description!.snippet[k];
    const r = await fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet', {
      method: 'PUT', headers: { ...(await youtube()), 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ id: a.description!.id, snippet }),
    });
    if (!r.ok) throw new Error(`${r.status} : ${await r.text()}`);
  });
  if (a.pdf) await faire(a.pdf.existait ? 'Ancienne version du PDF remise sur le serveur' : 'PDF retiré du serveur', async () => {
    const distant = `${DISTANT}/${a.pdf!.nom}`;
    await ssh(a.pdf!.existait ? `mv -f ${quote(distant + '.avant-publication')} ${quote(distant)}` : `rm -f ${quote(distant)}`);
  });
  await faire(a.ficheAvant ? 'Fiche de publication précédente remise' : 'Fiche de publication retirée', async () => {
    if (a.ficheAvant) writeFileSync(join(rep, MARQUE), a.ficheAvant); else rmSync(join(rep, MARQUE), { force: true });
  });
  if (resultats.every((r) => r.ok)) rmSync(fichier, { force: true });
  log(`Annulation terminée : ${resultats.filter((r) => !r.ok).length} échec(s).`);
  return resultats;
}
