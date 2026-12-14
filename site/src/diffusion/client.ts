// Section locale « Diffusion » : interface (messages, lieux, diffusion, envois).
import { corpsComplet, rendreHtml, genererCode, SUJETS, SIX_MOIS, UN_AN, type Format, type Lien } from './format.ts';

type Message = { id: number; titre: string; corps: string; sujets: string; signature: string; liens: string; placement: 'fin' | 'signature' | 'texte' };
type Lieu = { id: number; nom: string; type: string; format: Format; inscription: string; url_regles: string; regles: string; notes: string; pseudo: string; code: string; code_le: string | null; url_presentation: string; inscrit_le: string | null; presente: number; presentation_impossible: number; sans_inscription: number };
type Emplacement = { id: number; lieu_id: number; sujet: string; section: string; url: string };
type Participation = { titre: string; resume: string; url: string };
type Envoi = { id: number; message_id: number | null; lieu_id: number | null; titre: string; lieu: string; section: string; pseudo: string; url: string; le: string };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (t: string) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dateFr = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

let data: { messages: Message[]; liens: Lien[]; lieux: Lieu[]; emplacements: Emplacement[]; envois: Envoi[]; participations: (Participation & { lieu_id: number })[] };
let choisi: number | null = null;          // message choisi
let diffusion: { message_id: number; lieu_id: number } | null = null;

async function api(action: string, corps?: unknown) {
  const r = await fetch(`/diffusion/api/${action}`, corps === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.erreur ?? 'Erreur');
  return j;
}

async function charger() {
  data = await api('etat');
  if (choisi && !data.messages.some((m) => m.id === choisi)) choisi = null;
  afficherMessages(); afficherLieux(); afficherEnvois();
}

// ---------- Copie d'un message : titre, puis message (format de l'aperçu), en deux copies séparées ----------
const PICTO_EDITER = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';
const PICTO_SUPPRIMER = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';
const PICTO_COPIE = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z"/></svg>';
function copierMessage(m: { titre: string; corps: string; signature: string; placement: 'fin' | 'signature' | 'texte'; liens: number[] }) {
  const format = ($('formatApercu') as HTMLSelectElement).value as Format;
  const liens = data.liens.filter((l) => m.liens.includes(l.id));
  api('copier', { textes: [m.titre, corpsComplet({ corps: m.corps, signature: m.signature, placement: m.placement, liens }, format)] });
}

// ---------- Listes ----------
function afficherMessages() {
  const ul = $('messages');
  ul.innerHTML = data.messages.length ? data.messages.map((m) => `<li data-id="${m.id}" class="${m.id === choisi ? 'choisie' : ''}"><span>${esc(m.titre)}</span><span class="pictos"><button type="button" class="picto editer" title="Éditer le message">${PICTO_EDITER}</button><button type="button" class="picto-copie" title="Titre et message dans le presse-papier">${PICTO_COPIE}</button><button type="button" class="picto supprimer" title="Supprimer le message">${PICTO_SUPPRIMER}</button></span><span class="sous">${m.sujets.split(',').filter(Boolean).map((s) => SUJETS[s]).join(', ') || 'sans sujet'} · ${m.signature === 'phil' ? 'Philippe Perret (CAMI)' : m.signature === 'aucune' ? 'sans signature' : 'La CAMI'}</span></li>`).join('')
    : '<li class="vide">Aucun message</li>';
}

function dernierEnvoi(lieuId: number, messageId: number | null) {
  return data.envois.find((e) => e.lieu_id === lieuId && (messageId === null || e.message_id === messageId)) ?? null;
}

// Filtre de la liste des lieux (exclusif) : seuls les lieux ayant TOUS les états cochés s'affichent ; rien de coché = tous les lieux.
const FILTRES: Record<string, string> = { inscrit: 'Inscrit', presente: 'Présenté', annonce: 'Annoncé', participe: 'Participé' };
let filtre: string[] = JSON.parse(localStorage.getItem('diffusion.filtre') ?? 'null') ?? [];
function etatsLieu(l: Lieu) {
  const e: string[] = [];
  if (l.pseudo && l.code) e.push('inscrit');
  if (l.presente) e.push('presente');
  if (data.envois.some((x) => x.lieu_id === l.id)) e.push('annonce');
  if (data.participations.filter((p) => p.lieu_id === l.id).length >= 2) e.push('participe');
  return e;
}
function afficherFiltre() {
  const etats = data.lieux.map(etatsLieu);
  $('filtreMenu').innerHTML = Object.entries(FILTRES).map(([k, t]) => `<div data-f="${k}"><span class="coche">${filtre.includes(k) ? '✓' : ''}</span><span>${t}</span><span class="n">${etats.filter((e) => e.includes(k)).length}</span></div>`).join('');
  $('filtreLibelle').textContent = `Afficher : ${filtre.length} sur ${Object.keys(FILTRES).length}`;
}
$('filtreBouton').addEventListener('click', (ev) => { ev.stopPropagation(); $('filtreMenu').hidden = !$('filtreMenu').hidden; });
$('filtreMenu').addEventListener('click', (ev) => {
  ev.stopPropagation();
  const f = ((ev.target as HTMLElement).closest('[data-f]') as HTMLElement | null)?.dataset.f;
  if (!f) return;
  filtre = filtre.includes(f) ? filtre.filter((x) => x !== f) : [...filtre, f];
  localStorage.setItem('diffusion.filtre', JSON.stringify(filtre));
  afficherLieux();
});
document.addEventListener('click', () => { $('filtreMenu').hidden = true; });

