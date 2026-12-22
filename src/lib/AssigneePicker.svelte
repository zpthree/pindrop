<script lang="ts">
 import { onMount, tick } from 'svelte';
 import InstanceId from './InstanceId.svelte';
 import UserAvatar from '#lib/UserAvatar.svelte';

 type Person = Record<string, any>;

 export let itemLabel = 'issue';
 export let users: Person[] = [];
 export let selectedIds: string[] = [];
 export let requiredApproverIds: string[] = [];
 export let approvals: Array<{ userId: string; approvedAt: string }> = [];
 export let canAddRequiredApprover = true;
 export let disabled = false;
 export let max = 20;
 export let inlineMenu = false;
 export let onClose: (() => void) | undefined = undefined;
 export let onChange: (nextIds: string[]) => void | Promise<void>;
 export let onToggleRequired: ((userId: string, required: boolean) => void | Promise<void>) | undefined = undefined;

 let open = false;
 let query = '';
 let activeIndex = 0;
 let containerEl: HTMLDivElement | null = null;
 let triggerEl: HTMLButtonElement | null = null;
 let searchEl: HTMLInputElement | null = null;

 const labelOf = (u: Person) => u.name || u.username || u.email || 'Member';
 const secondaryOf = (u: Person) => {
  const primary = labelOf(u);
  if (u.username && primary !== u.username) return `@${u.username}`;
  if (u.email && primary !== u.email) return u.email;
  return '';
 };

 $: members = users.filter((u) => !u.guest);
 $: selectedSet = new Set(selectedIds);
 $: requiredSet = new Set(requiredApproverIds);
 $: approvedSet = new Set(approvals.map((entry) => entry.userId));
 $: selectedUsers = selectedIds
  .map((id) => members.find((u) => u._id === id))
  .filter((u): u is Person => Boolean(u));
 $: filtered = members.filter((u) => {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [u.name, u.firstName, u.lastName, u.username, u.email]
   .filter(Boolean)
   .some((v) => String(v).toLowerCase().includes(needle));
 });
 $: if (activeIndex >= filtered.length) activeIndex = Math.max(0, filtered.length - 1);
 $: activeIds = selectedUsers.map(person => person._id as string);
 $: atLimit = activeIds.length >= max;

 async function openMenu() {
  if (disabled || open) return;
  open = true;
  query = '';
  activeIndex = 0;
  await tick();
  searchEl?.focus({ preventScroll: true });
 }

 function closeMenu(restoreFocus = false) {
  if (!open) return;
  open = false;
  query = '';
  if (restoreFocus) triggerEl?.focus({ preventScroll: true });
 }

 function toggleMenu() {
  if (open) closeMenu(true);
  else void openMenu();
 }

 function toggleId(id: string) {
  if (disabled) return;
  if (selectedSet.has(id)) {
   void onChange(activeIds.filter((item) => item !== id));
  } else {
   if (atLimit) return;
   void onChange([...activeIds, id]);
  }
 }

 function clearAll() {
  if (disabled || !selectedIds.length) return;
  void onChange([]);
 }

 function handleWindowPointerDown(event: PointerEvent) {
  if (!open || !containerEl) return;
  if (!event.composedPath().includes(containerEl)) closeMenu(false);
 }

 async function moveActive(step: number) {
  if (!filtered.length) return;
  activeIndex = (activeIndex + step + filtered.length) % filtered.length;
  await tick();
  containerEl?.querySelector('.assignee-option.active')?.scrollIntoView({block:'nearest'});
 }

 function handleKeydown(event: KeyboardEvent) {
  const menuOpen = inlineMenu || open;
  if (!menuOpen) {
   if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    void openMenu();
   }
   return;
  }
  if (event.key === 'Tab') {
   if (!inlineMenu) closeMenu();
  } else if (event.key === 'Escape') {
   event.preventDefault();
   event.stopPropagation();
   if (inlineMenu) onClose?.();
   else closeMenu(true);
  } else if (event.key === 'ArrowDown') {
   event.preventDefault();
   void moveActive(1);
  } else if (event.key === 'ArrowUp') {
   event.preventDefault();
   void moveActive(-1);
  } else if (event.key === 'Enter') {
   event.preventDefault();
   const target = filtered[activeIndex];
   if (target) toggleId(target._id);
  }
 }

 onMount(() => {
  if (inlineMenu && !disabled) {
   searchEl?.focus({ preventScroll: true });
  }
 });
</script>

<svelte:window onpointerdown={handleWindowPointerDown} />

