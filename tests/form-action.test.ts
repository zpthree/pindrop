import test from 'node:test';
import assert from 'node:assert/strict';
import { get } from 'svelte/store';
import { createFormAction } from '../src/lib/app/action.js';

test('form messages are local and stale notices clear on failure and retry', async () => {
 const form = createFormAction();
 const other = createFormAction();
 await form.run(async () => 'Saved');
 assert.equal(get(form).notice, 'Saved');
 const failed = form.run(async () => { throw new Error('Update failed'); });
 assert.deepEqual(get(form), { busy: true, error: '', notice: '' });
 assert.deepEqual(get(other), { busy: false, error: '', notice: '' });
 await failed;
 assert.deepEqual(get(form), { busy: false, error: 'Update failed', notice: '' });
 await form.run(async () => 'Saved again');
 assert.deepEqual(get(form), { busy: false, error: '', notice: 'Saved again' });
 form.clear();
 assert.deepEqual(get(form), get(other));
});
