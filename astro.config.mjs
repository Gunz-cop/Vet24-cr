// @ts-check
import { defineConfig } from 'astro/config';
import {readFileSync} from 'node:fs';
import {parseLinkzipCache} from './src/lib/linkzip-cache-contract.ts';
import cloudflare from '@astrojs/cloudflare';

import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';

// Validate raw bytes before Vite's JSON loader can discard duplicate keys.
if(!parseLinkzipCache(readFileSync(new URL('./src/linkzip-cache.json',import.meta.url))))throw new Error('LINKZIP_CACHE_INVALID');

// https://astro.build/config
export default defineConfig({
  site: 'https://vet24cr.com', // Reemplazar con el dominio final una vez adquirido
  trailingSlash: 'always',
  output: 'static',
  adapter: cloudflare(),
  integrations: [sitemap({
    filter: (page) => !/[\\/]?(admin|api|auth\.md|llms\.txt|\.well-known|md)([/.]|$)/.test(new URL(page).pathname),
  })],
  server: {
    // Respect the PORT env var (e.g. from tooling) but keep 4321 as default
    port: process.env.PORT ? Number(process.env.PORT) : 4321
  },
  vite: {
    plugins: [tailwindcss()]
  }
});
