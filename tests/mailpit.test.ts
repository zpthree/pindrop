import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import {sendAccessRequest,sendLogin,sendOrganizationInvite,sendReviewRequest} from '../src/lib/server/mail.js';

async function isolated(env:Record<string,string>,run:()=>Promise<void>){
 const keys=['ACCESS_REQUEST_EMAIL','BOOTSTRAP_ADMIN_EMAIL','APP_ENV','NODE_ENV','MAILPIT_API_URL','DEV_FILE_MAIL','PRIVATE_DEV_SETUP','MAIL_FROM','SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASSWORD'];
 const before=Object.fromEntries(keys.map(k=>[k,process.env[k]]));const request=globalThis.fetch;const transport=nodemailer.createTransport;
 for(const key of keys)delete process.env[key];Object.assign(process.env,env);
 (nodemailer as any).createTransport=()=>{throw new Error('Real SMTP must not be attempted');};
 try{await run();}finally{globalThis.fetch=request;(nodemailer as any).createTransport=transport;for(const key of keys){if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key];}}
}

test('staging always captures sign-in mail in Mailpit, even in a production Node build',async()=>{
 await isolated({APP_ENV:'staging',NODE_ENV:'production',MAILPIT_API_URL:'http://mailpit:8025',DEV_FILE_MAIL:'true'},async()=>{
  let payload:any;let target='';globalThis.fetch=async(input:any,init:any)=>{target=String(input);payload=JSON.parse(init.body);assert.equal(init.redirect,'error');return Response.json({ID:'capture-id'});};
  await sendLogin('member@example.test','nonfunctional-test-token','https://staging.example.test','012345',undefined,'/inbox?projectId=abc');
  assert.ok(payload.HTML.includes('href="https://staging.example.test/?login=nonfunctional-test-token&amp;next=%2Finbox%3FprojectId%3Dabc"'));
  assert.match(payload.HTML,/>Sign in to pindrop<\/a>/);
  assert.match(payload.HTML,/>012345</);
  assert.match(payload.HTML,/15 minutes/);
  assert.equal(payload.Attachments.length,2);
  for(const image of payload.Attachments){
   assert.ok(payload.HTML.includes('src="cid:'+image.ContentID+'"'));
   assert.equal(image.ContentType,'image/png');
   assert.ok(image.Content.startsWith('iVBOR'));
  }
  assert.equal(target,'http://mailpit:8025/api/v1/send');assert.equal(payload.To[0].Email,'member@example.test');assert.deepEqual(payload.Tags,['field-notes-staging']);assert.match(payload.Text,/nonfunctional-test-token/);
 });
});
test('homepage access requests go only to the site administrator and contain no credentials',async()=>{
 await isolated({APP_ENV:'staging',MAILPIT_API_URL:'http://mailpit:8025'},async()=>{
  process.env.BOOTSTRAP_ADMIN_EMAIL='admin@example.test';
  process.env.ACCESS_REQUEST_EMAIL=' requests@example.test ';
  let payload:any;
  globalThis.fetch=async(_,init)=>{
   payload=JSON.parse(String(init?.body));
   return Response.json({ID:'access-request'});
  };
  await sendAccessRequest('sam&lee@example.test');
  assert.deepEqual(payload.To,[{Email:'requests@example.test'}]);
  assert.match(payload.Text,/sam&lee@example\.test/);
  assert.match(payload.HTML,/sam&amp;lee@example\.test/);
  assert.doesNotMatch(payload.HTML,/href=|one-time code/i);
 });
});
test('access requests default to the configured bootstrap admin when the inbox is blank',async()=>{
 await isolated({APP_ENV:'staging',MAILPIT_API_URL:'http://mailpit:8025',BOOTSTRAP_ADMIN_EMAIL:'admin@example.test',ACCESS_REQUEST_EMAIL:' '},async()=>{
  const recipients:unknown[]=[];
  globalThis.fetch=async(_,init)=>{
   recipients.push(JSON.parse(String(init?.body)).To);
   return Response.json({ID:'access-request'});
  };
  await sendAccessRequest('visitor@example.test');
  assert.deepEqual(recipients,[[{Email:'admin@example.test'}]]);
 });
});
test('access requests fail before delivery with a missing or invalid destination',async()=>{
 await isolated({APP_ENV:'staging',MAILPIT_API_URL:'http://mailpit:8025'},async()=>{
  globalThis.fetch=async()=>assert.fail('No message should be sent');
  await assert.rejects(sendAccessRequest('visitor@example.test'),/Invalid email/);
  process.env.BOOTSTRAP_ADMIN_EMAIL='admin@example.test';
  process.env.ACCESS_REQUEST_EMAIL='one@example.test,two@example.test';
  await assert.rejects(sendAccessRequest('visitor@example.test'),/Invalid email/);
 });
});
test('staging missing Mailpit configuration fails closed without SMTP',async()=>{
 await isolated({APP_ENV:'staging',NODE_ENV:'production',SMTP_HOST:'real.invalid',MAIL_FROM:'sender@example.test'},async()=>{await assert.rejects(sendLogin('member@example.test','inert','https://staging.example.test'),/Mailpit/);});
});
test('Mailpit rejection or missing capture ID never falls back to SMTP',async()=>{
 await isolated({APP_ENV:'staging',NODE_ENV:'production',MAILPIT_API_URL:'http://mailpit:8025'},async()=>{
  globalThis.fetch=async()=>new Response('unavailable',{status:503});await assert.rejects(sendLogin('member@example.test','inert','https://staging.example.test'),/Mailpit/);
  globalThis.fetch=async()=>Response.json({});await assert.rejects(sendLogin('member@example.test','inert','https://staging.example.test'),/Mailpit/);
 });
});
test('production cannot accidentally enable staging capture',async()=>{
 await isolated({APP_ENV:'production',NODE_ENV:'production',MAILPIT_API_URL:'http://mailpit:8025'},async()=>{await assert.rejects(sendLogin('member@example.test','inert','https://prod.example.test'),/Mailpit.*production|production.*Mailpit/);});
});
test('production retains TLS SMTP delivery when Mailpit is unset',async()=>{
 await isolated({APP_ENV:'production',NODE_ENV:'production',SMTP_HOST:'smtp.example.test',SMTP_PORT:'587',MAIL_FROM:'pindrop <sender@example.test>'},async()=>{
  let options:any,sent:any;globalThis.fetch=async()=>{throw new Error('Production must not call Mailpit');};
  (nodemailer as any).createTransport=(value:any)=>{options=value;return {sendMail:async(message:any)=>{sent=message;}};};
  await sendLogin('member@example.test','inert','https://prod.example.test');assert.equal(options.host,'smtp.example.test');assert.equal(options.requireTLS,true);assert.equal(sent.to,'member@example.test');
  assert.ok(sent.text.includes('https://prod.example.test/?login=inert'));
  assert.ok(sent.html.includes('href="https://prod.example.test/?login=inert"'));
  assert.doesNotMatch(sent.html,/enter this|your link and code/i);
  assert.equal(sent.attachments.length,2);
  for(const image of sent.attachments)assert.ok(sent.html.includes('cid:'+image.cid));
 });
});
test('Mailpit rejects credential-bearing or malformed destinations before sending',async()=>{
 for(const url of ['http://user:password@mailpit:8025','http://mailpit:8025?redirect=other','file:///tmp/mail']){
  await isolated({APP_ENV:'staging',NODE_ENV:'production',MAILPIT_API_URL:url},async()=>{globalThis.fetch=async()=>{throw new Error('Invalid destination reached fetch');};await assert.rejects(sendLogin('member@example.test','inert','https://staging.example.test'),/Mailpit URL/);});
 }
});

