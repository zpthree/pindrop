<script>
 import {page} from '$app/state';
</script>
<h2>Could not load this page</h2>
<p role="alert">{page.error?.message||'Please try again.'}</p>
<a href="/issues">Back to feedback</a>
