import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
 const local: Record<string, string> = mode === 'test' ? {} : loadEnv(mode, process.cwd(), '');
 for (const key of [
  'AUTH_CODE_SECRET','APP_ENV','MAILPIT_API_URL','MONGODB_URI','MONGODB_DATABASE','APP_ORIGIN',
  'ALLOWED_EMAIL_DOMAINS','BOOTSTRAP_ADMIN_EMAIL','ACCESS_REQUEST_EMAIL','PRIVATE_DEV_SETUP',
  'DEV_FILE_MAIL','SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASSWORD','MAIL_FROM'
 ]) if (process.env[key] === undefined && local[key]) process.env[key] = local[key];
 const allowedHosts = (process.env.VITE_ALLOWED_HOSTS || local.VITE_ALLOWED_HOSTS || '').split(',').map((host) => host.trim()).filter(Boolean);

 return {
  // hooks.server.ts checks form origins, allowing native OAuth token exchanges without an Origin.
  plugins: [sveltekit({ adapter: adapter(), csrf: { trustedOrigins: ['*'] } })],
  ...(allowedHosts.length ? { server: { allowedHosts } } : {})
 };
});
