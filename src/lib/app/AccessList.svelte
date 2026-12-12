<script lang="ts">
 import type { Access } from './access';
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import { invalidate } from '$app/navigation';
 import { api } from './api';
 import { createFormAction } from './action';
 import { formatDate, projectName, type Project } from './feedback';
 import FormMessages from './FormMessages.svelte';

 const ask = useConfirmation();

 export let keys: Access[];
 export let projects: Project[];
 export let mcp = false;
 const action = createFormAction();

 function permissions(scopes: string[]) {
  if (!mcp) return scopes.join(', ');
  if (scopes.length === 2) return 'Read and post';
  return scopes.includes('issues:read') ? 'Read only' : 'Post only';
 }

 async function revoke(key: Access) {
  const disconnect = mcp && !key.personal;
  if (!await ask({
   title: disconnect ? `Disconnect “${key.name}”?` : `Revoke “${key.name}”?`,
   message: disconnect ? 'The app will lose access to this project immediately.' : 'Apps using this key will lose access immediately.',
   label: disconnect ? 'Disconnect' : 'Revoke key'
  })) return;
  return action.run(async () => {
   await api((key.personal ? 'mcp-keys/' : 'api-keys/') + key._id, 'DELETE', {});
   await invalidate(mcp ? 'app:mcp-keys' : 'app:api-keys');
   return disconnect ? `Disconnected “${key.name}”.` : `Revoked ${mcp ? 'personal' : 'API'} key “${key.name}”.`;
  });
 }
</script>

<FormMessages error={$action.error} notice={$action.notice} />
{#if keys.length}
<div class="settings-list">
 {#each keys as key (key._id)}
  <div class="settings-list-row">
   <div class="settings-list-meta">
    <b>{key.name}</b>
    {#if mcp}<span class="method">{key.personal ? 'Personal key' : 'Sign-in'}</span>{/if}
    <p>
     {#if !mcp || key.personal}<code>{key.prefix}…</code> · {/if}
     {key.projectId ? projectName(projects, key.projectId) : 'All projects'} · {permissions(key.scopes)}
    </p>
    <small>
     {mcp && !key.personal ? 'Connected' : 'Created'} {formatDate(key.createdAt)}
     {#if key.lastUsedAt} · Last used {formatDate(key.lastUsedAt)}{:else} · Never used{/if}
     {#if key.revokedAt} · {mcp ? 'Disconnected' : 'Revoked'} {formatDate(key.revokedAt)}{:else if key.expiresAt} · {new Date(key.expiresAt).getTime() <= Date.now() ? 'Expired' : 'Expires'} {formatDate(key.expiresAt)}{:else} · No expiration{/if}
    </small>
   </div>
   {#if !key.revokedAt && !key.inactive}
    <button type="button" class="secondary" disabled={$action.busy} onclick={() => revoke(key)}
     aria-label={mcp ? (key.personal ? 'Revoke ' : 'Disconnect ') + key.name : undefined}>{mcp && !key.personal ? 'Disconnect' : 'Revoke'}</button>
   {/if}
  </div>
 {/each}
</div>
{/if}

<style>
 .method { display: inline-block; margin-left: 6px; padding: 2px 7px; border-radius: 6px; color: var(--fn-body); background: var(--fn-soft); font-size: 12px; font-weight: 500; }
 @media (max-width: 560px) {
  .settings-list-row { flex-wrap: wrap; }
 }
</style>
