import test from 'node:test';
import assert from 'node:assert/strict';
import {issuesUrl,loginDestination,sessionDestination,responseData,requestedPage} from '../src/lib/app/api.js';

test('issue URLs retain filters and login returns only to local dashboard routes',()=>{
 assert.equal(issuesUrl('abc','projectId=123&q=button'),'/issues/abc?projectId=123&q=button');
 assert.equal(issuesUrl('','?status=open'),'/issues?status=open');
 for(const path of ['/projects','/notifications','/notifications?filter=unread','/api-access','/settings','/settings/profile','/settings/appearance','/settings/account','/settings/email-notifications','/settings/organization','/settings/organization/members','/settings/white-labeling','/settings/api-access','/settings/mcp-access','/settings/reviews','/issues/abc?status=open','/inbox/abc?status=open','/users/'+ 'a'.repeat(24)+'?page=2'])assert.equal(loginDestination(path),path);
 for(const path of [null,'/devices','/settings/devices','/settings/invitations','https://evil.test','//evil.test','/\\evil.test','/login?next=/login','/api/me','/join/token'])assert.equal(loginDestination(path),'/issues');
});

test('browser sign-in only resumes a local callback with one valid state',()=>{
 assert.equal(sessionDestination(null,true),'/organizations');
 const consent='/oauth/authorize?client_id=abc&state=xyz';
 assert.equal(sessionDestination(consent,true),'/organizations?next='+encodeURIComponent(consent));
 const callback='/auth/extension-callback?state='+'a'.repeat(64);
 assert.equal(loginDestination(callback),callback);
 for(const path of ['https://evil.test'+callback,callback+'&state=bad',callback+'#token=bad',callback.slice(0,-1)])assert.equal(loginDestination(path),'/issues');
});

test('invalid pages and proxy responses provide usable defaults',async()=>{
 for(const page of ['-1','0','1.2','abc','1e30'])assert.equal(requestedPage(new URL('https://portal.test/issues?page='+page)),1);
 assert.equal(requestedPage(new URL('https://portal.test/issues?page=2')),2);
 assert.match((await responseData(new Response('<html>Gateway error</html>',{status:502}))).error,/502/);
 assert.match((await responseData(new Response('Forbidden',{status:403}))).error,/Access denied/);
 await assert.rejects(responseData(new Response('bad data')),/Unexpected server response/);
});

test('a pending form cannot be reset or submitted twice by a copy action',async()=>{
 const {createFormAction}=await import('../src/lib/app/action.js');
 const action=createFormAction();
 let busy=false,called=false,finish!:()=>void;
 const unsubscribe=action.subscribe(state=>busy=state.busy);
 const run=action.run(()=>new Promise<void>(resolve=>finish=resolve));
 action.clear();
 await action.copy('text','Copied');
 await action.run(async()=>{called=true;});
 assert.equal(busy,true);
 assert.equal(called,false);
 finish();await run;
 assert.equal(busy,false);
 unsubscribe();
});
