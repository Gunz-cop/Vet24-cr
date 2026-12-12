// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';

const labBuild = process.env.VET24_LAB_BUILD === '1';

// https://astro.build/config
export default defineConfig({
  site: labBuild ? 'https://laboratorio.vet24cr.com' : 'https://vet24cr.com',
  // En el laboratorio, el middleware aplica la barra final mediante 302.
  trailingSlash: labBuild ? 'ignore' : 'always',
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
    plugins: [tailwindcss()],
    ...(labBuild && { define: { __VET24_LAB__: 'true' } })
  }
});
