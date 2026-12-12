import type { Store } from '../src/lib/server/store.js';

export async function addTeammate(store: Store, email: string, actor = 'admin@example.test') {
 await store.organizations.invite(store.organizationId, actor, email, 'member');
 await store.organizations.accept(store.organizationId, email);
}

export async function approveCreator(store: Store, email: string) {
 await store.organizations.requestAccess(email);
 const request = await store.db.collection('accessRequests').findOne({email});
 if (!request) throw new Error('Missing signup request');
 await store.organizations.decideAccess(request._id, 'approve');
}
