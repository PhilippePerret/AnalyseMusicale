// Loader Astro maison : lit les fichiers .adoc d'un dossier et les convertit
// en HTML avec Asciidoctor.js. Les attributs d'en-tête du document
// (:description:, :sous-titre:, :objet-contact:, :bande:) deviennent les données de l'entrée.
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, convert } from '@asciidoctor/core';
import { marqueCami } from './site';
import type { Loader, LoaderContext } from 'astro/loaders';

export function asciidocLoader({ base }: { base: string }): Loader {
  return {
    name: 'asciidoc-loader',
    load: async (context: LoaderContext) => {
      const root = fileURLToPath(context.config.root);
      const dir = resolve(root, base);
      // Identifiant = chemin relatif sans extension : jeudis-analyse/detail.adoc → jeudis-analyse/detail ; cours/cours.adoc → cours (fichier du nom de son dossier = page du dossier)
      const idDe = (path: string) => relative(dir, path).replace(/\.adoc$/, '').split(sep).join('/').replace(/(^|\/)([^/]+)\/\2$/, '$1$2');

      const loadFile = async (path: string) => {
        const id = idDe(path);
        const source = await readFile(path, 'utf-8');
        const digest = context.generateDigest(source);
        const existing = context.store.get(id);
        if (existing && existing.digest === digest) return;

        const doc = await load(source, { safe: 'safe', attributes: { showtitle: false } });
        const attrs = doc.getAttributes() as Record<string, string>;
        // :textes-page: : textes d'une page .astro (lib/textes.ts), pas une page à part
        if (attrs['textes-page'] !== undefined) { context.store.delete(id); return; }
        const data = await context.parseData({
          id,
          filePath: relative(root, path),
          data: {
            title: (doc.getDocumentTitle({ sanitize: true }) as string | null) ?? id,
            description: attrs['description'],
            // Titre et sous-titre mis en forme (italique, gras…) pour l'affichage en tête de page
            titreHtml: marqueCami((doc.getDocumentTitle() as string | undefined) ?? id),
            sousTitre: attrs['sous-titre'] && marqueCami((await convert(attrs['sous-titre'], { doctype: 'inline' })) as string),
            objetContact: attrs['objet-contact'],
            bande: attrs['bande'] && marqueCami((await convert(attrs['bande'], { doctype: 'inline' })) as string),
          },
        });
        context.store.set({
          id,
          data,
          body: source,
          filePath: relative(root, path),
          digest,
          rendered: { html: marqueCami(await doc.convert()) },
        });
      };

      context.store.clear();
      for (const name of await readdir(dir, { recursive: true })) {
        if (name.endsWith('.adoc')) await loadFile(join(dir, name));
      }

      // Rechargement à chaud en mode dev
      if (!context.watcher) return;
      context.watcher.add(dir);
      context.watcher.on('change', async (path) => {
        if (path.startsWith(dir) && path.endsWith('.adoc')) await loadFile(path);
      });
      context.watcher.on('add', async (path) => {
        if (path.startsWith(dir) && path.endsWith('.adoc')) await loadFile(path);
      });
      context.watcher.on('unlink', (path) => {
        if (path.startsWith(dir) && path.endsWith('.adoc')) context.store.delete(idDe(path));
      });
    },
  };
}
