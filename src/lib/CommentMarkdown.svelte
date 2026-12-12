<script lang="ts">
 import { renderComment } from './comment-markdown';
 import type { Mention } from './mentions';
 import './comment-markdown.css';

 export let body: string;
 export let mentions: Mention[] = [];
 export let profileBase = '/users/';
 export let docId: string;
 export let linkImages = false;
</script>

<div class="comment-markdown">{@html renderComment(body, mentions, docId, profileBase, linkImages)}</div>