function afficherLieux() {
  afficherFiltre();
  const ul = $('lieux');
  const lieux = data.lieux.filter((l) => { const e = etatsLieu(l); return filtre.every((x) => e.includes(x)); });
  ul.innerHTML = lieux.length ? lieux.map((l) => {
    const env = dernierEnvoi(l.id, choisi);
    const aEmpl = data.emplacements.some((e) => e.lieu_id === l.id && e.url);
    const recent = env && Date.now() - new Date(env.le).getTime() < SIX_MOIS;
    const sans = Boolean(l.sans_inscription);
    const inscrit = sans || Boolean(l.pseudo && l.code);
    const possible = choisi !== null && aEmpl && !recent;
    const sections = data.emplacements.filter((e) => e.lieu_id === l.id).map((e) => e.section).filter(Boolean);
    // Lieux où le message choisi a été diffusé : même fond que le message choisi (issue #49)
    const diffuseIci = choisi !== null && data.envois.some((e) => e.message_id === choisi && e.lieu_id === l.id);
    return `<li data-id="${l.id}"${diffuseIci ? ' class="choisie"' : ''}><span>${esc(l.nom)} <span class="sous">— ${esc(sections[0] ?? 'aucun emplacement')}${sections.length > 1 ? ` (+${sections.length - 1})` : ''}</span></span>`
      + `<span class="sous">${esc(TYPES[l.type] ?? l.type)} · ${!inscrit ? '<span class="non-inscrit">non inscrit</span>'
        : !sans && !l.presente && !l.presentation_impossible ? `inscrit le ${dateFr(l.inscrit_le)} · <span class="non-inscrit">non présenté</span>`
        : `dernier envoi${choisi ? ' de ce message' : ''} : ${dateFr(env?.le ?? null)}`}</span>`
      + (inscrit
        ? `<button type="button" class="bouton petit diffuser"${possible ? '' : ' aria-disabled="true"'} title="${choisi === null ? 'Choisir d’abord un message' : recent ? 'Déjà diffusé il y a moins de 6 mois' : !aEmpl ? 'Aucun emplacement avec URL' : ''}">Diffuser</button></li>`
        : `<button type="button" class="bouton petit inscrire" title="Ouvre la fiche du lieu">S’inscrire</button></li>`);
  }).join('') : '<li class="vide">Aucun lieu</li>';
}
const TYPES: Record<string, string> = { forum: 'Forum', agenda: 'Agenda', annonces: 'Petites annonces', discord: 'Discord', social: 'Réseau social' };

function afficherEnvois() {
  $('envois').innerHTML = data.envois.length ? data.envois.map((e) => {
    const lieu = e.lieu_id !== null && data.lieux.some((l) => l.id === e.lieu_id) ? `<a href="#" class="lieu" data-lieu="${e.lieu_id}">${esc(e.lieu)}</a>` : esc(e.lieu);
    const voir = e.url ? `<a href="#" class="voir" data-url="${esc(e.url)}">Voir</a> · <a href="#" class="sous" data-lien="${e.id}">Modifier</a>` : `<a href="#" data-lien="${e.id}">Ajouter le lien</a>`;
    return `<tr><td class="supprimer"><button type="button" class="lien-supprimer" data-envoi="${e.id}">Supprimer</button></td><td class="date">${dateFr(e.le)}</td><td>${lieu}${e.section ? ` <span class="sous">— ${esc(e.section)}</span>` : ''}</td><td>${esc(e.titre)}</td><td>${esc(e.pseudo)}</td><td class="voir">${voir}</td></tr>`;
  }).join('')
    : '<tr><td class="vide" colspan="6">Aucun envoi</td></tr>';
}
$('envois').addEventListener('click', (ev) => {
  const bSupp = (ev.target as HTMLElement).closest('button.lien-supprimer') as HTMLElement | null;
  if (bSupp) {
    const e = data.envois.find((x) => x.id === Number(bSupp.dataset.envoi))!;
    envoiASupprimer = e.id;
    $('dlgEnvoiDate').textContent = dateFr(e.le);
    $('dlgEnvoiLieu').textContent = e.lieu + (e.section ? ` — ${e.section}` : '');
    return dlgEnvoi.showModal();
  }
  const a = (ev.target as HTMLElement).closest('a') as HTMLAnchorElement | null;
  if (!a) return;
  ev.preventDefault();
  if (a.dataset.lien) return ouvrirLienEnvoi(Number(a.dataset.lien), a);
  if (a.dataset.url) return void api('ouvrir', { url: a.dataset.url });
  const l = data.lieux.find((x) => x.id === Number(a.dataset.lieu));
  if (l) siQuitterLieu(() => ouvrirLieu(l));
});

