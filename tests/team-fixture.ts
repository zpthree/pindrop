import type { Store } from '../src/lib/server/store.js';

export async function addTeammate(store: Store, email: string, actor = 'admin@example.test') {
 await store.organizations.invite(store.organizationId, actor, email, 'member');
 await store.organizations.accept(store.organizationId, email);
}
