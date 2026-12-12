<script lang="ts">
 import './status-tag.css';
 import { statusLabels } from './feedback';

 export let status: string;
 export let live = false;
</script>

<span class="status-tag" data-status={status} aria-live={live ? 'polite' : undefined}>{statusLabels[status] || status.replace('_', ' ')}</span>
