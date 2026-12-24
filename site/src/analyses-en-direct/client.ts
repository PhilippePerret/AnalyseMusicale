// Section locale « Analyses en direct » : interface (éléments, tâches à cocher, lancement, suivi toutes les secondes).
import { ORDRE, TITRES, ETAPES, type IdTache, type Etat, type EtatTache } from './etapes.ts';

const API = '/analyses-en-direct/api/';
const $ = (id: string) => document.getElementById(id)!;

type Video = { nom: string; duree: number; valide: boolean; taille: number };
type Seance = {
  nom: string; jour: string; publication: string | null; annulable: boolean;
  videos: Video[]; pdfs: string[]; pdfsServeur: string[]; vignettes: string[];
  calendrier?: { youtube?: string; compositeur?: string; oeuvre?: string } | null;
  erreur?: string;
};
type Suivi = { nom: string; en_cours: boolean; taches: Partial<Record<IdTache, EtatTache>>; message: string; erreur: boolean } | null;

const COCHE: Record<Etat, string> = { attente: '✔', encours: '✔', fait: '✔', echec: '✘', ignoree: '✔' };

const hms = (s: number) => { s = Math.floor(s); return `${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const go = (o: number) => `${(o / 1e9).toFixed(1).replace('.', ',')} Go`;
const echap = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const base = (chemin: string) => chemin.split('/').pop()!;
const ok = (t: string) => `<span class="ok">✔</span> ${t}`;
const ko = (t: string) => `<span class="ko">✘</span> ${t}`;
const lien = (url: string) => `<a href="${echap(url)}" target="_blank">${echap(url)}</a>`;
const jourLong = (jour: string) => new Date(jour + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

let seance: Seance | null = null;
type Renonce = 'video' | 'pdf' | 'vignette';
const renonce = new Set<Renonce>();
let minuteur: number | undefined;
let tacheSuivie = '';

// Choix d'un fichier (menu si plusieurs)
function choix(nom: string, valeurs: string[], libelle: (v: string) => string = (v) => v): string {
  if (valeurs.length === 1) return `${ok(echap(libelle(valeurs[0])))}<input type="hidden" name="${nom}" value="${echap(valeurs[0])}">`;
  return `${ok(`${valeurs.length} fichiers, choisir :`)} <select name="${nom}">${valeurs.map((v) => `<option value="${echap(v)}">${echap(libelle(v))}</option>`).join('')}</select>`;
}
const valeur = (nom: string) => (document.querySelector(`#detail [name="${nom}"]`) as HTMLInputElement | null)?.value || '';

function selection() {
  const s = seance!;
  const video = s.videos.find((v) => v.nom === valeur('video') && v.valide);
  const pdf = valeur('pdf');
  const pdfServeur = valeur('pdfServeur');
  const vignette = valeur('vignette');
  const actuelle = s.calendrier?.youtube || '';
  return { video, pdf, pdfServeur, vignette, actuelle };
}

// Tâches : titre (avec le fichier en jeu), disponibilité
function taches() {
  const { video, pdf, vignette, actuelle } = selection();
  const avecVideo = !!video;
  const t: Record<IdTache, { titre: string; indispo?: string }> = {
    pdf: { titre: TITRES.pdf + (pdf ? ` (« ${echap(pdf)} »)` : ''), indispo: pdf ? undefined : 'Dépôt du PDF abandonné.' },
    youtube: { titre: TITRES.youtube, indispo: !avecVideo && !actuelle ? 'Aucune vidéo.' : undefined },
    video: { titre: TITRES.video + (video ? ` (« ${echap(video.nom)} », ${hms(video.duree)}, ${go(video.taille)})` : ''), indispo: video ? undefined : 'Dépôt de la vidéo abandonné.' },
    description: { titre: TITRES.description, indispo: avecVideo ? 'La nouvelle vidéo reçoit déjà la description.' : !actuelle ? 'La séance n’a aucune vidéo.' : undefined },
    vignette: { titre: TITRES.vignette + (vignette ? ` (« ${echap(base(vignette))} »)` : ''), indispo: !vignette ? 'Vignette abandonnée.' : !avecVideo && !actuelle ? 'Aucune vidéo où la poser.' : undefined },
    calendrier: { titre: TITRES.calendrier, indispo: avecVideo ? undefined : 'Seulement avec l’envoi d’une nouvelle vidéo.' },
    suppression: { titre: TITRES.suppression, indispo: !actuelle ? 'La séance n’a aucune vidéo.' : !avecVideo ? 'Seulement avec l’envoi d’une nouvelle vidéo.' : undefined },
    fiche: { titre: TITRES.fiche },
    studio: { titre: TITRES.studio, indispo: !avecVideo && !actuelle ? 'Aucune vidéo à ouvrir.' : undefined },
  };
  return t;
}

const texte = (x: string) => (/^https?:/.test(x) ? lien(x) : echap(x));

function afficherTaches(suivi?: Suivi) {
  const t = taches();
  const enCours = !!suivi?.en_cours;
  const ol = $('taches');
  ol.innerHTML = '';
  for (const id of ORDRE.filter((x) => x !== 'youtube')) {
    const d = t[id];
    const e = suivi?.taches[id];
    const etat: Etat = e ? e.etat : d.indispo ? 'ignoree' : 'attente';
    const li = document.createElement('li');
    li.className = `tache ${etat}`;
    li.dataset.id = id;
    li.innerHTML = `
      <div class="titre-tache"><span class="coche">${COCHE[etat]}</span><span class="libelle">${d.titre}</span></div>
      ${`<ul class="etapes">${ETAPES[id].map((libelle, i) => {
        const x = e?.etapes[i];
        const ex: Etat = x ? x.etat : etat;
        return `<li class="${ex}"><span class="coche">${COCHE[ex]}</span><span class="libelle">${libelle}${x?.detail ? ` : ${texte(x.detail)}` : ''}</span>
          ${x?.avancement !== undefined && ex === 'encours' ? `<div class="barre-avancement"><div style="width:${x.avancement}%"></div></div>` : ''}</li>`;
      }).join('')}</ul>`}
      ${e?.etat === 'echec' && e.detail ? `<p class="resultat">${texte(e.detail)}</p>` : ''}`;
    ol.append(li);
  }
  ($('lancer') as HTMLButtonElement).disabled = enCours || !pret();
  $('zoneAnnulation').hidden = enCours || !seance?.annulable;
}

const cochees = () => { const t = taches(); return ORDRE.filter((id) => !t[id].indispo); };

// « Publier » : chaque élément présent ou abandonné (case « Renoncer à… »), séance trouvée dans le calendrier
function pret() {
  const s = seance;
  if (!s || !s.calendrier) return false;
  const { video, pdf, vignette } = selection();
  if (!($('verifie') as HTMLInputElement).checked) return false;
  return (!!video || renonce.has('video')) && (!!pdf || renonce.has('pdf')) && (!!vignette || renonce.has('vignette')) && cochees().length > 0;
}

async function afficherSeance(nom: string, li: HTMLElement) {
  document.querySelectorAll('#seances li').forEach((x) => x.classList.toggle('choisie', x === li));
  $('detail').hidden = false;
  $('titreSeance').textContent = nom;
  $('confirmation').hidden = true;
  $('message').hidden = true;
  renonce.clear();
  ($('verifie') as HTMLInputElement).checked = false;
  document.querySelectorAll<HTMLInputElement>('[data-renonce]').forEach((c) => { c.checked = false; });
  ['elVideo', 'elPdf', 'elVignette', 'elActuelle', 'elCalendrier'].forEach((id) => ($(id).textContent = '…'));
  $('taches').innerHTML = '';
  const s: Seance = await fetch(`${API}seance?nom=${encodeURIComponent(nom)}`).then((r) => r.json());
  if (s.erreur) { $('elVideo').textContent = s.erreur; return; }
  seance = s;

  $('resultatsAnnulation').innerHTML = '';
  $('confirmationAnnulation').hidden = true;
  $('annulerPublication').hidden = false;
  $('publiee').hidden = !s.publication;
  $('publiee').textContent = s.publication ? `Déjà publiée — ${s.publication}` : '';

  const valides = s.videos.filter((v) => v.valide);
  $('elVideo').innerHTML = valides.length ? choix('video', valides.map((v) => v.nom), (n) => { const v = valides.find((x) => x.nom === n)!; return `${n} (${hms(v.duree)})`; })
    : ko('Aucune vidéo .mp4 de plus d’une heure.') + s.videos.map((v) => `<br><span class="sous">${echap(v.nom)} : ${v.duree ? hms(v.duree) : 'illisible (export en cours ?)'}</span>`).join('');
  $('elPdf').innerHTML = s.pdfs.length ? choix('pdf', s.pdfs)
    : ko('Aucun PDF.') + (s.pdfsServeur.length ? ` Reprendre un PDF déjà déposé : <select name="pdfServeur"><option value="">aucun</option>${s.pdfsServeur.map((p) => `<option>${echap(p)}</option>`).join('')}</select>` : '');
  $('elVignette').innerHTML = s.vignettes.length ? choix('vignette', s.vignettes, base) : ko('Aucune vignette.');
  $('elActuelle').innerHTML = s.calendrier === undefined ? ko('Calendrier en ligne injoignable.')
    : !s.calendrier ? ko(`Aucune séance le ${s.jour} dans le calendrier.`)
    : s.calendrier.youtube ? lien(s.calendrier.youtube) : 'aucune';
  $('elCalendrier').innerHTML = s.calendrier
    ? `« ${echap([s.calendrier.compositeur, s.calendrier.oeuvre].filter(Boolean).join(', ').replace(/\^([^^\s]+)\^/g, '$1'))} »`
    : ko('Séance introuvable dans le calendrier.');
  $('prepVideo').classList.toggle('pret', !!valides.length);
  $('prepPdf').classList.toggle('pret', !!s.pdfs.length);
  $('prepVignette').classList.toggle('pret', !!s.vignettes.length);
  const manque: Record<Renonce, boolean> = { video: !valides.length, pdf: !s.pdfs.length, vignette: !s.vignettes.length };
  document.querySelectorAll<HTMLInputElement>('[data-renonce]').forEach((c) => { c.parentElement!.hidden = !manque[c.dataset.renonce as Renonce]; });
  document.querySelectorAll('#detail select').forEach((x) => x.addEventListener('change', () => afficherTaches()));

  const r: Suivi = await fetch(`${API}suivi`).then((x) => x.json());
  if (r && r.nom === nom) suivre(r); else afficherTaches();
}

$('verifie').addEventListener('change', () => afficherTaches());

// Cases « Renoncer à… »
document.querySelectorAll<HTMLInputElement>('[data-renonce]').forEach((c) => c.addEventListener('change', () => {
  const r = c.dataset.renonce as Renonce;
  if (c.checked) renonce.add(r); else renonce.delete(r);
  afficherTaches();
}));

// Lancement
$('lancer').addEventListener('click', () => {
  const ids = cochees();
  const actuelle = seance?.calendrier?.youtube;
  $('texteConfirmation').innerHTML = `Publication de la séance du ${jourLong(seance!.jour)} : ${ids.length} tâche(s).`
    + (ids.includes('suppression') && actuelle ? `<br><b>La vidéo actuelle ${echap(actuelle)} sera remplacée par la nouvelle, puis supprimée de YouTube.</b>` : '');
  $('confirmation').hidden = false;
  $('lancer').hidden = true;
});
$('annuler').addEventListener('click', () => { $('confirmation').hidden = true; $('lancer').hidden = false; });
$('confirmer').addEventListener('click', async () => {
  $('confirmation').hidden = true;
  $('lancer').hidden = false;
  const { video, pdf, pdfServeur, vignette } = selection();
  const r = await fetch(`${API}lancer`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nom: seance!.nom, taches: cochees(), video: video?.nom, pdf, pdfServeur, vignette }),
  }).then((x) => x.json());
  if (r.erreur) { message(r.erreur, true); return; }
  suivre();
});

