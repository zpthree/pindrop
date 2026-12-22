<script lang="ts">
 import AuthPage from '#lib/app/AuthPage.svelte';

 export let data;
</script>

<AuthPage mode="signup" {data} />
