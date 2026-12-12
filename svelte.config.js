import adapter from '@sveltejs/adapter-node';
// src/hooks.server.ts enforces form origins with a narrow exception for OAuth
// token exchanges. Kit's built-in check runs before hooks and has no route exceptions.
export default { kit: { adapter: adapter(), csrf: { trustedOrigins: ['*'] } } };
