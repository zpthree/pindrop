<script>
 import { page } from '$app/state';
 import { issuesUrl } from '#lib/app/api.ts';
</script>

<section class="panel detail" aria-label="Feedback error">
 <h1>{page.status === 404 ? 'Feedback not found' : 'Could not load feedback'}</h1>
 <p role="alert">{page.error?.message || 'Please try again.'}</p>
 <a class="secondary" href={issuesUrl('', page.url.search)}>Back to feedback</a>
</section>
