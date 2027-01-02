import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Site local (serveur de dev) : l'API PHP tourne sur une base de SIMULATION, totalement indépendante du site en ligne
// (~/Library/Application Support/CAMI/simulation/). Mails et SMS : Mailpit (http://localhost:8025), jamais envoyés.
const PORT_PHP = 4331;
const SIM = join(homedir(), 'Library/Application Support/CAMI/simulation');
const SITE_DIR = fileURLToPath(new URL('.', import.meta.url));
const mailpit = spawnSync('sh', ['-c', 'command -v mailpit']).stdout?.toString().trim() || '/opt/homebrew/bin/mailpit';
const simulationLocale = {
  name: 'simulation-locale',
  hooks: {
    'astro:server:setup': () => {
      if (globalThis.__camiSimulation) return;   // une seule fois, même après rechargement de la configuration
      globalThis.__camiSimulation = true;
      mkdirSync(SIM, { recursive: true });
      const iban = join(SITE_DIR, '../iban/iban.pdf');
      if (existsSync(iban)) copyFileSync(iban, join(SIM, 'iban.pdf'));
      const env = { ...process.env, CAMI_DB: join(SIM, 'cami.sqlite'), CAMI_SITE: 'http://localhost:4321', CAMI_SMS_MAIL: '1',
        CAMI_MAILS: join(SITE_DIR, 'src/content/mails'), CAMI_SMS_FICHIER: '' };
      const sendmail = `sendmail_path=${mailpit} sendmail -S 127.0.0.1:1025`;
      const enfants = [];
      if (spawnSync('curl', ['-s', '-o', '/dev/null', 'http://localhost:8025/']).status !== 0)
        enfants.push(spawn(mailpit, ['--listen', '127.0.0.1:8025', '--smtp', '127.0.0.1:1025', '--database', join(SIM, 'mailpit.db')], { stdio: 'ignore' }));
      enfants.push(spawn('php', ['-d', sendmail, '-S', `127.0.0.1:${PORT_PHP}`, '-t', join(SITE_DIR, 'public')], { env, stdio: 'ignore' }));
      // Tâches périodiques (échéances, rappels…) : toutes les minutes
      const taches = () => spawn('php', ['-d', sendmail, join(SITE_DIR, 'public/api/_taches.php')], { env, stdio: 'ignore' });
      setInterval(taches, 60_000).unref();
      process.on('exit', () => enfants.forEach((e) => e.kill()));
    },
  },
};

// Section « Diffusion » (src/diffusion/) : LOCALE, servie seulement par le serveur de développement (jamais construite ni déployée).
const diffusionLocale = {
  name: 'diffusion-locale',
  hooks: {
    'astro:config:setup': ({ command, injectRoute }) => {
      if (command !== 'dev') return;
      injectRoute({ pattern: '/diffusion', entrypoint: './src/diffusion/index.astro', prerender: false });
      injectRoute({ pattern: '/diffusion/maquettes', entrypoint: './src/diffusion/maquettes.astro', prerender: false });
      injectRoute({ pattern: '/diffusion/api/[action]', entrypoint: './src/diffusion/api.ts', prerender: false });
      // Section « Analyses en direct » (src/analyses-en-direct/) : LOCALE elle aussi
      injectRoute({ pattern: '/analyses-en-direct', entrypoint: './src/analyses-en-direct/index.astro', prerender: false });
      injectRoute({ pattern: '/analyses-en-direct/api/[action]', entrypoint: './src/analyses-en-direct/api.ts', prerender: false });
      // Section « Facturation cours » (src/factures/) : LOCALE elle aussi (issue #37)
      injectRoute({ pattern: '/factures', entrypoint: './src/factures/index.astro', prerender: false });
      injectRoute({ pattern: '/factures/maquettes', entrypoint: './src/factures/maquettes.astro', prerender: false });
      // Maquettes des cours en groupe (dev seulement)
      injectRoute({ pattern: '/groupes/maquettes', entrypoint: './src/groupes/maquettes.astro', prerender: false });
      injectRoute({ pattern: '/groupes/maquettes-oeuvres', entrypoint: './src/groupes/maquettes-oeuvres.astro', prerender: false });   // issue #63
      injectRoute({ pattern: '/maquettes/messages', entrypoint: './src/maquettes/messages.astro', prerender: false });
      injectRoute({ pattern: '/maquettes/profil', entrypoint: './src/maquettes/profil.astro', prerender: false });
      injectRoute({ pattern: '/factures/api/[action]', entrypoint: './src/factures/api.ts', prerender: false });
    },
  },
};

export default defineConfig({
  site: 'https://www.analyse-musicale.fr',
  trailingSlash: 'ignore',   // adresses avec ou sans / final (serveur local compris)
  vite: { server: { proxy: { '^/api/[^?]*\\.php': `http://127.0.0.1:${PORT_PHP}` } } },
  integrations: [diffusionLocale, simulationLocale, sitemap({ filter: (page) => !/\/contact\/(merci|erreur)\/$|\/admin\/|\/cours\/(admin|student)\/|\/profil\//.test(page) })],
});
