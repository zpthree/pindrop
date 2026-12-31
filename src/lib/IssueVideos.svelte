<script lang="ts">
 import { formatDate } from '#lib/app/feedback.ts';
 import { fileViewerUrl, formatFileSize } from '#lib/file-feedback.ts';

 type IssueVideoItem = {
  fileId: string;
  name: string;
  mimeType: string;
  size: number;
  caption?: string;
  authorId: string;
  createdAt: string;
 };

 export let videos: IssueVideoItem[] = [];
 export let person: (id: string) => string;
 export let guest = false;
</script>

{#if videos.length}
 <section class="issue-videos" aria-label={videos.length === 1 ? 'Attached video' : 'Attached videos'}>
  <div class="videos-head">
   <strong>{videos.length === 1 ? 'Video' : `Videos (${videos.length})`}</strong>
  </div>
  <div class="videos-list">
   {#each videos as video (video.fileId)}
    {@const contentHref = '/files/' + encodeURIComponent(video.fileId) + '/content'}
    {@const viewerHref = fileViewerUrl(video.fileId)}
    <article class="video-card">
     <div class="video-frame">
      <!-- svelte-ignore a11y_media_has_caption -->
      <video src={contentHref} controls playsinline preload="metadata"></video>
     </div>
     <div class="video-meta">
      <div class="video-info">
       {#if video.caption}
        <strong class="video-caption">{video.caption}</strong>
       {/if}
       <small>
        <code>{video.name}</code>
        {#if video.size > 0} · {formatFileSize(video.size)}{/if}
        {#if video.authorId} · {person(video.authorId)}{/if}
        {#if video.createdAt} · <time datetime={video.createdAt}>{formatDate(video.createdAt)}</time>{/if}
       </small>
      </div>
      {#if !guest}
       <a class="secondary video-link" href={viewerHref}>Open in file viewer</a>
      {/if}
     </div>
    </article>
   {/each}
  </div>
 </section>
{/if}

<style>
 .issue-videos {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 16px;
 }
 .videos-head {
  font-size: 13px;
  color: var(--fn-ink);
 }
 .videos-list {
  display: grid;
  gap: 14px;
 }
 .video-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
  background: var(--fn-canvas);
 }
 .video-frame {
  border-radius: calc(var(--fn-radius) - 2px);
  overflow: hidden;
  background: #000;
  line-height: 0;
 }
 .video-frame video {
  display: block;
  width: 100%;
  max-height: min(60dvh, 560px);
  background: #000;
 }
 .video-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
 }
 .video-info {
  min-width: 0;
 }
 .video-caption {
  display: block;
  font-size: 13px;
  color: var(--fn-ink);
  margin-bottom: 2px;
 }
 .video-link {
  display: inline-flex;
  align-items: center;
  padding: 6px 10px;
  border-radius: var(--fn-radius);
  font-size: 12px;
  font-weight: 550;
  text-decoration: none;
  white-space: nowrap;
 }
 .video-link:hover {
  background: var(--fn-soft);
 }
</style>