// Lien de l'annonce ajouté après coup : petite fenêtre modale juste au-dessus du lien cliqué
let envoiLien: number | null = null;
const dlgLien = $<HTMLDialogElement>('dlgLienEnvoi');
dlgLien.addEventListener('cancel', (ev) => ev.preventDefault());
function ouvrirLienEnvoi(id: number, a: HTMLElement) {
  const e = data.envois.find((x) => x.id === id)!;
  envoiLien = id;
  $('dlgLienLieu').textContent = e.lieu + (e.section ? ` — ${e.section}` : '');
  const champ = $<HTMLInputElement>('dlgLienUrl');
  champ.value = e.url;
  dlgLien.showModal();
  const r = a.getBoundingClientRect(), d = dlgLien.getBoundingClientRect();
  dlgLien.style.left = `${Math.max(8, Math.min(r.right - d.width, innerWidth - d.width - 8))}px`;
  dlgLien.style.top = `${Math.max(8, r.top - d.height - 6)}px`;
  champ.focus(); champ.select();
}
$('lienAnnuler').addEventListener('click', () => { envoiLien = null; dlgLien.close(); });
async function enregistrerLienEnvoi() {
  const id = envoiLien; envoiLien = null;
  dlgLien.close();
  if (id === null) return;
  await api('lien-envoi', { id, url: $<HTMLInputElement>('dlgLienUrl').value });
  await charger();
}
$('lienEnregistrer').addEventListener('click', enregistrerLienEnvoi);
$('dlgLienUrl').addEventListener('keydown', (ev) => { if ((ev as KeyboardEvent).key === 'Enter') { ev.preventDefault(); enregistrerLienEnvoi(); } });

// Suppression d'un envoi (dépôt échoué) : confirmation (fenêtre modale)
let envoiASupprimer: number | null = null;
const dlgEnvoi = $<HTMLDialogElement>('dlgSupprimerEnvoi');
dlgEnvoi.addEventListener('cancel', (ev) => ev.preventDefault());
$('envoiAnnuler').addEventListener('click', () => { envoiASupprimer = null; dlgEnvoi.close(); });
$('envoiConfirmer').addEventListener('click', async () => {
  const id = envoiASupprimer; envoiASupprimer = null;
  dlgEnvoi.close();
  if (id === null) return;
  await api('supprimer-envoi', { id });
  await charger();
});

function fermerPanneaux() { for (const id of ['panDiffusion', 'formMessage', 'formLieu']) $(id).hidden = true; diffusion = null; }

$('messages').addEventListener('click', (ev) => {
  const li = (ev.target as HTMLElement).closest('li[data-id]') as HTMLElement | null;
  if (!li) return;
  if ((ev.target as HTMLElement).closest('button.picto-copie')) {
    const m = data.messages.find((x) => x.id === Number(li.dataset.id))!;
    return copierMessage({ titre: m.titre, corps: m.corps, signature: m.signature, placement: m.placement, liens: JSON.parse(m.liens || '[]') });
  }
  const id = Number(li.dataset.id);
  if ((ev.target as HTMLElement).closest('button.supprimer')) {
    aSupprimer = id;
    $('dlgSupprimerTitre').textContent = data.messages.find((m) => m.id === id)!.titre;
    return dlgSupprimer.showModal();
  }
  const editer = !!(ev.target as HTMLElement).closest('button.editer');
  // Clic sur le message : simple choix (pour le diffuser) ; crayon : édition (le formulaire s'ouvre et la page y défile)
  siQuitterLieu(() => {
    choisi = id;
    afficherMessages(); afficherLieux();
    if (editer) ouvrirMessage(data.messages.find((m) => m.id === choisi)!);
    else if (!fm.hidden && messageEdite !== id) fm.hidden = true;
  });
});
// Suppression depuis le listing : confirmation (fenêtre modale)
let aSupprimer: number | null = null;
const dlgSupprimer = $<HTMLDialogElement>('dlgSupprimerMessage');
dlgSupprimer.addEventListener('cancel', (ev) => ev.preventDefault());
$('supprimerAnnuler').addEventListener('click', () => { aSupprimer = null; dlgSupprimer.close(); });
$('supprimerConfirmer').addEventListener('click', async () => {
  const id = aSupprimer; aSupprimer = null;
  dlgSupprimer.close();
  if (id === null) return;
  await api('supprimer-message', { id });
  if (choisi === id) choisi = null;
  if (messageEdite === id) fm.hidden = true;
  await charger();
});
$('lieux').addEventListener('click', async (ev) => {
  const cible = ev.target as HTMLElement;
  const li = cible.closest('li[data-id]') as HTMLElement | null;
  if (!li) return;
  const id = Number(li.dataset.id);
  // Bouton « Diffuser » : jamais l'ouverture du lieu, même inactif
  const bDiff = cible.closest('button.diffuser');
  if (bDiff) return bDiff.getAttribute('aria-disabled') ? undefined : siQuitterLieu(() => diffuser(id));
  siQuitterLieu(() => ouvrirLieu(data.lieux.find((l) => l.id === id)!));
});
$('nouveauMessage').addEventListener('click', () => siQuitterLieu(() => { choisi = null; afficherMessages(); afficherLieux(); ouvrirMessage(null); }));
$('nouveauLieu').addEventListener('click', () => siQuitterLieu(() => ouvrirLieu(null)));