// Annulation de la publication
$('annulerPublication').addEventListener('click', () => { $('confirmationAnnulation').hidden = false; $('annulerPublication').hidden = true; });
$('garderPublication').addEventListener('click', () => { $('confirmationAnnulation').hidden = true; $('annulerPublication').hidden = false; });
$('confirmerAnnulation').addEventListener('click', async () => {
  $('confirmationAnnulation').hidden = true;
  $('resultatsAnnulation').innerHTML = '<li><span class="coche encours">✔</span> Annulation en cours…</li>';
  const r = await fetch(`${API}annuler`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nom: seance!.nom }) }).then((x) => x.json());
  if (r.erreur) { $('resultatsAnnulation').innerHTML = `<li class="echec"><span class="coche">✘</span> ${echap(r.erreur)}</li>`; return; }
  $('resultatsAnnulation').innerHTML = (r.resultats as { ok: boolean; texte: string }[])
    .map((x) => `<li class="${x.ok ? 'fait' : 'echec'}"><span class="coche">${x.ok ? '✔' : '✘'}</span> ${echap(x.texte)}</li>`).join('');
});

function message(texte: string, erreur = false) {
  $('message').hidden = false;
  $('message').textContent = texte;
  $('message').classList.toggle('erreur', erreur);
}

// Suivi (toutes les secondes pendant l'exécution)
async function suivre(r?: Suivi) {
  clearTimeout(minuteur);
  r = r ?? await fetch(`${API}suivi`).then((x) => x.json());
  if (!r || r.nom !== seance?.nom) return;
  if (!r.en_cours) seance.annulable = true;
  afficherTaches(r);
  // Défilement jusqu'à la tâche en cours (à chaque changement de tâche), puis jusqu'au message final
  const active = document.querySelector<HTMLElement>('#taches li.tache.encours');
  const cle = active?.dataset.id || (r.en_cours ? tacheSuivie : 'fin');
  if (cle !== tacheSuivie) {
    tacheSuivie = cle;
    (active ?? $('lancer').parentElement!).scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  message(r.message, r.erreur);
  if (r.en_cours) minuteur = window.setTimeout(() => suivre(), 1000);
}

async function charger() {
  const r = await fetch(`${API}seances`).then((x) => x.json());
  if (r.erreur) { $('erreurSeances').hidden = false; $('erreurSeances').textContent = r.erreur; return; }
  const ul = $('seances');
  ul.innerHTML = '';
  for (const nom of r.seances as string[]) {
    const li = document.createElement('li');
    li.textContent = nom;
    li.addEventListener('click', () => afficherSeance(nom, li));
    ul.append(li);
  }
  // Séance en cours de traitement, sinon la plus récente
  const nom = r.suivi?.nom && r.seances.includes(r.suivi.nom) ? r.suivi.nom : r.seances[0];
  const li = [...ul.querySelectorAll('li')].find((x) => x.textContent === nom) as HTMLElement | undefined;
  if (li) afficherSeance(nom, li);
}

charger();