test('invitations and reviews include safe, branded HTML and a text fallback',async()=>{
 await isolated({APP_ENV:'staging',MAILPIT_API_URL:'http://mailpit:8025'},async()=>{
  const mail:any[]=[];
  globalThis.fetch=async(_input,init)=>{
   mail.push(JSON.parse(String(init?.body)));
   return Response.json({ID:'fixture'});
  };
  const email='member@example.test', origin='https://portal.example.test';
  await sendOrganizationInvite(email,'Arts & <Design>',origin);
  const [invite]=mail;
  assert.match(invite.HTML,/Arts &amp; &lt;Design&gt;/);
  assert.ok(invite.HTML.includes('href="'+origin+'/login?next=/organizations"'));
  assert.ok(invite.HTML.includes(email) && invite.Text.includes(email));

  const expiry=new Date('2027-01-25T09:00:00Z');
  const review={
   projectName:'Arts & <Design>',appName:'Studio & Co',pages:['file:///shared/brief.pdf'],
   reviewUrl:origin+'/join/demo',expiresAt:expiry.toISOString(),visitorFeedback:true,
   notes:'First line\n<img src="bad">',uploadedFiles:true
  };
  await sendReviewRequest(email,review);
  const {HTML,Text,Attachments}=mail[1];
  assert.ok(HTML.includes('href="'+review.reviewUrl+'"') && Text.includes(review.reviewUrl));
  assert.match(HTML,/Studio &amp; Co/);
  assert.match(HTML,/Arts &amp; &lt;Design&gt;/);
  assert.match(HTML,/First line<br>&lt;img src=&quot;bad&quot;&gt;/);
  assert.doesNotMatch(HTML,/<img src="bad"|href="file:|cid:pindrop.png/);
  assert.equal(Attachments.length,1);
  for(const part of [HTML,Text]){
   assert.match(part,/No account/);
   assert.doesNotMatch(part,/extension/i);
   assert.match(part,/Local files/);
   assert.match(part,/Select a file name in the review guide/);
  }
 });
});