// ---------- Diffusion ----------
async function diffuser(lieuId: number) {
  if (choisi === null) return;
  const l = data.lieux.find((x) => x.id === lieuId)!;
  fermerPanneaux();
  diffusion = { message_id: choisi, lieu_id: lieuId };
  const r = await api('diffuser', diffusion);
  const e: Emplacement | null = r.emplacement;
  $('diffMessage').textContent = data.messages.find((m) => m.id === choisi)?.titre ?? '';
  $('diffLieu').textContent = `${l.nom}${e?.section ? ` — ${e.section}` : ''}`;
  $('diffEmplacement').innerHTML = e?.url ? `<a href="${esc(e.url)}" class="ouvrir">${esc(e.url)}</a>` : '—';
  $('diffPseudo').textContent = l.pseudo || '—';
  $('diffCode').textContent = l.code ? '••••••••••••' : '—';
  $<HTMLInputElement>('diffUrl').value = '';
  $('panDiffusion').hidden = false;
  montrer($('panDiffusion'));
}
$('panDiffusion').addEventListener('click', (ev) => {
  const a = (ev.target as HTMLElement).closest('a.ouvrir') as HTMLAnchorElement | null;
  if (a) { ev.preventDefault(); api('ouvrir', { url: a.getAttribute('href') }); }
});
$('diffCopier').addEventListener('click', () => diffusion && api('copier-identifiants', { lieu_id: diffusion.lieu_id }));
$('diffAbandon').addEventListener('click', fermerPanneaux);
// Œil : la fiche du message ou du lieu s'ouvre sous le panneau, qui reste ouvert
$('diffVoirMessage').addEventListener('click', () => {
  const m = diffusion && data.messages.find((x) => x.id === diffusion!.message_id);
  if (m) siQuitterLieu(() => ouvrirMessage(m, true));
});
$('diffVoirLieu').addEventListener('click', () => {
  const l = diffusion && data.lieux.find((x) => x.id === diffusion!.lieu_id);
  if (l) siQuitterLieu(() => ouvrirLieu(l, true));
});
$('diffFait').addEventListener('click', async () => {
  if (!diffusion) return;
  await api('diffuse', { ...diffusion, url: $<HTMLInputElement>('diffUrl').value.trim() });
  fermerPanneaux();
  await charger();
});

// Inscription : page d'inscription du lieu (sinon son premier emplacement) ouverte dans Safari.
// Fiche du lieu ouverte, code secret créé (s'il manque) dans le champ, adresse puis code dans le presse-papier,
// curseur dans le champ « Pseudo ».
const EMAIL_INSCRIPTION = 'philippe.perret@analyse-musicale.fr';
function inscrire(l: Lieu) {
  if (lieuEdite?.id !== l.id || fl.hidden) ouvrirLieu(l);
  const url = (fl.elements.namedItem('inscription') as HTMLInputElement).value.trim() || data.emplacements.find((e) => e.lieu_id === l.id && e.url)?.url;
  if (url) api('ouvrir', { url });
  const champCode = fl.elements.namedItem('code') as HTMLInputElement;
  if (!champCode.value.trim()) champCode.value = genererCode();
  api('copier', { textes: [EMAIL_INSCRIPTION, champCode.value] });
  etatInscription();
  const conf = $('confInscription');
  conf.textContent = `Adresse ${EMAIL_INSCRIPTION} et code secret mis dans le presse-papier. Merci de préciser ici le pseudo.`;
  conf.hidden = false;
  setTimeout(() => (fl.elements.namedItem('pseudo') as HTMLInputElement).focus(), 450);
}

// ---------- Message ----------
const fm = $<HTMLFormElement>('formMessage');
let messageEdite: number | null = null;

