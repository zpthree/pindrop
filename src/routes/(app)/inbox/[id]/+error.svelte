<script>
 import { page } from '$app/stores';
 import { inboxUrl } from '$lib/app/api';
</script>

<section class="panel detail" aria-label="Feedback error">
 <h1>{$page.status === 404 ? 'Feedback not found' : 'Could not load feedback'}</h1>
 <p role="alert">{$page.error?.message || 'Please try again.'}</p>
 <a class="secondary" href={inboxUrl('', $page.url.search)}>Back to feedback</a>
</section>
