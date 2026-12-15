import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {sendLogin} from '../src/lib/server/mail.js';
process.loadEnvFile('.env');
assert.equal(process.env.APP_ENV,'staging');
assert.equal(process.env.DEV_FILE_MAIL,'false');
const origin=new URL(process.env.MAILPIT_API_URL!).origin;
const request=globalThis.fetch;
globalThis.fetch=(input,init)=>{
 const url=new URL(input instanceof Request?input.url:input);
 assert.equal(url.origin,origin,'Verification may only contact Mailpit');
 return request(input,{...init,redirect:'error'});
};
const recipient=`mailpit-check-${randomUUID()}@example.test`;
const result=await sendLogin(recipient,'inert-mailpit-check-not-a-real-login-credential',process.env.APP_ORIGIN!,'123456');
assert.equal(result?.transport,'mailpit');
assert.ok(result?.id);
try{
 const response=await fetch(origin+'/api/v1/message/'+encodeURIComponent(result.id));
 assert.equal(response.ok,true);const message=await response.json();
 assert.equal(message.ID,result.id);assert.equal(message.To[0].Address,recipient);assert.equal(message.Subject,'Sign in to pindrop');assert.ok(message.Tags.includes('field-notes-staging'));assert.ok(message.Text.includes('inert-mailpit-check-not-a-real-login-credential'));
 assert.ok(message.Text.includes('Or enter this one-time code: 123456'));
 assert.ok(message.Text.includes('expire together in 15 minutes'));
 assert.ok(message.HTML.includes('inert-mailpit-check-not-a-real-login-credential'));
 assert.ok(message.HTML.includes('>123456<'));
 assert.ok(message.HTML.includes('>Sign in to pindrop</a>'));
 const appOrigin=new URL(process.env.APP_ORIGIN!).origin;
 assert.equal(message.Inline.length,0);
 assert.equal(message.Attachments.length,0);
 assert.ok(message.HTML.includes('src="'+appOrigin+'/email/pindrop.png"'));
 assert.ok(message.HTML.includes('src="'+appOrigin+'/email/landscape.png"'));
 assert.ok(!message.HTML.includes('cid:'));
}finally{
 await fetch(origin+'/api/v1/messages',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({IDs:[result.id]})}).then(r=>assert.equal(r.ok,true));
}
assert.equal((await fetch(origin+'/api/v1/message/'+encodeURIComponent(result.id))).status,404);
console.log(JSON.stringify({status:'PASS',messageId:result.id,recipient,tag:'field-notes-staging',inertCodeAndLinkVerified:true,ownMessageDeleted:true}));
