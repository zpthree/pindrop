<script lang="ts">
 import ThemeToggle from './ThemeToggle.svelte';
 import { theme } from './theme';
</script>

<ThemeToggle value={$theme} onChange={theme.set} />
