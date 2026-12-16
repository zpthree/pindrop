<script>
 import { page } from '$app/state';
</script>

<section class="panel detail" aria-label="Proof error">
 <h1>{page.status === 404 ? 'Proof not found' : 'Could not load proof'}</h1>
 <p role="alert">{page.error?.message || 'Please try again.'}</p>
 <a class="secondary" href="/proofs">Back to proofs</a>
</section>
