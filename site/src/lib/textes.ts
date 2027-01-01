// Textes modifiables des pages .astro : src/content/pages/<nom>.adoc (avec l'attribut :textes-page:) (AsciiDoc).
// Chaque texte porte un identifiant : [#id] avant un paragraphe (texte d'une ligne) ou un bloc -- … -- (plusieurs paragraphes),
// ou une liste « clé:: libellé » (menus, messages). Attributs d'en-tête (:titre:…) : textes courts.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load, convert } from '@asciidoctor/core';
import { marqueCami } from './site';

// HTML → texte brut (menus, messages affichés par le script de la page)
const brut = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');

export async function textes(nom: string) {
  const source = await readFile(join(process.cwd(), 'src/content/pages', `${nom}.adoc`), 'utf-8');
  const doc = await load(source, { safe: 'safe' });
  const bloc = async (id: string) => {
    const b = (await doc.findBy({ id }))[0];
    if (!b) throw new Error(`Texte « ${id} » absent de src/content/pages/${nom}.adoc`);
    return b;
  };
  const t = {
    // Attribut d'en-tête (texte brut)
    attr: (nom: string) => String(doc.getAttribute(nom) ?? ''),
    // Attribut mis en forme (gras, italique, retour à la ligne : ligne terminée par « + \ »)
    attrHtml: async (nom: string) => marqueCami(String(await convert(String(doc.getAttribute(nom) ?? ''), { doctype: 'inline' }))),
    // Paragraphe : HTML en ligne (gras, italique, liens)
    ligne: async (id: string) => marqueCami(String(await (await bloc(id)).getContent())),
    // Bloc -- … -- : HTML complet (paragraphes)
    bloc: async (id: string) => marqueCami(String(await (await bloc(id)).getContent())),
    // Liste « clé:: libellé » : [[clé, libellé HTML], …] dans l'ordre du fichier
    liste: async (id: string) => {
      const items = (await bloc(id)) as any;
      const r: [string, string][] = [];
      for (const [termes, desc] of items.getItems()) r.push([String(await termes[0].getText()), marqueCami(String(await desc.getText()))]);
      return r;
    },
    // Idem, libellés en texte brut
    listeBrute: async (id: string) => (await t.liste(id)).map(([k, v]) => [k, brut(v)] as [string, string]),
    ligneBrute: async (id: string) => brut(await t.ligne(id)),
  };
  return t;
}
