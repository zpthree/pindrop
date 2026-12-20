<script lang="ts">
 import '@fontsource/instrument-serif/latin-400.css';
 import BrowserToolbar from './BrowserToolbar.svelte';
 import groceries from './groceries.webp';
 import { elaine, jerry } from './reviewers.ts';

 const notes = [
  { author: jerry, ago: '2m', target: 'the grocery basket illustration', body: 'can we not use AI slop on our company landing page?' },
  { author: elaine, ago: '5m', target: 'the Shop now button', body: 'Can we change this to “Shop produce”?' }
 ];
 let selected = $state(0);
 let note = $derived(notes[selected]);
</script>

<section class="browser" aria-label="Interactive sample website with feedback pins">
 <BrowserToolbar url="joesfruit.market/groceries" />
 <div class="art">
  <div class="market" role="img" aria-label="Joe's Fruit Market homepage with a Fresh picks banner, a Shop now button and tomatoes beside a basket of groceries.">
   <div class="store-bar">
    <strong>
     <svg viewBox="0 0 32 32" fill="currentColor">
      <path d="M15 23C5 23 1 17 1 8c10 0 15 5 14 15ZM16 19C15 8 21 2 31 2c0 10-5 17-15 17Z"/>
      <path d="M16 29c0-7 1-15 7-20M16 26c0-5-3-9-7-11" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
     </svg>
     Joe's Fruit Market
    </strong>
    <span>Shop</span>
    <span>Weekly deals</span>
    <span>Stores</span>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
     <path d="M2 3h3l3 12h11l3-9H6"/>
     <circle cx="9" cy="20" r="1.2"/><circle cx="18" cy="20" r="1.2"/>
    </svg>
   </div>
   <img src={groceries} width="1672" height="941" fetchpriority="high" alt="" />
   <div class="offer">
    Fresh picks
    <span>Shop now
     <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 12h16m-6-6 6 6-6 6"/>
     </svg>
    </span>
   </div>
  </div>
  {#each notes as item, index}
   <button type="button" data-pin={index+1} aria-label={'Read note '+(index+1)+' about '+item.target}
    aria-controls="sample-note" aria-pressed={selected===index}
    onclick={() => selected = selected===index ? -1 : index}>{index+1}</button>
  {/each}
  <div id="sample-note" aria-live="polite" aria-atomic="true">
   {#if note}
    <div class="note" data-pin={selected+1}>
     <div class="byline">
      <img src={note.author.avatar} width="32" height="32" alt="" />
      <strong>{note.author.name}</strong>
      <small>{note.ago} ago</small>
     </div>
     <p>{note.body}</p>
    </div>
   {/if}
  </div>
 </div>
</section>

<style>
 .byline {display:flex;align-items:center}
 .art {position:relative;color-scheme:light}
 .market {color:#10472e;background:#fffdf3}
 .market img {display:block;width:100%;height:auto}
 .store-bar,.store-bar strong,.offer span {display:flex;align-items:center}
 .store-bar {height:11.2cqw;padding-inline:5.4cqw;gap:4.3cqw;font-size:2.38cqw;font-weight:630}
 .store-bar strong {margin-right:auto;gap:.21em;font-size:3.95cqw;font-weight:830;letter-spacing:-.055em}
 .store-bar svg {width:3.85cqw;height:3.85cqw}
 .store-bar strong svg {width:4.42cqw;height:4.42cqw}
 .offer {
  position:absolute;
  top:23%;
  left:5.4%;
  font:400 9.7cqw/.97 'Instrument Serif',serif;
  letter-spacing:-.04em;
 }
 .offer span {
  width:fit-content;
  gap:.63em;
  margin-top:1.05em;
  padding:.73em 1.3em;
  border-radius:4em;
  background:#10472e;
  color:white;
  font:660 2.5cqw/1 'DM Sans Variable',sans-serif;
  letter-spacing:-.01em;
 }
 .offer svg {width:1.13em;height:1.13em}
 button {
  position:absolute;
  border-radius:50% 50% 50% 13%;
  background:#db2f27;
  color:white;
  border:max(1.5px,.37cqw) solid white;
  box-shadow:0 .25em .52em #23120633;
  padding:0;
  cursor:pointer;
  font:inherit;
  font-size:max(13px,2.85cqw);
  line-height:1;
  font-weight:660;
  width:2.28em;
  height:2.28em;
  translate:-15% -85%;
 }
 button[data-pin="1"] {left:65%;top:73%}
 button[data-pin="2"] {left:31%;top:49.5%}
 button[aria-pressed=true],button:hover {box-shadow:0 0 0 .34em #ffffff65,0 .23em .64em #23120642;scale:1.045}
 button:focus-visible {outline:3px solid #102e39;outline-offset:2px}
 .note {
  box-sizing:border-box;
  position:absolute;
  width:45%;
  padding:1.06em 1.17em;
  font-size:max(11.5px,2.66cqw);
  font-weight:530;
  line-height:1.38;
  color:#231f1d;
  background:white;
  border-radius:1.12em;
  box-shadow:0 .35em .74em #2123290e,0 .82em 2.6em #151e3825,0 0 0 1px #00000008;
 }
 .note[data-pin="1"] {bottom:6%;right:41.5%}
 .note[data-pin="2"] {top:54%;left:5.4%}
 .byline {gap:.65em;font-size:.94em;white-space:nowrap}
 .byline strong {font-weight:730}
 .byline img {width:2.18em;height:2.18em;border-radius:50%}
 .byline small {margin-left:auto;font-size:.84em;color:#706b69;letter-spacing:0}
 p {margin:.62em 0 0;text-wrap:balance}
 @container (max-width:440px) {
  .note {width:52%;padding:.84em .96em;font-size:max(11px,3.35cqw)}
  .store-bar {font-size:2.7cqw}
  .offer span {font-size:2.75cqw;margin-top:.8em}
  button[data-pin="2"] {left:33.5%}
  button {font-size:3.9cqw}
 }
 @container (max-width:315px) {
  .note {padding:.67em .78em;line-height:1.28}
  .note[data-pin="1"] {width:55%;right:40%;padding-inline:.6em}
  .byline {gap:.44em}
  .byline img {width:1.85em;height:1.85em}
 }
</style>
