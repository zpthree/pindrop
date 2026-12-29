import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
 const local: Record<string, string> = mode === 'test' ? {} : loadEnv(mode, process.cwd(), '');
 for (const key of [
  'R2_ENDPOINT','R2_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY',
  'AUTH_CODE_SECRET','APP_ENV','MAILPIT_API_URL','MONGODB_URI','MONGODB_DATABASE','APP_ORIGIN','SITE_ORIGIN',
  'ALLOWED_EMAIL_DOMAINS','BOOTSTRAP_ADMIN_EMAIL','ACCESS_REQUEST_EMAIL','PRIVATE_DEV_SETUP',
  'DEV_FILE_MAIL','DEV_MAIL_DIR','CHROME_EXTENSION_IDS','POSTMARK_SERVER_TOKEN','MAIL_FROM','BILLING_ADAPTER'
 ]) if (process.env[key] === undefined && local[key]) process.env[key] = local[key];
 const allowedHosts = (process.env.VITE_ALLOWED_HOSTS || local.VITE_ALLOWED_HOSTS || '').split(',').map((host) => host.trim()).filter(Boolean);

 return {
  // Keep light-dark() native. The compiled fallback cannot resolve color-scheme: var(--fn-scheme).
  build: { cssTarget: ['chrome123', 'firefox120', 'safari17.5'] },
  // hooks.server.ts checks form origins, allowing native OAuth token exchanges without an Origin.
  plugins: [sveltekit({ adapter: adapter(), csrf: { trustedOrigins: ['*'] } })],
  ...(allowedHosts.length ? { server: { allowedHosts } } : {})
 };
});
