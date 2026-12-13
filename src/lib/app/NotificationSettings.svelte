<script lang="ts">
 import { searchSelect } from '#lib/search-select.ts';
 import { api } from './api';
 import { createFormAction } from './action';
 import FormMessages from './FormMessages.svelte';
 import { events, personalEvents, frequencies, labels, type NotificationSettings, type Kind, type Frequency } from '../notification-settings';

 export let settings: NotificationSettings;
 export let organizationId: string;
 export let userId: string;
 export let scope: 'personal' | 'organization';

 const action = createFormAction();
 let synced = settings;
 let current = settings;
 type Form = Partial<Record<Kind, Frequency | 'inherit'>>;
 let choices: Form = { ...settings[scope === 'personal' ? 'personal' : 'defaults'] };
 $: personal = scope === 'personal';
 $: rows = personal ? personalEvents : events;
 let stored: Form;
 $: stored = personal ? current.personal : current.defaults;
 $: changed = rows.some(({kind}) => choices[kind] !== stored[kind]);

 $: if (settings !== synced) {
  const previous: Form = personal ? current.personal : current.defaults;
  const refreshed: Form = personal ? settings.personal : settings.defaults;
  for (const {kind} of rows) {
   if (choices[kind] === previous[kind]) choices[kind] = refreshed[kind];
  }
  current = synced = settings;
 }

 function save() {
  return action.run(async () => {
   current = await api('notification-settings', 'PATCH', { organizationId, userId, scope, preferences: choices });
   choices = { ...(personal ? current.personal : current.defaults) };
   return personal ? 'Email preferences saved.' : 'Organization defaults saved.';
  });
 }
</script>

<section class="settings-section" class:subsection={!personal} id="notifications" aria-labelledby="notification-title">
 <svelte:element this={personal ? 'h1' : 'h2'} id="notification-title">{personal ? 'Email notifications' : 'Default email notifications'}</svelte:element>
 <p class="section-lead">{personal
  ? 'Follow your organization’s defaults or choose your own schedule. In-app notifications always arrive immediately.'
  : 'These defaults apply to all members unless they choose a different schedule under Account settings → Email notifications.'}</p>
 <form class="settings-form" onsubmit={event => { event.preventDefault(); save(); }}>
  {#each rows as item}
   <div class="row">
    <div>
     <label for={'frequency-' + item.kind}>{item.label}</label>
     <small id={'description-' + item.kind}>{item.description}</small>
    </div>
    <select use:searchSelect={choices[item.kind]} id={'frequency-' + item.kind} aria-describedby={'description-' + item.kind}
     value={choices[item.kind]} disabled={$action.busy}
     onchange={event => {
      choices = { ...choices, [item.kind]: event.currentTarget.value };
      action.clear();
     }}>
     {#if personal && item.kind !== 'newIssue'}<option value="inherit">Organization default ({labels[current.defaults[item.kind]]})</option>{/if}
     {#each frequencies as value}<option {value}>{labels[value]}</option>{/each}
    </select>
   </div>
  {/each}
  <small class="schedule">Live emails arrive as activity happens. Hourly digests go out on the hour and daily digests at 09:00 UTC. Empty digests are skipped.</small>
  <button disabled={$action.busy || !changed}>{$action.busy ? 'Saving…' : personal ? 'Save email preferences' : 'Save notification defaults'}</button>
  <FormMessages error={$action.error} notice={$action.notice} />
 </form>
</section>

<style>
 section {max-width: 640px}
 form.settings-form {max-width: none}
 .row {display: grid; grid-template-columns: 1fr minmax(190px, 47%); align-items: center; gap: 12px; border-top: 1px solid var(--fn-border); padding: 16px 0}
 .row div label {margin: 0 0 3px; color: var(--fn-ink); font-size: 14px; font-weight: 600}
 .row :global(button.fn-select) {font-size: 14px}
 small {display: block; color: var(--fn-muted); line-height: 1.5}
 .schedule {border-top: 1px solid var(--fn-border); padding: 16px 0 20px}
 @media (max-width: 900px) {.row {grid-template-columns: minmax(0, 1fr); gap: 8px}}
</style>
