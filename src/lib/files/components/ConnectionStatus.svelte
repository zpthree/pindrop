<script module lang="ts">
 export type ConnLocalState =
  | 'unsupported'
  | 'disconnected'
  | 'connecting'
  | 'drive_disconnected'
  | 'needs_permission'
  | 'denied'
  | 'connected';
</script>

<script lang="ts">
 export let state: ConnLocalState;
</script>

{#if state === 'drive_disconnected'}
 <span class="conn-pill warn">Drive disconnected</span>
{:else if state === 'needs_permission' || state === 'denied'}
 <span class="conn-pill warn">Permission needed</span>
{:else if state === 'disconnected'}
 <span class="conn-pill">Local copy not connected</span>
{/if}

<style>
 .conn-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--fn-soft);
  color: var(--fn-muted);
  white-space: nowrap;
 }
 .conn-pill.warn {
  background: color-mix(in srgb, #d97706 16%, transparent);
  color: #b45309;
 }
</style>
