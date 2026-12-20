<script lang="ts">
 import { statusLabels } from '#lib/app/feedback.ts';
 import { elaine, george, jerry } from './reviewers.ts';

 const items = $state([
  { title: 'Review illustration', assignee: elaine, status: 'open', done: false },
  { title: 'Edit shop button', assignee: jerry, status: 'in_progress', done: false },
  { title: 'Add store hours', assignee: george, status: 'open', done: true }
 ]);
</script>

<div class="inbox" role="group" aria-label="Interactive sample inbox">
 <div class="heading">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">
   <path d="M2 13l4-9h12l4 9v7H2zM2 13h6l1.5 3h5l1.5-3h6"/>
  </svg>
  <strong>All feedback</strong>
  <span>Joe's Fruit Market</span>
 </div>
 <ol>
  {#each items as item, index}
   {@const status = item.done ? 'resolved' : item.status}
   {@const action = item.done ? 'Reopen note' : 'Mark done'}
   <li>
    <b aria-hidden="true">{index + 1}</b>
    <span>{item.title}</span>
    <img src={item.assignee.avatar} width="32" height="32" alt={'Assigned to '+item.assignee.name} />
    <button type="button" data-status={status} title={action}
     aria-label={item.title+', '+statusLabels[status]+'. '+action}
     onclick={() => item.done = !item.done}>{statusLabels[status]}</button>
   </li>
  {/each}
 </ol>
 {#each ['top-right', 'bottom-left'] as corner}
  <svg class="ticks {corner}" aria-hidden="true" viewBox="0 0 48 46" fill="none" stroke="#ef513c" stroke-width="4.6" stroke-linecap="round">
   <path d="M24 6l-1 15M40 15l-9 12M46 34l-11 1"/>
  </svg>
 {/each}
</div>

<style>
 .inbox {
  position:relative;
  border-radius:1em;
  background:var(--fn-surface);
  padding:.1em 1.75em .5em;
  outline:1px solid light-dark(#29405314,var(--fn-border));
  font-size:clamp(13px,1.32vw,18px);
  letter-spacing:-.019em;
  line-height:1.25;
 }
 .ticks {position:absolute;width:9.6%}
 .ticks.top-right {right:-6%;top:-10%}
 .ticks.bottom-left {left:-6%;bottom:-10%;transform:rotate(180deg)}
 .heading {display:flex;align-items:center;gap:.68em;font-size:1.14em;padding:1.25em 0}
 .heading svg {color:#ec5036;width:1.27em;height:1.27em}
 .heading strong {font-weight:730}
 .heading span {font-size:.85em;color:var(--subtle);margin-left:auto}
 ol {list-style:none;margin:0;padding:0}
 li {
  display:grid;
  grid-template-columns:auto 1fr auto 27%;
  align-items:center;
  gap:1em;
  border-top:1px solid light-dark(#ebe9e6,var(--fn-border));
  padding:1.22em 0;
  font-weight:575;
 }
 li b {
  width:1.85em;
  aspect-ratio:1;
  display:grid;
  place-items:center;
  line-height:1;
  border-radius:50% 50% 50% 12%;
  font-size:.91em;
  color:white;
  background:#d93724;
  font-weight:685;
 }
 img {width:2em;height:2em;border-radius:50%}
 button {
  display:flex;
  align-items:center;
  justify-self:start;
  gap:.45em;
  padding:.43em .7em;
  min-height:24px;
  border-radius:99px;
  border:0;
  cursor:pointer;
  font:inherit;
  font-weight:630;
  font-size:max(11px,.855em);
  line-height:1.1;
  letter-spacing:-.01em;
  white-space:nowrap;
  background:light-dark(#eef2ff,#242e49);
  color:light-dark(#344e9b,#bacdff);
 }
 button::before {content:"";width:.62em;height:.62em;background:#647fe2;border-radius:50%}
 [data-status="in_progress"] {background:light-dark(#fff0d8,#45351c);color:light-dark(#8b5507,#f3ca88)}
 [data-status="in_progress"]::before {background:#e89a24}
 [data-status="resolved"] {background:var(--fn-success-bg);color:var(--fn-success-ink)}
 [data-status="resolved"]::before {
  width:.62em;
  height:.34em;
  border-radius:0;
  background:none;
  border:solid currentColor;
  border-width:0 0 .14em .14em;
  transform:translateY(-14%) rotate(-45deg);
 }
 button:hover {box-shadow:0 0 0 1px currentColor}
 button:focus-visible {outline:3px solid var(--fn-focus);outline-offset:2px}
 @media (max-width:960px) {
  .inbox {padding-inline:1.12em}
  li {gap:.65em;grid-template-columns:auto 1fr auto 7.1em}
 }
 @media (max-width:700px) {
  .inbox {font-size:clamp(12px,3.14vw,16px)}
 }
 @media (max-width:360px) {
  .inbox {padding-inline:.83em}
  li {gap:.46em}
 }
</style>
