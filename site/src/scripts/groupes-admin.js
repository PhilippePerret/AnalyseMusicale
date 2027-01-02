// Paiements des cours collectifs (page /cours/admin/, administrateur) : inscriptions pas encore payées, validation à la main.
// Données et action : /api/groupes.php (paiements_valider).
const $p = (id) => document.getElementById(id);
const escP = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const JOURS_P = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const MOIS_P = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const eurosP = (n) => `${String(n).replace('.', ',')} €`;
function quandP(debut, duree) {
  const d = new Date(debut.replace(' ', 'T'));
  const s = d.getHours() * 60 + d.getMinutes(), e = s + duree;
  const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  return `${JOURS_P[d.getDay()]} ${d.getDate()} ${MOIS_P[d.getMonth()]}, de ${hm(s)} à ${hm(e)}`;
}

async function apiP(donnees) {
  const options = donnees === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cami': '1' }, body: JSON.stringify(donnees) };
  try { return await (await fetch('/api/groupes.php', { credentials: 'same-origin', ...options })).json(); } catch { return { ok: false }; }
}

async function chargerPaiements(texte = '') {
  const r = await apiP();
  const zone = $p('paiementsGroupes');
  if (!r.ok || !r.paiements) { zone.innerHTML = ''; return; }
  // Code groupé (un virement pour plusieurs cours) : le cocher valide tous ses cours
  const lignes = r.paiements.map((p) => `<tr><td><label class="case"><input type="checkbox" value="${p.code}"> <span class="code">${p.code}</span></label></td>
    <td>${(p.lots ?? []).map((l) => `<label class="case"><input type="checkbox" value="${l}"> <span class="code">${l}</span></label>`).join(' ')}</td>
    <td>${escP(p.pseudo)}</td><td><a href="mailto:${escP(p.email)}">${escP(p.email)}</a></td><td>${quandP(p.debut, p.duree)}${p.reserviste ? ' <em>(réserve)</em>' : ''}</td>
    <td><em>${escP(p.groupe)}</em></td><td class="nb">${eurosP(p.tarif)}</td><td class="nb">${p.credit > 0 ? eurosP(p.credit) : ''}</td></tr>`).join('');
  zone.innerHTML = r.paiements.length
    ? `<table class="a-payer"><thead><tr><th>Code</th><th>Code groupé</th><th>Élève</th><th>Mail</th><th>Cours</th><th>Groupe</th><th class="nb">Tarif</th><th class="nb">Crédit</th></tr></thead><tbody>${lignes}</tbody></table>
      <div class="boutons"><span></span><button type="button" class="bouton" id="validerPaiements">Valider les paiements cochés</button></div>`
    : '<p class="vide">Aucun paiement en attente.</p>';
  if (texte) zone.insertAdjacentHTML('beforeend', `<p class="message ok">${texte}</p>`);
}

$p('paiementsGroupes').addEventListener('click', async (e) => {
  if (e.target.id !== 'validerPaiements') return;
  const codes = [...new Set([...$p('paiementsGroupes').querySelectorAll('input:checked')].map((c) => c.value))];
  if (!codes.length) return;
  const r = await apiP({ action: 'paiements_valider', codes });
  await chargerPaiements(r.ok ? `${r.valides} paiement${r.valides > 1 ? 's' : ''} validé${r.valides > 1 ? 's' : ''}.` : '');
});

chargerPaiements();
