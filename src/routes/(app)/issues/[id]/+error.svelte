<script>
 import { page } from '$app/state';
 import { issuesUrl } from '#lib/app/api.ts';
</script>

<section class="panel detail" aria-label="Issue error">
 <h1>{page.status === 404 ? 'Issue not found' : 'Could not load issue'}</h1>
 <p role="alert">{page.error?.message || 'Please try again.'}</p>
 <a class="secondary" href={issuesUrl('', page.url.search)}>Back to issues</a>
</section>
