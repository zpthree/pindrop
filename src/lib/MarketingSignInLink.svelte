<script lang="ts">
 export let outline = false;
 export let href = '/login';
</script>

<a class="marketing-button" class:outline {href}>
 {outline ? 'Sign in' : 'Sign in to pindrop'}
 <span aria-hidden="true">{outline ? '↗' : '→'}</span>
</a>

<style>
 a:not(.outline) span {font-size:22px;line-height:1}
</style>
