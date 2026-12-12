import test from 'node:test';
import assert from 'node:assert/strict';
import {inboxUrl,loginDestination} from '../src/lib/app/api.js';

test('feedback URLs retain filters and login returns only to local dashboard routes',()=>{
 assert.equal(inboxUrl('abc','projectId=123&q=button'),'/inbox/abc?projectId=123&q=button');
 assert.equal(inboxUrl('','?status=open'),'/inbox?status=open');
 for(const path of ['/projects','/notifications','/notifications?filter=unread','/api-access','/settings','/settings/profile','/settings/appearance','/settings/account','/settings/organization','/settings/organization/members','/settings/white-labeling','/settings/api-access','/settings/mcp-access','/settings/reviews','/inbox/abc?status=open','/users/'+ 'a'.repeat(24)+'?page=2'])assert.equal(loginDestination(path),path);
 for(const path of [null,'/devices','/settings/devices','/settings/invitations','https://evil.test','//evil.test','/\\evil.test','/login?next=/login','/api/me','/join/token'])assert.equal(loginDestination(path),'/inbox');
});

test('browser sign-in only resumes a local callback with one valid state',()=>{
 const callback='/auth/extension-callback?state='+'a'.repeat(64);
 assert.equal(loginDestination(callback),callback);
 for(const path of ['https://evil.test'+callback,callback+'&state=bad',callback+'#token=bad',callback.slice(0,-1)])assert.equal(loginDestination(path),'/inbox');
});
