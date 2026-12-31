<script lang="ts">
 import StorageCleanup from '#lib/app/StorageCleanup.svelte';
 import StorageIndicator from '#lib/app/StorageIndicator.svelte';
 import { formatBytes } from '#lib/billing.ts';

 export let data;

 $: ({ quota, media, content, mediaBytes, contentBytes, totalBytes } = data.storage);
 $: groups = [
  {
   name: 'Files and screenshots', bytes: mediaBytes, color: 'var(--fn-accent)',
   rows: [
    { label: 'Uploaded images', ...media.images },
    { label: 'PDFs', ...media.pdfs },
    { label: 'Videos', ...media.videos },
    ...(media.other.count ? [{ label: 'Other uploads', ...media.other }] : []),
    { label: 'Comment images', ...media.comments },
    { label: 'Current screenshots', ...media.screenshots },
    { label: 'Earlier screenshots', ...media.history }
   ]
  },
  {
   name: 'Other content', bytes: contentBytes, color: 'var(--fn-info-ink)',
   rows: [
    { label: 'Issues', ...content.issues },
    { label: 'Proofs', ...content.proofs },
    { label: 'Comments', ...content.comments },
    { label: 'Projects', ...content.projects },
    { label: 'Activity entries', ...content.activity },
    { label: 'Member avatars', ...content.avatars },
    { label: 'Logos and favicons', ...content.branding }
   ]
  }
 ];
</script>

<div class="overview panel">
 <div>
  <span class="organization">{data.organization.name}</span>
  <h2 title={totalBytes.toLocaleString('en-US') + ' bytes'}>{formatBytes(totalBytes)} <span>total content</span></h2>
  <div class="distribution" aria-hidden="true">
   {#each groups as group}
    <div style:background={group.color} style:width={(totalBytes ? 100 * group.bytes / totalBytes : 0) + '%'}></div>
   {/each}
  </div>
  <div class="legend">
   {#each groups as group}
    <span><i style:background={group.color}></i>{group.name} <b>{formatBytes(group.bytes)}</b></span>
   {/each}
  </div>
 </div>
 <div class="allowance">
  <StorageIndicator storage={quota} />
  {#if quota.limitBytes === null}<small>No storage limit is set.</small>{/if}
  {#if data.showBilling}<a href="/billing">Manage billing</a>{/if}
 </div>
</div>

<div class="breakdown">
 {#each groups as group}
  <section>
   <h2><i style:background={group.color}></i>{group.name}</h2>
   <table aria-label={group.name}>
    <thead><tr><th scope="col">Type</th><th scope="col">Items</th><th scope="col">Size</th></tr></thead>
    <tbody>
     {#each group.rows as row}
      <tr>
       <th scope="row">{row.label}</th>
       <td>{row.count.toLocaleString('en-US')}</td>
       <td title={row.bytes.toLocaleString('en-US') + ' bytes'}>{formatBytes(row.bytes)}</td>
      </tr>
     {/each}
    </tbody>
   </table>
  </section>
 {/each}
</div>
<p>Only files and screenshots count toward the shared limit. Sizes include saved versions and use uncompressed record sizes for issue and project data. Database indexes, system data and backups are excluded.</p>

{#if data.organization.role === "admin"}
 {#key data.organization.id}<StorageCleanup organizationId={data.organization.id} />{/key}
{/if}

<style>
 .overview, .breakdown {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:36px;font-variant-numeric:tabular-nums}
 .overview {padding:24px 28px;align-items:center;background:var(--fn-canvas)}
 .organization {font-size:14px;overflow-wrap:anywhere;color:var(--fn-body)}
 .overview h2 {font-size:32px;margin:3px 0 16px;line-height:1.25}
 .overview h2 span {font:400 14px var(--fn-font-body);letter-spacing:0;color:var(--fn-muted)}
 .distribution {display:flex;overflow:hidden;border-radius:6px;background:var(--fn-border);height:10px}
 .legend {display:flex;flex-wrap:wrap;gap:6px 22px;margin-top:12px;color:var(--fn-body);font-size:12px}
 .legend span, .breakdown h2 {display:flex;align-items:center;gap:7px}
 i {width:9px;height:9px;border-radius:50%}
 .allowance {border-left:1px solid var(--fn-border);padding-left:32px;font-size:13px}
 .allowance :global(.storage) {margin:0 0 6px}
 .breakdown {margin-block:32px 24px}
 .breakdown h2 {margin:0 0 14px;font-size:18px;gap:10px}
 table {border:1px solid var(--fn-border);overflow:hidden;border-radius:var(--fn-radius);width:100%;border-spacing:0;font-size:13px}
 th, td {text-align:right;padding:12px 16px;white-space:nowrap}
 th {font-weight:500}
 th:first-child {text-align:left;white-space:normal}
 thead {background:var(--fn-canvas);color:var(--fn-muted)}
 tbody :is(th, td) {border-top:1px solid var(--fn-border)}
 td:last-child, b {font-weight:600;color:var(--fn-ink)}
 p {font-size:13px;max-width:85ch}
 @media(max-width:800px){
  .overview, .breakdown {grid-template-columns:1fr;gap:22px}
  .overview {padding:18px}
  .allowance {padding:16px 0 0;border:0;border-top:1px solid var(--fn-border)}
  th, td {padding:11px 10px}
 }
</style>