function ouvrirMessage(m: Message | null, garderDiffusion = false) {
  if (garderDiffusion) { fm.hidden = true; $('formLieu').hidden = true; } else fermerPanneaux();
  messageEdite = m?.id ?? null;
  $('titreFormMessage').textContent = m ? 'MESSAGE' : 'NOUVEAU MESSAGE';
  (fm.elements.namedItem('titre') as HTMLInputElement).value = m?.titre ?? '';
  (fm.elements.namedItem('corps') as HTMLTextAreaElement).value = m?.corps ?? '';
  const sujets = (m?.sujets ?? '').split(',');
  fm.querySelectorAll<HTMLInputElement>('input[name=sujets]').forEach((c) => { c.checked = sujets.includes(c.value); });
  (fm.elements.namedItem('signature') as HTMLSelectElement).value = m?.signature ?? 'cami';
  fm.querySelectorAll<HTMLInputElement>('input[name=placement]').forEach((r) => { r.checked = r.value === (m?.placement ?? 'fin'); });
  const ids: number[] = m ? JSON.parse(m.liens || '[]') : [];
  $('liensMessage').innerHTML = data.liens.map((l) => `<tr><td class="case"><input type="checkbox" name="liens" value="${l.id}" ${ids.includes(l.id) ? 'checked' : ''}></td><td>${esc(l.nom)}</td><td class="url">${esc(l.url)}</td></tr>`).join('');
  $('suppMessage').hidden = !m;
  $('suppMessage').querySelector('.bascule')!.classList.remove('confirmation');
  messageErreur(fm, '');
  fm.hidden = false;
  apercu();
  montrer(fm, 'titre');
}

function lireMessage() {
  const v = (n: string) => (fm.elements.namedItem(n) as HTMLInputElement).value;
  return {
    id: messageEdite,
    titre: v('titre'), corps: v('corps'), signature: v('signature'),
    sujets: [...fm.querySelectorAll<HTMLInputElement>('input[name=sujets]:checked')].map((c) => c.value),
    liens: [...fm.querySelectorAll<HTMLInputElement>('input[name=liens]:checked')].map((c) => Number(c.value)),
    placement: (fm.querySelector<HTMLInputElement>('input[name=placement]:checked')?.value ?? 'fin') as 'fin' | 'signature' | 'texte',
  };
}

function apercu() {
  const m = lireMessage();
  const format = ($('formatApercu') as HTMLSelectElement).value as Format;
  const liens = data.liens.filter((l) => m.liens.includes(l.id));
  const corps = corpsComplet({ corps: m.corps, signature: m.signature, placement: m.placement, liens }, format);
  $('apercu').innerHTML = `${m.titre.trim() ? `<p class="t">${esc(m.titre)}</p>` : ''}${rendreHtml(corps, format)}`;
}
$('copierMessageForm').addEventListener('click', () => copierMessage(lireMessage()));
fm.addEventListener('input', apercu);
fm.addEventListener('change', apercu);
$('formatApercu').addEventListener('change', apercu);

fm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    choisi = (await api('message', lireMessage())).id;
    fm.hidden = true;
    await charger();
  } catch (e) { messageErreur(fm, (e as Error).message); }
});
fm.querySelector('.annuler')!.addEventListener('click', () => { fm.hidden = true; });
basculeSuppression($('suppMessage'), async () => {
  await api('supprimer-message', { id: messageEdite });
  choisi = null; fm.hidden = true; await charger();
});

// ---------- Lieu ----------
const fl = $<HTMLFormElement>('formLieu');
let lieuEdite: Lieu | null = null;

function ligneEmplacement(e?: Partial<Emplacement>) {
  const tr = document.createElement('tr');
  const options = Object.entries({ tous: 'Tous sujets', ...SUJETS }).map(([v, t]) => `<option value="${v}" ${v === (e?.sujet ?? 'tous') ? 'selected' : ''}>${t}</option>`).join('');
  tr.innerHTML = `<td><select class="e-sujet">${options}</select></td><td><input type="text" class="e-section" value="${esc(e?.section ?? '')}"></td><td><input type="text" class="e-url" value="${esc(e?.url ?? '')}" placeholder="https://…"></td><td class="case"><button type="button" class="retirer" title="Retirer cet emplacement">✕</button></td>`;
  $('emplacements').append(tr);
}
$('emplacements').addEventListener('click', (ev) => {
  if ((ev.target as HTMLElement).closest('.retirer')) (ev.target as HTMLElement).closest('tr')!.remove();
});
$('ajoutEmplacement').addEventListener('click', () => ligneEmplacement());

