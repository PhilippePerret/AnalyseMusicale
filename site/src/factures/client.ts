// Section locale « Facturation cours » : interface (étapes Validation, Envoi, Confirmation).
const API = '/factures/api/';
const $ = (id: string) => document.getElementById(id)!;
const echap = (t: unknown) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

type Facture = { longid: string; montant: number; produite_le: string; envoyee_le: string | null; pdf: string | null };
type Eleve = {
  user_id: number; pseudo: string; email: string; cours: string[]; solo: number; binome: number; montant: number;
  client: { id: number; prenom: string; nom: string } | null; facture: Facture | null;
};
type Bilan = { mois: string; mois_fr: string; derniere: { mois_fr: string; nombre: number; produite_le: string } | null; eleves: Eleve[]; erreur?: string };

const ETAPES = ['Validation', 'Envoi', 'Confirmation'];
let bilan: Bilan | null = null;
let occupe = false;

const euros = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace('.', ',')} €`;
const jour = (debut: string) => new Date(debut.replace(' ', 'T')).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const quand = (d: string) => new Date(d.replace(' ', 'T')).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(':', ' h ');
const nom = (e: Eleve) => (e.client ? ` <span class="sous">— ${echap(`${e.client.prenom} ${e.client.nom}`)}</span>` : '');
const types = (e: Eleve) => [e.solo && `${e.solo} × solo`, e.binome && `${e.binome} × binôme`].filter(Boolean).join(', ');
const pdf = (f: Facture) => (f.pdf ? `<a href="${API}pdf?f=${encodeURIComponent(f.pdf)}" target="_blank">Facture ${echap(f.longid)} (PDF)</a>` : `Facture ${echap(f.longid)}`);

function erreur(t: string | null) { $('erreur').hidden = !t; $('erreur').textContent = t ?? ''; }
function message(t: string | null, classe = 'ok') { const m = $('message'); m.hidden = !t; m.className = classe; m.textContent = t ?? ''; }

async function appel(action: string, donnees?: unknown): Promise<any> {
  const r = await fetch(API + action, donnees === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(donnees) });
  const j = await r.json().catch(() => ({ erreur: `réponse illisible (${r.status})` }));
  if (!r.ok || j.erreur) throw new Error(j.erreur || `erreur ${r.status}`);
  return j;
}

function etape(n: number) {
  $('etapes').hidden = false;
  $('accueil').hidden = true;
  document.querySelectorAll<HTMLElement>('ol.etapes li').forEach((li, i) => { li.className = i < n ? 'faite' : i === n ? 'courante' : ''; });
  $('titreEtape').textContent = `${n + 1}. ${ETAPES[n].toUpperCase()} — COURS DE ${bilan!.mois_fr.toUpperCase()}`;
  message(null);
  [validation, envoi, confirmation][n]();
}

function boutons(gauche: string, milieu: string, droite: string) { $('boutons').innerHTML = `${gauche || '<span></span>'}${milieu}${droite}`; }

function validation() {
  const b = bilan!;
  $('lignes').innerHTML = b.eleves.length ? b.eleves.map((e) => `
    <div class="${e.facture ? 'ligne deja' : 'ligne'}" data-uid="${e.user_id}">
      <span class="qui">${echap(e.pseudo)}${nom(e)}<br><span class="sous">${e.cours.map(jour).join(', ')}</span></span>
      <span>${types(e)}</span>
      <span class="nb">${euros(e.facture ? e.facture.montant : e.montant)}</span>
      <span>${e.facture ? `<span class="alerte">déjà facturé (${echap(e.facture.longid)})</span>`
        : e.client ? `<span class="sous">client ${e.client.id}</span>`
        : `<span class="nouveau"><input type="text" size="9" placeholder="Prénom" data-champ="prenom"> <input type="text" size="10" placeholder="Nom" data-champ="nom"> <input type="text" size="18" placeholder="Adresse (facult.)" data-champ="adresse"></span>`}</span>
    </div>`).join('') : `<p class="sous">${echap(b.mois_fr)} : aucun cours à facturer.</p>`;
  const total = b.eleves.filter((e) => !e.facture).reduce((s, e) => s + e.montant, 0);
  boutons('<button type="button" class="bouton" id="retour">Retour</button>', `<span class="sous">total : ${euros(total)}</span>`,
    '<button type="button" class="bouton" id="valider">Valider et produire</button>');
  $('retour').onclick = accueil;
  const valider = $('valider') as HTMLButtonElement;
  const verifier = () => {
    valider.disabled = !b.eleves.length || [...document.querySelectorAll<HTMLElement>('#lignes .ligne')].some((l) =>
      [...l.querySelectorAll<HTMLInputElement>('input[data-champ="prenom"], input[data-champ="nom"]')].some((i) => !i.value.trim()));
  };
  $('lignes').oninput = verifier;
  verifier();
  valider.onclick = async () => {
    if (occupe) return;
    occupe = true; valider.disabled = true; message('Production des factures…', 'sous');
    const eleves = [...document.querySelectorAll<HTMLElement>('#lignes .ligne')].map((l) => {
      const v = (c: string) => l.querySelector<HTMLInputElement>(`input[data-champ="${c}"]`)?.value.trim() ?? '';
      return { user_id: Number(l.dataset.uid), prenom: v('prenom'), nom: v('nom'), adresse: v('adresse') };
    });
    try { bilan = await appel('produire', { eleves }); etape(1); }
    catch (e) { message((e as Error).message, 'alerte'); valider.disabled = false; }
    finally { occupe = false; }
  };
}

function envoi() {
  const a_envoyer = bilan!.eleves.filter((e) => e.facture && !e.facture.envoyee_le);
  const envoyees = bilan!.eleves.filter((e) => e.facture?.envoyee_le);
  $('lignes').innerHTML = a_envoyer.map((e) => `
    <div class="ligne large"><span class="qui">${echap(e.pseudo)}${nom(e)}</span><span class="sous">${echap(e.email)}</span>
      <span class="nb">${euros(e.facture!.montant)}</span><span>${pdf(e.facture!)}</span></div>`).join('')
    + envoyees.map((e) => `
    <div class="ligne large deja"><span class="qui">${echap(e.pseudo)}${nom(e)}</span><span class="sous">${echap(e.email)}</span>
      <span class="nb">${euros(e.facture!.montant)}</span><span class="ok">envoyée le ${quand(e.facture!.envoyee_le!)}</span></div>`).join('');
  boutons('', '', `<button type="button" class="bouton" id="envoyer"${a_envoyer.length ? '' : ' disabled'}>Envoyer les factures</button>`);
  const bouton = $('envoyer') as HTMLButtonElement;
  bouton.onclick = async () => {
    if (occupe) return;
    occupe = true; bouton.disabled = true; message('Envoi des factures…', 'sous');
    try {
      const r = await appel('envoyer', {});
      bilan = r.bilan;
      const echecs = r.resultats.filter((x: { ok: boolean }) => !x.ok);
      if (echecs.length) {
        envoi();
        message(echecs.map((x: { user_id: number; erreur: string }) => `${bilan!.eleves.find((e) => e.user_id === x.user_id)?.pseudo} : ${x.erreur}`).join(' ; '), 'alerte');
      } else etape(2);
    } catch (e) { message((e as Error).message, 'alerte'); bouton.disabled = false; }
    finally { occupe = false; }
  };
}

function confirmation() {
  const envoyees = bilan!.eleves.filter((e) => e.facture?.envoyee_le);
  $('lignes').innerHTML = envoyees.map((e) => `
    <div class="ligne large"><span class="qui">${echap(e.pseudo)}</span><span class="sous">${echap(e.email)}</span>
      <span class="nb">${euros(e.facture!.montant)}</span><span class="ok">envoyée le ${quand(e.facture!.envoyee_le!)}</span></div>`).join('');
  message(`${envoyees.length} facture${envoyees.length > 1 ? 's' : ''} envoyée${envoyees.length > 1 ? 's' : ''}, copie à Philippe Perret.`);
  boutons('', '', '<button type="button" class="bouton" id="terminer">Terminer</button>');
  $('terminer').onclick = accueil;
}

async function accueil() {
  $('etapes').hidden = true;
  $('accueil').hidden = false;
  erreur(null);
  try {
    bilan = await appel('bilan');
    const d = bilan!.derniere;
    $('derniere').textContent = d ? `Dernières factures de cours : ${d.mois_fr} (${d.nombre} facture${d.nombre > 1 ? 's' : ''}, ${new Date(d.produite_le.replace(' ', 'T')).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}).` : '';
  } catch (e) { erreur((e as Error).message); }
}

$('demarrer').onclick = async () => {
  erreur(null);
  if (!bilan) await accueil();
  if (!bilan) return;
  const tout_produit = bilan.eleves.length > 0 && bilan.eleves.every((e) => e.facture);
  etape(tout_produit ? (bilan.eleves.every((e) => e.facture!.envoyee_le) ? 2 : 1) : 0);
};

accueil();
