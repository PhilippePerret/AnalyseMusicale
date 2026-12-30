import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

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
      injectRoute({ pattern: '/factures/api/[action]', entrypoint: './src/factures/api.ts', prerender: false });
    },
  },
};

export default defineConfig({
  site: 'https://www.analyse-musicale.fr',
  trailingSlash: 'ignore',   // adresses avec ou sans / final (serveur local compris)
  integrations: [diffusionLocale, sitemap({ filter: (page) => !/\/contact\/(merci|erreur)\/$|\/admin\/|\/cours\/(admin|student)\//.test(page) })],
});
