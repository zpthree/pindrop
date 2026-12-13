<script lang="ts">
 import NotificationSettings from '#lib/app/NotificationSettings.svelte';
 import type { PageData } from './$types';

 export let data: PageData;
</script>

{#key data.organization.id + data.user._id}
 <NotificationSettings scope="personal" settings={data.notificationSettings}
  userId={data.user._id} organizationId={data.organization.id} />
{/key}
