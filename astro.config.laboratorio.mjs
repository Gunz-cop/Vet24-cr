import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import base from './astro.config.mjs';

export default defineConfig({
  ...base,
  site: 'https://laboratorio.vet24cr.com',
  outDir: './dist-laboratorio',
  adapter: cloudflare({
    configPath: process.env.VET24_LAB_CONFIG ?? './wrangler.laboratorio.toml',
    imageService: 'passthrough',
    remoteBindings: false,
  }),
  integrations: [],
  vite: {
    ...base.vite,
    define: { 'import.meta.env.PUBLIC_VET24_LAB': 'true' },
  },
});