<InstanceId>
{#snippet children(uid)}
<div class="assignee-picker" class:inline-menu={inlineMenu} bind:this={containerEl}>
 <div class="assignee-picker-header">
  <span class="assignee-picker-label" id={uid + '-label'}>
   Assignees{#if selectedUsers.length} <span class="assignee-count">{selectedUsers.length}</span>{/if}
  </span>
  {#if selectedIds.length}
   <button
    type="button"
    class="assignee-clear"
    disabled={disabled}
    onclick={clearAll}
   >
    Clear
   </button>
  {/if}
 </div>

 {#if selectedUsers.length < selectedIds.length}
  <small>Former assignees will be removed when you update this list.</small>
 {/if}
 {#if selectedUsers.length}
  <ul class="assignee-list" aria-labelledby={uid + '-label'}>
   {#each selectedUsers as person (person._id)}
    {@const isRequired = requiredSet.has(person._id)}
    {@const isApproved = isRequired && approvedSet.has(person._id)}
    <li class="assignee-chip">
     <a class="assignee-person" href={'/users/' + person._id}>
      <UserAvatar user={person} size={22} />
      <span class="assignee-name" title={labelOf(person)}>{labelOf(person)}</span>
     </a>
     {#if onToggleRequired}
      <button
       type="button"
       class="assignee-approval-toggle"
       class:required={isRequired && !isApproved}
       class:approved={isApproved}
       aria-pressed={isRequired}
       aria-label={isRequired ? `Remove approval requirement for ${labelOf(person)}` : `Require approval from ${labelOf(person)}`}
       title={isApproved
        ? `Approved by ${labelOf(person)} — click to remove approval requirement`
        : isRequired
         ? `Approval required from ${labelOf(person)} before resolving — click to remove`
         : canAddRequiredApprover
          ? `Require approval from ${labelOf(person)} before resolving`
          : 'Reopen this ' + itemLabel + ' to require additional approvals'}
       disabled={disabled || (!isRequired && !canAddRequiredApprover)}
       onclick={() => onToggleRequired?.(person._id, !isRequired)}
      >
       {#if isApproved}
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
         <path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5" />
        </svg>
        Approved
       {:else if isRequired}
        Required
       {:else}
        Require
       {/if}
      </button>
     {/if}
     <button
      type="button"
      class="assignee-remove"
      aria-label={`Remove ${labelOf(person)} from assignees`}
      title={`Remove ${labelOf(person)}`}
      disabled={disabled}
      onclick={() => toggleId(person._id)}
     >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
       <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
      </svg>
     </button>
    </li>
   {/each}
  </ul>
 {/if}

 <div class="assignee-dropdown">
  {#if !inlineMenu}
   <button
    bind:this={triggerEl}
    type="button"
    class="assignee-trigger"
    aria-labelledby={uid + '-label'}
    aria-haspopup="dialog"
    aria-expanded={open}
    disabled={disabled}
    onclick={toggleMenu}
    onkeydown={handleKeydown}
   >
    <span class="assignee-trigger-text" class:placeholder={!selectedUsers.length}>
     {selectedUsers.length ? 'Add or remove assignees…' : 'Unassigned — add assignees…'}
    </span>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
     <path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6" />
    </svg>
   </button>
  {/if}

  {#if inlineMenu || open}
   <div class="assignee-menu" class:inline={inlineMenu} role={inlineMenu ? undefined : 'dialog'} aria-label={inlineMenu ? undefined : 'Select assignees'}
    onfocusout={event => {
     if (!inlineMenu && !containerEl?.contains(event.relatedTarget as Node | null)) closeMenu();
    }}>
    <input
     bind:this={searchEl}
     type="search"
     class="assignee-search"
     autocomplete="off"
     placeholder="Search members…"
     aria-label="Search assignees"
     role="combobox"
     aria-autocomplete="list"
     aria-expanded={inlineMenu || open}
     aria-controls={uid + '-options'}
     aria-activedescendant={filtered.length ? uid + '-option-' + activeIndex : undefined}
     oninput={() => activeIndex = 0}
     bind:value={query}
     onkeydown={handleKeydown}
    />
    <div
     id={uid + '-options'}
     class="assignee-options"
     role="listbox"
     aria-multiselectable="true"
     aria-label="Workspace members"
    >
     {#each filtered as person, idx (person._id)}
      {@const isSelected = selectedSet.has(person._id)}
      {@const isDisabled = disabled || (!isSelected && atLimit)}
      <button
       type="button"
       role="option"
       id={uid + '-option-' + idx}
       tabindex="-1"
       onmousedown={event=>event.preventDefault()}
       class="assignee-option"
       class:selected={isSelected}
       class:active={idx === activeIndex}
       aria-selected={isSelected}
       disabled={isDisabled}
       onpointermove={() => { activeIndex = idx; }}
       onclick={() => toggleId(person._id)}
      >
       <span class="assignee-option-main">
        <UserAvatar user={person} size={22} />
        <span class="assignee-option-text">
         <span class="assignee-option-name">{labelOf(person)}</span>
         {#if secondaryOf(person)}
          <span class="assignee-option-sub">{secondaryOf(person)}</span>
         {/if}
        </span>
       </span>
       {#if isSelected}
        <span class="assignee-check" aria-hidden="true">
         <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5" />
         </svg>
        </span>
       {/if}
      </button>
     {:else}
      <p class="assignee-empty">No matching members</p>
     {/each}
    </div>
    {#if atLimit}
     <p class="assignee-limit">Maximum of {max} assignees reached.</p>
    {/if}
   </div>
  {/if}
 </div>
</div>

{/snippet}
</InstanceId>

<style>
 .assignee-picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  margin-top: 15px;
 }

 .assignee-picker.inline-menu {
  margin-top: 0;
 }

 .assignee-picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
 }

 .assignee-picker-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-ink);
 }

 .assignee-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--fn-soft);
  color: var(--fn-muted);
  font-size: 11px;
  font-weight: 700;
 }

 button.assignee-clear {
  background: transparent;
  color: var(--fn-muted);
  border: 0;
  padding: 2px 6px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.3;
 }

 button.assignee-clear:hover:not(:disabled) {
  background: var(--fn-soft);
  color: var(--fn-ink);
  filter: none;
 }

 .assignee-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
 }

 .assignee-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 6px 5px 8px;
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
  background: var(--fn-canvas);
  min-width: 0;
 }

 .assignee-person {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
  color: var(--fn-ink);
  text-decoration: none;
  font-size: 13px;
  font-weight: 500;
 }

 .assignee-person:hover .assignee-name {
  color: var(--fn-accent-ink);
 }

 .assignee-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
 }

 button.assignee-remove {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fn-muted);
  flex-shrink: 0;
 }

 button.assignee-remove svg {
  width: 14px;
  height: 14px;
 }

 button.assignee-remove:hover:not(:disabled) {
  background: var(--fn-soft);
  color: var(--fn-ink);
  filter: none;
 }

 button.assignee-approval-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  padding: 2px 7px;
  border: 1px dashed var(--fn-border);
  border-radius: 999px;
  background: transparent;
  color: var(--fn-muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
 }

 button.assignee-approval-toggle svg {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
 }

 button.assignee-approval-toggle:hover:not(:disabled) {
  border-color: var(--fn-focus);
  color: var(--fn-ink);
  filter: none;
 }

 button.assignee-approval-toggle.required,
 button.assignee-approval-toggle.approved {
  border-style: solid;
  border-color: var(--fn-border);
  background: var(--fn-soft);
  color: var(--fn-ink);
 }

 button.assignee-approval-toggle:disabled {
  opacity: 0.45;
  cursor: default;
 }

 .assignee-dropdown {
  position: relative;
 }

 button.assignee-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 9px 12px;
  border: 1px solid var(--fn-border);
  background: var(--fn-surface);
  color: var(--fn-ink);
  font-size: 13px;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
 }

 button.assignee-trigger:hover:not(:disabled) {
  border-color: var(--fn-focus);
  filter: none;
 }

 button.assignee-trigger:focus-visible,
 button.assignee-trigger[aria-expanded='true'] {
  outline: 2px solid var(--fn-focus);
  outline-offset: 1px;
 }

 button.assignee-trigger svg {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--fn-muted);
 }

 .assignee-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
 }

 .assignee-trigger-text.placeholder {
  color: var(--fn-muted);
 }

 .assignee-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 30;
  padding: 6px;
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
  background: var(--fn-surface);
  color: var(--fn-ink);
  box-shadow: 0 12px 36px #2b12142b;
 }

 .assignee-menu.inline {
  position: static;
  z-index: auto;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
 }

 input.assignee-search {
  display: block;
  width: 100%;
  margin: 0 0 6px;
  padding: 8px 10px;
  border: 1px solid var(--fn-border);
  border-radius: 6px;
  background: var(--fn-canvas);
  color: var(--fn-ink);
  font-size: 13px;
 }

 .assignee-options {
  max-height: 220px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
 }

 button.assignee-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 8px 9px;
  border: 0;
  background: transparent;
  color: var(--fn-ink);
  font-size: 13px;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
 }

 button.assignee-option:hover:not(:disabled),
 button.assignee-option.active {
  background: var(--fn-soft);
  filter: none;
 }

 button.assignee-option.selected {
  color: var(--fn-accent-ink);
  font-weight: 600;
 }

 button.assignee-option:disabled {
  opacity: 0.45;
  cursor: default;
 }

 .assignee-option-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
 }

 .assignee-option-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
 }

 .assignee-option-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.25;
 }

 .assignee-option-sub {
  font-size: 11px;
  font-weight: 400;
  color: var(--fn-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.25;
 }

 .assignee-check {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
 }

 .assignee-check svg {
  width: 16px;
  height: 16px;
 }

 .assignee-empty,
 .assignee-limit {
  margin: 0;
  padding: 10px 8px;
  font-size: 12px;
  color: var(--fn-muted);
 }

 .assignee-limit {
  border-top: 1px solid var(--fn-border);
  margin-top: 4px;
  padding-top: 8px;
 }
</style>