function etatCode() {
  const le = lieuEdite?.code_le ?? null;
  const vieux = le && Date.now() - new Date(le).getTime() > UN_AN;
  $('alerteCode').hidden = !vieux;
  $('alerteCode').textContent = vieux ? `Code mis à jour le ${dateFr(le)} : plus d’un an, à renouveler.` : '';
  $('codeLe').textContent = le && !vieux ? `Code mis à jour le ${dateFr(le)}.` : '';
}

function ouvrirLieu(l: Lieu | null, garderDiffusion = false) {
  if (garderDiffusion) { fm.hidden = true; fl.hidden = true; } else fermerPanneaux();
  lieuEdite = l;
  $('titreFormLieu').textContent = l ? 'LIEU' : 'NOUVEAU LIEU';
  for (const n of ['presente', 'presentation_impossible', 'sans_inscription'] as const) (fl.elements.namedItem(n) as HTMLInputElement).checked = Boolean(l?.[n]);
  for (const n of ['nom', 'inscription', 'url_presentation', 'pseudo', 'code', 'url_regles', 'regles', 'notes'] as const) (fl.elements.namedItem(n) as HTMLInputElement).value = l?.[n] ?? '';
  const presentation = fl.elements.namedItem('url_presentation') as HTMLInputElement;
  if (!presentation.value && l?.inscription) { try { presentation.value = new URL(l.inscription).origin + '/'; } catch { /* adresse invalide */ } }
  (fl.elements.namedItem('type') as HTMLSelectElement).value = l?.type ?? 'forum';
  (fl.elements.namedItem('format') as HTMLSelectElement).value = l?.format ?? 'bbcode';
  $('emplacements').innerHTML = '';
  const empl = l ? data.emplacements.filter((e) => e.lieu_id === l.id) : [];
  (empl.length ? empl : [undefined]).forEach((e) => ligneEmplacement(e));
  $('nouveauCode').hidden = false; $('confirmerCode').hidden = true;
  etatCode();
  etatInscription();
  $('confInscription').hidden = true;
  participations = l ? data.participations.filter((p) => p.lieu_id === l.id).map(({ titre, resume, url }) => ({ titre, resume, url })) : [];
  afficherParticipations(participations.length - 1);
  $('suppLieu').hidden = !l;
  $('suppLieu').querySelector('.bascule')!.classList.remove('confirmation');
  messageErreur(fl, '');
  fl.hidden = false;
  instantaneLieu = etatLieu();
  majEnregistrer();
  montrer(fl, 'nom');
}

// Bouton à trois états : « S'inscrire » (pseudo ou code manquant), « Se présenter » (inscrit, non présenté), rien (présenté).
// Case « Présenté sur le site » : seulement une fois inscrit.
function etatInscription() {
  const v = (n: string) => (fl.elements.namedItem(n) as HTMLInputElement).value.trim();
  const inscrit = Boolean(v('pseudo') && v('code'));
  const coche = (n: string) => (fl.elements.namedItem(n) as HTMLInputElement).checked;
  const presente = coche('presente') || coche('presentation_impossible');
  const sans = coche('sans_inscription');
  ($('cadreIdentifiants') as HTMLFieldSetElement).disabled = sans;
  const bouton = $<HTMLButtonElement>('lienInscription');
  bouton.dataset.action = inscrit ? 'presenter' : 'inscrire';
  bouton.textContent = inscrit ? 'Se présenter' : 'S’inscrire';
  bouton.title = inscrit ? (v('url_presentation') ? 'Ouvre le fil des présentations dans Safari' : 'Page de présentation inconnue (champ « Présentation »)') : 'Ouvre la page d’inscription dans Safari';
  bouton.disabled = inscrit && !v('url_presentation');
  bouton.classList.toggle('invisible', inscrit && presente);
  $('casesPresentation').classList.toggle('invisible', !inscrit);
  majEnregistrer();
  // Un seul champ selon l'étape : « Inscription » (pas inscrit), « Présentation » (inscrit), plus rien (présenté).
  const champInscription = fl.elements.namedItem('inscription') as HTMLInputElement;
  const champPresentation = fl.elements.namedItem('url_presentation') as HTMLInputElement;
  champInscription.hidden = inscrit;
  champPresentation.hidden = !inscrit;
  $('libEtape').textContent = inscrit ? 'Présentation' : 'Inscription';
  for (const el of [$('libEtape'), champPresentation]) el.classList.toggle('invisible', inscrit && presente);
  for (const el of [$('libEtape'), champInscription, champPresentation]) if (sans) el.classList.add('invisible');
}
for (const n of ['pseudo', 'code', 'url_presentation', 'presente']) fl.elements.namedItem(n)!.addEventListener('input', etatInscription);
// « Présenté sur le site » et « Présentation impossible » : l'une exclut l'autre
for (const [n, autre] of [['presente', 'presentation_impossible'], ['presentation_impossible', 'presente']]) {
  fl.elements.namedItem(n)!.addEventListener('change', () => {
    if ((fl.elements.namedItem(n) as HTMLInputElement).checked) (fl.elements.namedItem(autre) as HTMLInputElement).checked = false;
    etatInscription();
  });
}
fl.elements.namedItem('sans_inscription')!.addEventListener('change', etatInscription);
$('lienInscription').addEventListener('click', () => {
  if ($('lienInscription').dataset.action === 'presenter') {
    const url = (fl.elements.namedItem('url_presentation') as HTMLInputElement).value.trim();
    if (url) api('ouvrir', { url });
    return;
  }
  inscrire(lieuEdite ?? ({ id: 0, inscription: '' } as Lieu));
});

