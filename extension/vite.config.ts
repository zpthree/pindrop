import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';

const env = loadEnv('development', process.cwd(), '');
const portalOrigin = process.env.APP_ORIGIN || env.APP_ORIGIN || 'http://localhost:5173';
const siteOrigin = process.env.SITE_ORIGIN ?? env.SITE_ORIGIN ?? '';

export default defineConfig({
 root: resolve('extension'),
 plugins: [svelte()],
 define: {
  'import.meta.env.VITE_PORTAL_ORIGIN': JSON.stringify(portalOrigin),
  'import.meta.env.VITE_SITE_ORIGIN': JSON.stringify(siteOrigin)
 },
 build: {
  cssTarget: 'chrome123',
  outDir: 'dist',
  emptyOutDir: true,
  rolldownOptions: {
   input: {
    settings: resolve('extension/settings.html'),
    background: resolve('extension/src/background.ts')
   },
   output: {
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js'
   }
  }
 }
});
