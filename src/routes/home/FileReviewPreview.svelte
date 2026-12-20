<script lang="ts">
 import '#lib/files/viewer/canvas.css';
 import cherries from './cherries.svg';
 import oranges from './oranges.svg';
 import { george, kramer } from './reviewers.ts';

 const pages = [
  { title: 'Oranges', price: '$1.99', art: oranges, target: 'the headline', author: george, comment: 'Can we call these “Navel oranges”?' },
  { title: 'Cherries', price: '$3.99', art: cherries, target: 'the price', author: kramer, comment: 'The sale price is $2.99 a pound.' }
 ];
 let index = $state(0);
 let showNote = $state(true);
 let page = $derived(pages[index]);

 function turnTo(next: number) {
  if (!pages[next]) return;
  index = next;
  showNote = true;
 }
</script>

<div class="viewer" role="group" aria-label="Interactive sample PDF review">
 <div class="toolbar">
  <svg class="file" viewBox="0 0 24 24" aria-hidden="true">
   <path d="M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h4"/>
  </svg>
  <strong>Weekly specials.pdf</strong>
  <button type="button" aria-label="Previous PDF page" aria-disabled={index===0} onclick={() => turnTo(index-1)}>
   <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>
  </button>
  <span>{index+1} / {pages.length}</span>
  <button type="button" aria-label="Next PDF page" aria-disabled={index===pages.length-1} onclick={() => turnTo(index+1)}>
   <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
  </button>
 </div>
 <div class="stage file-review-canvas" class:second={index===1} aria-live="polite" aria-atomic="true">
  <div class="flyer" role="img" aria-label="Page {index+1} of {pages.length}. Joe's Fruit Market. {page.title}, {page.price} per pound.">
   <span>Joe's Fruit Market</span>
   <strong>{page.title}</strong>
   <b>{page.price} / lb</b>
   <img src={page.art} width="260" height="180" alt="" />
  </div>
  <button type="button" class="pin" aria-expanded={showNote} aria-controls="file-comment"
   aria-label={'Comment '+(index+1)+' on '+page.target} onclick={() => showNote = !showNote}>{index+1}</button>
  <div class="comment" id="file-comment" hidden={!showNote}>
   <div class="author">
    <img src={page.author.avatar} width="32" height="32" alt="" />
    <strong>{page.author.name}</strong>
   </div>
   <p>{page.comment}</p>
  </div>
 </div>
</div>

<style>
 .viewer {background:var(--fn-surface)}
 .toolbar,.author {display:flex;align-items:center}
 .toolbar {
  gap:.48em;
  padding:1.85cqw 3cqw 1.85cqw 4cqw;
  font-size:max(12px,2.85cqw);
  line-height:1.25;
 }
 .toolbar strong {margin-right:auto;font-weight:680}
 .toolbar span {font-size:.9em;font-variant-numeric:tabular-nums;white-space:nowrap}
 .toolbar svg {width:1.32em;height:1.32em;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
 .file {color:var(--coral)}
 button {
  display:grid;
  place-items:center;
  cursor:pointer;
  padding:0;
  border:0;
  font:inherit;
  color:inherit;
  background:transparent;
 }
 .toolbar button {width:max(30px,1.9em);aspect-ratio:1;border-radius:.48em}
 .toolbar button[aria-disabled=true] {opacity:.35;cursor:default}
 .toolbar button[aria-disabled=false]:hover {background:var(--fn-soft)}
 button:focus-visible {outline:3px solid var(--fn-focus);outline-offset:2px}
 .stage {
  --pin-y:33%;
  position:relative;
  padding:4.7cqw 0 4.7cqw 6.8cqw;
 }
 .stage.second {--pin-y:44%}
 .flyer {
  width:42cqw;
  padding-top:3.6cqw;
  text-align:center;
  color:#183f33;
  background:#fff1ba;
  box-shadow:0 .16em .32em #1c143918,0 .65em 1.25em #25184816;
 }
 .second .flyer {color:#651732;background:#ffdade}
 .flyer span {display:block;font:820 1.98cqw/1.2 'DM Sans Variable',sans-serif;text-transform:uppercase;letter-spacing:.16em}
 .flyer strong {display:block;margin:.14em 0 .12em;font:400 9.6cqw/.95 'Instrument Serif',serif;letter-spacing:-.044em}
 .flyer b {display:block;font-size:3.2cqw;line-height:1.25;font-weight:760;letter-spacing:-.03em}
 .flyer img {display:block;width:100%;height:auto}
 .pin {
  position:absolute;
  top:var(--pin-y);
  left:43%;
  translate:-15% -85%;
  width:max(26px,6.8cqw);
  aspect-ratio:1;
  font-size:max(12px,2.9cqw);
  font-weight:660;
  border-radius:50% 50% 50% 13%;
  border:max(1.5px,.37cqw) solid white;
  background:#db2f27;
  color:white;
  box-shadow:0 .25em .52em #23120633;
 }
 .pin:hover,.pin[aria-expanded=true] {box-shadow:0 0 0 .34em #ffffff65,0 .23em .64em #23120642}
 .comment {
  position:absolute;
  box-sizing:border-box;
  left:54%;
  top:var(--pin-y);
  translate:0 -30%;
  width:42%;
  padding:1em 1.1em;
  border-radius:1em;
  color:var(--fn-ink);
  background:var(--fn-surface);
  box-shadow:0 .35em .74em #2123290e,0 .82em 2.6em #151e3825;
  font-size:max(12px,2.86cqw);
  font-weight:520;
  line-height:1.38;
 }
 .author {gap:.65em;font-size:.94em}
 .author img {border-radius:50%;width:2.12em;height:2.12em}
 p {margin:.64em 0 0;text-wrap:balance}
 @container (max-width:430px) {
  .toolbar {gap:.25em}
  .comment {padding:.85em;width:43%;font-size:max(11px,3.35cqw)}
 }
</style>