// Accueil du forum : site de la page d'inscription, sinon de la première page de dépôt.
function accueilForum(): string {
  const urls = [(fl.elements.namedItem('inscription') as HTMLInputElement).value, ...[...$('emplacements').querySelectorAll<HTMLInputElement>('.e-url')].map((i) => i.value)];
  for (const u of urls) { try { return new URL(u.trim()).origin + '/'; } catch { /* suivante */ } }
  return '';
}
$('ouvrirForum').addEventListener('click', () => { const url = accueilForum(); if (url) api('ouvrir', { url }); });

$('nouveauCode').addEventListener('click', () => {
  $('nouveauCode').hidden = true; $('confirmerCode').hidden = false;
  $('alerteCode').hidden = false;
  $('alerteCode').textContent = 'Voulez-vous vraiment générer un nouveau code ? L’ancien sera perdu, le nouveau doit être enregistré sur le site.';
});
$('confirmerCode').addEventListener('click', () => {
  (fl.elements.namedItem('code') as HTMLInputElement).value = genererCode();
  $('nouveauCode').hidden = false; $('confirmerCode').hidden = true;
  $('alerteCode').hidden = false;
  $('alerteCode').textContent = 'Nouveau code : à enregistrer ici (Enregistrer) ET sur le site du lieu.';
});
$('copierIdentifiants').addEventListener('click', () => {
  const v = (n: string) => (fl.elements.namedItem(n) as HTMLInputElement).value;
  api('copier', { textes: [v('pseudo'), v('code')] });
});

// Participations (messages laissés sur le lieu, hors annonces) : enregistrées avec le lieu.
let participations: Participation[] = [];
function afficherParticipations(index: number, formulaire = false) {
  const menu = $<HTMLSelectElement>('partMenu');
  menu.innerHTML = participations.map((p, i) => `<option value="${i}">${esc(p.titre)}</option>`).join('');
  const vide = !participations.length;
  $('partAffichage').hidden = formulaire || vide;
  $('partFormulaire').hidden = !formulaire;
  $('partPiedAffichage').hidden = formulaire || vide;
  $('partSupprimer').hidden = false; $('partConfirmer').hidden = true;
  $('partPlus').hidden = formulaire;
  $('partAnnuler').hidden = $('partOk').hidden = !formulaire;
  if (formulaire) {
    for (const id of ['partTitre', 'partResumeChamp', 'partUrl']) $<HTMLInputElement>(id).value = '';
    $('partTitre').focus();
  } else if (!vide) {
    menu.value = String(Math.max(0, index));
    detailParticipation();
  }
}
function detailParticipation() {
  const p = participations[Number($<HTMLSelectElement>('partMenu').value)];
  if (!p) return;
  $('partResume').textContent = p.resume;
  $('partResume').hidden = !p.resume;
  const a = $<HTMLAnchorElement>('partLien');
  a.textContent = p.url; a.href = p.url; a.hidden = !p.url;
}
$('partMenu').addEventListener('change', () => { $('partSupprimer').hidden = false; $('partConfirmer').hidden = true; detailParticipation(); });
$('partPlus').addEventListener('click', () => afficherParticipations(0, true));
$('partAnnuler').addEventListener('click', () => afficherParticipations(participations.length - 1));
$('partOk').addEventListener('click', () => {
  const v = (id: string) => $<HTMLInputElement>(id).value.trim();
  if (!v('partTitre')) { $('partTitre').focus(); return; }
  participations.push({ titre: v('partTitre'), resume: v('partResumeChamp'), url: v('partUrl') });
  afficherParticipations(participations.length - 1);
});
$('partSupprimer').addEventListener('click', () => { $('partSupprimer').hidden = true; $('partConfirmer').hidden = false; });
$('partConfirmer').addEventListener('click', () => {
  const i = Number($<HTMLSelectElement>('partMenu').value);
  participations.splice(i, 1);
  afficherParticipations(Math.min(i, participations.length - 1));
});

