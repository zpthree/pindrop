<script lang="ts">
 import {mentionParts,type Mention} from './mentions';
 export let body:string;
 export let mentions:Mention[]=[];
 export let profileBase='/users/';
 export let external=false;
</script>
{#each mentionParts(body,mentions) as part}{#if part.userId}<a class="mention" href={profileBase+part.userId} target={external?'_blank':undefined} rel={external?'noreferrer':undefined}>{part.text}</a>{:else}{part.text}{/if}{/each}
<style>.mention{color:var(--fn-accent-ink);background:var(--fn-soft);font-weight:600;border-radius:4px;padding:1px 3px;text-decoration:none;overflow-wrap:anywhere}.mention:hover{text-decoration:underline}.mention:focus-visible{outline:2px solid var(--fn-focus);outline-offset:2px}</style>
