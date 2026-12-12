<script lang="ts">
 import { theme } from '#lib/theme.ts';
 import ThemeCards from '#lib/app/ThemeCards.svelte';
</script>

<section id="appearance" class="settings-section" aria-labelledby="appearance-heading">
 <h1 id="appearance-heading">Appearance</h1>
 <p class="section-lead">Choose light, dark, or follow your system’s appearance.</p>

 <ThemeCards value={$theme} onChange={theme.set} />

 <small class="field-hint">Your preference is saved in this browser. Auto follows your system theme.</small>
</section>
