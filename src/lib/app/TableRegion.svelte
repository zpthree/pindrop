<script lang="ts">
 export let label: string;

 function stickyHeader(frame: HTMLDivElement) {
  const region = frame.querySelector<HTMLElement>('.table-region')!;
  const pinned = frame.querySelector<HTMLElement>('.pinned')!;
  const table = region.querySelector('table');
  const head = table?.tHead;
  if (!table || !head) return;
  const bar = frame.closest('.app')?.querySelector('.app-topbar');
  const syncColumns = () => { pinned.scrollLeft = region.scrollLeft; };

  const resize = new ResizeObserver(() => {
   frame.style.setProperty('--table-top', (bar?.getBoundingClientRect().height ?? 0) + 'px');
   const wide = table.offsetWidth > region.clientWidth;
   region.style.overflowX = wide ? 'auto' : 'clip';
   if (!wide) {
    pinned.replaceChildren();
    return;
   }

   // A horizontal scroller also captures vertical sticky positioning. Keep a
   // visual copy outside it only when needed, with the semantic header in place.
   const copy = table.cloneNode(false) as HTMLTableElement;
   const labels = head.cloneNode(true) as HTMLTableSectionElement;
   copy.style.tableLayout = 'fixed';
   copy.style.width = table.getBoundingClientRect().width + 'px';
   for (const cell of head.rows[0].cells) {
    labels.rows[0].cells[cell.cellIndex].style.width = cell.getBoundingClientRect().width + 'px';
   }
   copy.append(labels);
   pinned.replaceChildren(copy);
   syncColumns();
  });

  resize.observe(region);
  resize.observe(table);
  for (const cell of head.rows[0].cells) resize.observe(cell);
  if (bar) resize.observe(bar);
  region.addEventListener('scroll', syncColumns);
  return {
   destroy() {
    resize.disconnect();
    region.removeEventListener('scroll', syncColumns);
   }
  };
 }
</script>

<div class="table-frame" use:stickyHeader>
 <div class="pinned" aria-hidden="true"></div>
 <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll wide tables.) -->
 <div class="table-region" role="region" aria-label={label} tabindex="0">
  <slot />
 </div>
</div>

<style>
 .table-frame {display:grid;grid-template-columns:minmax(0,1fr);min-width:0}
 .table-region, .pinned {grid-area:1 / 1;min-width:0}
 .table-region {overflow-x:auto}
 .table-region:focus-visible {outline:2px solid var(--fn-focus);outline-offset:2px}
 .pinned, .table-region :global(thead) {
  position: sticky;
  top: var(--table-top, 0px);
  z-index: 1;
  background: var(--page, var(--fn-surface));
 }
 .pinned {align-self:start;overflow:hidden}
 .pinned:empty {display:none}
 .pinned:not(:empty) + .table-region :global(thead) {position:static;opacity:0}
</style>
