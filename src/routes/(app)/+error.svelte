<script>
 import {page} from '$app/stores';
</script>
<h2>Could not load this page</h2>
<p role="alert">{$page.error?.message||'Please try again.'}</p>
<a href="/inbox">Back to feedback</a>
