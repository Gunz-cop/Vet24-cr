import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import base from './astro.config.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
// Enlace Markdown `](https://vet24cr.com/…` o atributo `href="https://vet24cr.com/…` (también escapado en JS).
const PRODUCTION_ORIGIN_IN_LINK = /(\]\(|href=\\{0,3}")https?:\/\/(?:www\.)?vet24cr\.com(?=\/)/g;
const LEAFLET_CDN = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist';
const LEAFLET_LOCAL = '/vendor/leaflet/1.9.4';

/** SHA del commit compilado. Falla si no hay Git: el laboratorio nunca se compila sin trazabilidad. */
function buildCommit() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const sha = git('rev-parse', 'HEAD');
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('SHA de compilación no válido: ' + sha);
  const dirty = git('status', '--porcelain', '--untracked-files=no') !== '';
  return { sha, dirty };
}
const commit = buildCommit();

/**
 * Vite: el contenido (blog) que enlaza a producción con URL absoluta pasa a enlazar en relativo.
 * Astro 7 compila el Markdown con Sätteri (sin plugins remark), así que se corrige en el bundle del
 * servidor, del que salen tanto el HTML prerenderizado como el espejo Markdown (/md/). Solo cubre
 * enlaces; el guard de build.mjs rechaza cualquier origen productivo que quede en los assets.
 */
const relativeProductionLinks = {
  name: 'vet24-lab-relative-production-links',
  apply: 'build',
  renderChunk(code) {
    const next = code.replace(PRODUCTION_ORIGIN_IN_LINK, '$1');
    return next === code ? null : { code: next, map: null };
  },
};

/** Vite: Leaflet desde la copia local (mismos bytes que el CDN; la integridad SRI se conserva). */
const localLeaflet = {
  name: 'vet24-lab-leaflet-local',
  enforce: 'pre',
  transform(code) {
    if (!code.includes(LEAFLET_CDN)) return null;
    return { code: code.replaceAll(LEAFLET_CDN, LEAFLET_LOCAL), map: null };
  },
};

const labComponent = (name) => ({
  find: new RegExp(`^.*/components/lab/${name}\\.astro$`),
  replacement: fileURLToPath(new URL(`./src/laboratorio/${name}.astro`, import.meta.url)),
});

export default defineConfig({
  ...base,
  site: 'https://laboratorio.vet24cr.com',
  outDir: './dist-laboratorio',
  cacheDir: './node_modules/.astro-laboratorio',
  adapter: cloudflare({
    configPath: process.env.VET24_LAB_CONFIG ?? './wrangler.laboratorio.toml',
    imageService: 'passthrough',
    remoteBindings: false,
  }),
  integrations: [{
    name: 'vet24-lab-fichas',
    hooks: {
      'astro:config:setup': ({ injectRoute }) => {
        injectRoute({ pattern: '/experimental', entrypoint: './src/laboratorio/directorio/index.astro', prerender: true });
        injectRoute({ pattern: '/experimental/editorial', entrypoint: './experimental/editorial/index.astro', prerender: true });
        injectRoute({ pattern: '/experimental/fichas', entrypoint: './src/laboratorio/fichas/index.astro', prerender: true });
        injectRoute({ pattern: '/experimental/fichas/[...ficha]', entrypoint: './src/laboratorio/fichas/profile.astro', prerender: true });
      },
    },
  }],
  vite: {
    ...base.vite,
    plugins: [...(base.vite?.plugins ?? []), localLeaflet, relativeProductionLinks],
    resolve: { ...base.vite?.resolve, alias: [labComponent('LabHead'), labComponent('LabBanner')] },
    define: {
      __VET24_LAB__: 'true',
      'import.meta.env.PUBLIC_VET24_LAB': 'true',
      'import.meta.env.PUBLIC_VET24_LAB_SHA': JSON.stringify(commit.sha),
      'import.meta.env.PUBLIC_VET24_LAB_DIRTY': JSON.stringify(commit.dirty),
    },
  },
});