// Données de la fiche (enregistrement et détection des modifications)
function etatLieu() {
  const v = (n: string) => (fl.elements.namedItem(n) as HTMLInputElement).value;
  const emplacements = [...$('emplacements').querySelectorAll('tr')].map((tr) => ({
    sujet: (tr.querySelector('.e-sujet') as HTMLSelectElement).value,
    section: (tr.querySelector('.e-section') as HTMLInputElement).value,
    url: (tr.querySelector('.e-url') as HTMLInputElement).value,
  }));
  return { id: lieuEdite?.id, nom: v('nom'), type: v('type'), format: v('format'), inscription: v('inscription'), url_presentation: v('url_presentation'), presente: (fl.elements.namedItem('presente') as HTMLInputElement).checked, presentation_impossible: (fl.elements.namedItem('presentation_impossible') as HTMLInputElement).checked, sans_inscription: (fl.elements.namedItem('sans_inscription') as HTMLInputElement).checked, pseudo: v('pseudo'), code: v('code'), url_regles: v('url_regles'), regles: v('regles'), notes: v('notes'), emplacements, participations: participations.map((p) => ({ ...p })) };
}
let instantaneLieu: ReturnType<typeof etatLieu> | null = null;
const lieuModifie = () => !fl.hidden && instantaneLieu !== null && JSON.stringify(etatLieu()) !== JSON.stringify(instantaneLieu);
function majEnregistrer() { $<HTMLButtonElement>('enregistrerLieu').disabled = !lieuModifie(); }
for (const t of ['input', 'change', 'click']) fl.addEventListener(t, () => setTimeout(majEnregistrer));

// Quitter la fiche modifiée : confirmation (fenêtre modale)
let suiteQuitter: (() => void) | null = null;
const dlgQuitter = $<HTMLDialogElement>('dlgQuitterLieu');
function siQuitterLieu(suite: () => void) {
  if (!lieuModifie()) return suite();
  suiteQuitter = suite;
  dlgQuitter.showModal();
}
dlgQuitter.addEventListener('cancel', (ev) => ev.preventDefault());
$('quitterAnnuler').addEventListener('click', () => { suiteQuitter = null; dlgQuitter.close(); });
$('quitterPerdre').addEventListener('click', () => {
  const suite = suiteQuitter; suiteQuitter = null;
  instantaneLieu = null;
  dlgQuitter.close();
  suite?.();
});
window.addEventListener('beforeunload', (ev) => { if (lieuModifie()) ev.preventDefault(); });

async function enregistrerLieu(): Promise<boolean> {
  try {
    await api('lieu', etatLieu());
    instantaneLieu = null;
    fl.hidden = true;
    await charger();
    return true;
  } catch (e) { messageErreur(fl, (e as Error).message); return false; }
}
fl.addEventListener('submit', (ev) => { ev.preventDefault(); enregistrerLieu(); });
$('quitterEnregistrer').addEventListener('click', async () => {
  const suite = suiteQuitter; suiteQuitter = null;
  dlgQuitter.close();
  if (!fl.reportValidity()) return;
  if (await enregistrerLieu()) suite?.();
});
fl.querySelector('.annuler')!.addEventListener('click', () => siQuitterLieu(() => { fl.hidden = true; }));
basculeSuppression($('suppLieu'), async () => {
  await api('supprimer-lieu', { id: lieuEdite?.id });
  instantaneLieu = null;
  fl.hidden = true; await charger();
});

// ---------- Outils ----------
// Fait défiler la page jusqu'au panneau ouvert (haut du panneau en haut de la fenêtre), puis place le curseur
function montrer(panneau: HTMLElement, champ?: string) {
  requestAnimationFrame(() => {
    window.scrollTo({ top: panneau.getBoundingClientRect().top + window.scrollY - 12, behavior: 'smooth' });
    if (champ) setTimeout(() => ((panneau as HTMLFormElement).elements.namedItem(champ) as HTMLElement)?.focus({ preventScroll: true }), 400);
  });
}
function messageErreur(form: HTMLElement, texte: string) {
  const p = form.querySelector('p.message') as HTMLElement;
  p.textContent = texte; p.hidden = !texte;
}
// Suppression à l'écart, confirmée par un second clic (même emplacement)
function basculeSuppression(zone: HTMLElement, action: () => Promise<void>) {
  const bascule = zone.querySelector('.bascule')!;
  zone.querySelector('.lien-supprimer')!.addEventListener('click', () => bascule.classList.add('confirmation'));
  zone.querySelector('.confirmer')!.addEventListener('click', action);
}

// Ouverture directe : ?lieu=<id> ou ?message=<id|nouveau>
charger().then(() => {
  const q = new URLSearchParams(location.search);
  const lieu = data.lieux.find((l) => l.id === Number(q.get('lieu')));
  if (lieu) ouvrirLieu(lieu);
  const m = q.get('message');
  if (m === 'nouveau') ouvrirMessage(null);
  else if (m) { const msg = data.messages.find((x) => x.id === Number(m)); if (msg) { choisi = msg.id; afficherMessages(); afficherLieux(); ouvrirMessage(msg); } }
});
