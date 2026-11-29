import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedEmail, tokenIsLive } from '../src/lib/server/policy.js';
test('email domain allowlist is closed by default and exact; tokens expire', () => {
 assert.equal(allowedEmail('person@example.test', ''), false);
 assert.equal(allowedEmail('PERSON@example.test', 'example.test'), true);
 assert.equal(allowedEmail('x@evil-example.test', 'example.test'), false);
 assert.equal(allowedEmail('x@example.test.evil', 'example.test'), false);
 assert.equal(tokenIsLive({expiresAt:new Date(1001)}, 1000),true);
 assert.equal(tokenIsLive({expiresAt:new Date(1000)}, 1000),false);
});
test('email validation rejects header/address syntax consistently',()=>{
 for(const email of ['x,<y@example.test','x;y@example.test','x:y@example.test','a'.repeat(250)+'@example.test'])assert.equal(allowedEmail(email,'example.test'),false);
});
