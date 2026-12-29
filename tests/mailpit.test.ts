import test from 'node:test';
import assert from 'node:assert/strict';
import {sendNotificationEmail,sendAccessApproval,sendAccessRequest,sendLogin,sendOrganizationInvite,sendReviewRequest} from '../src/lib/server/mail.js';
import {reviewEmailHtml} from '../src/lib/email-html.js';

const production={
 APP_ENV:'production',NODE_ENV:'production',POSTMARK_SERVER_TOKEN:'synthetic-server-token',
 MAIL_FROM:'pindrop <sender@example.test>'
};

async function isolated(env:Record<string,string>,run:()=>Promise<void>){
 const keys=['ACCESS_REQUEST_EMAIL','BOOTSTRAP_ADMIN_EMAIL','APP_ENV','NODE_ENV','MAILPIT_API_URL','DEV_FILE_MAIL','PRIVATE_DEV_SETUP','MAIL_FROM','POSTMARK_SERVER_TOKEN'];
 const before=Object.fromEntries(keys.map(k=>[k,process.env[k]]));const request=globalThis.fetch;
 for(const key of keys)delete process.env[key];Object.assign(process.env,env);
 globalThis.fetch=async()=>assert.fail('Unexpected email request');
 try{await run();}finally{globalThis.fetch=request;for(const key of keys){if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key];}}
}

test('staging always captures sign-in mail in Mailpit, even in a production Node build',async()=>{
 await isolated({...production,APP_ENV:'staging',MAILPIT_API_URL:'http://mailpit:8025',DEV_FILE_MAIL:'true'},async()=>{
  let payload:any;let target='';globalThis.fetch=async(input:any,init:any)=>{target=String(input);payload=JSON.parse(init.body);assert.equal(init.redirect,'error');assert.ok(!new Headers(init.headers).has('X-Postmark-Server-Token'));return Response.json({ID:'capture-id'});};
  await sendLogin('member@example.test','nonfunctional-test-token','https://staging.example.test','012345',undefined,'/issues?projectId=abc');
  assert.ok(payload.HTML.includes('href="https://staging.example.test/?login=nonfunctional-test-token&amp;next=%2Fissues%3FprojectId%3Dabc"'));
  assert.match(payload.HTML,/>Sign in to pindrop<\/a>/);
  assert.match(payload.HTML,/>012345</);
  assert.match(payload.HTML,/15 minutes/);
  assert.equal(payload.Attachments,undefined);
  assert.ok(payload.HTML.includes('src="https://staging.example.test/email/pindrop.png"'));
  assert.ok(payload.HTML.includes('src="https://staging.example.test/email/landscape.png"'));
  assert.ok(!payload.HTML.includes('cid:'));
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
  await sendAccessRequest('sam&lee@example.test','https://portal.example.test');
  assert.deepEqual(payload.To,[{Email:'requests@example.test'}]);
  assert.match(payload.Text,/sam&lee@example\.test/);
  assert.match(payload.HTML,/sam&amp;lee@example\.test/);
  assert.ok(payload.HTML.includes('href="https://portal.example.test/settings/access-requests"'));
  assert.doesNotMatch(payload.HTML,/login=|one-time code/i);
 });
});
test('access requests default to the configured bootstrap admin when the inbox is blank',async()=>{
 await isolated({APP_ENV:'staging',MAILPIT_API_URL:'http://mailpit:8025',BOOTSTRAP_ADMIN_EMAIL:'admin@example.test',ACCESS_REQUEST_EMAIL:' '},async()=>{
  const recipients:unknown[]=[];
  globalThis.fetch=async(_,init)=>{
   recipients.push(JSON.parse(String(init?.body)).To);
   return Response.json({ID:'access-request'});
  };
  await sendAccessRequest('visitor@example.test','https://portal.example.test');
  assert.deepEqual(recipients,[[{Email:'admin@example.test'}]]);
 });
});
test('access requests fail before delivery with a missing or invalid destination',async()=>{
 await isolated({APP_ENV:'staging',MAILPIT_API_URL:'http://mailpit:8025'},async()=>{
  globalThis.fetch=async()=>assert.fail('No message should be sent');
  await assert.rejects(sendAccessRequest('visitor@example.test','https://portal.example.test'),/Invalid email/);
  process.env.BOOTSTRAP_ADMIN_EMAIL='admin@example.test';
  process.env.ACCESS_REQUEST_EMAIL='one@example.test,two@example.test';
  await assert.rejects(sendAccessRequest('visitor@example.test','https://portal.example.test'),/Invalid email/);
 });
});
test('staging missing Mailpit configuration fails closed without sending real mail',async()=>{
 await isolated({...production,APP_ENV:'staging'},async()=>{await assert.rejects(sendLogin('member@example.test','inert','https://staging.example.test'),/Mailpit/);});
});
test('Mailpit rejection or missing capture ID never falls back to the production API',async()=>{
 await isolated({...production,APP_ENV:'staging',MAILPIT_API_URL:'http://mailpit:8025'},async()=>{
  globalThis.fetch=async()=>new Response('unavailable',{status:503});await assert.rejects(sendLogin('member@example.test','inert','https://staging.example.test'),/Mailpit/);
  globalThis.fetch=async()=>Response.json({});await assert.rejects(sendLogin('member@example.test','inert','https://staging.example.test'),/Mailpit/);
 });
});
test('production cannot accidentally enable staging capture',async()=>{
 await isolated({APP_ENV:'production',NODE_ENV:'production',MAILPIT_API_URL:'http://mailpit:8025'},async()=>{await assert.rejects(sendLogin('member@example.test','inert','https://prod.example.test'),/Mailpit.*production|production.*Mailpit/);});
});
test('Postmark sends each transactional email with a text fallback and hosted images without attachments',async()=>{
 await isolated({...production,ACCESS_REQUEST_EMAIL:'admin@example.test'},async()=>{
  const messages:any[]=[];
  globalThis.fetch=async(input,init)=>{
   assert.equal(String(input),'https://api.postmarkapp.com/email');
   assert.equal(init?.method,'POST');
   assert.equal(init.redirect,'error');
   assert.ok(init.signal instanceof AbortSignal);
   const headers=new Headers(init.headers);
   assert.equal(headers.get('X-Postmark-Server-Token'),production.POSTMARK_SERVER_TOKEN);
   assert.equal(headers.get('Content-Type'),'application/json');
   assert.equal(headers.get('Accept'),'application/json');
   assert.ok(!String(init.body).includes(production.POSTMARK_SERVER_TOKEN));
   messages.push(JSON.parse(String(init.body)));
   return Response.json({ErrorCode:0,MessageID:'accepted-'+messages.length});
  };
  const email='member@example.test',origin='https://prod.example.test';
  assert.deepEqual(await sendLogin(email,'inert',origin,'012345'),{transport:'postmark',id:'accepted-1'});
  await sendAccessRequest('visitor@example.test',origin);
  await sendAccessApproval('visitor@example.test',origin);
  await sendOrganizationInvite(email,'Design',origin);
  await sendReviewRequest(email,{
   projectName:'Design',appName:'Studio',pages:[origin],notes:'',reviewUrl:origin+'/join/demo',expiresAt:null
  });
  assert.deepEqual(messages.map(m=>m.To),[email,'admin@example.test','visitor@example.test',email,email]);
  for(const message of messages){
   assert.equal(message.From,production.MAIL_FROM);
   assert.ok(message.Subject && message.TextBody && message.HtmlBody);
   assert.equal(message.TrackLinks,'None');
   assert.equal(message.TrackOpens,false);
   assert.equal(message.Attachments,undefined);
   assert.ok(!message.HtmlBody.includes('cid:'));
   assert.ok(message.HtmlBody.includes('src="'+origin+'/email/landscape.png"'));
  }
  const [login,access,approval,invite,review]=messages;
  for(const branded of [login,access,approval,invite]){
   assert.ok(branded.HtmlBody.includes('src="'+origin+'/email/pindrop.png"'));
  }
  assert.ok(!review.HtmlBody.includes('/email/pindrop.png'));
  assert.ok(login.TextBody.includes(origin+'/?login=inert'));
  assert.ok(login.HtmlBody.includes('href="'+origin+'/?login=inert"'));
  assert.match(login.HtmlBody,/>012345</);
  assert.match(access.TextBody,/visitor@example.test/);
  assert.ok(approval.HtmlBody.includes(origin+'/login?next=/organizations'));
  assert.doesNotMatch(approval.TextBody+approval.HtmlBody,/login=|one-time code/i);
  assert.ok(invite.HtmlBody.includes(origin+'/login?next=/organizations'));
  assert.ok(review.HtmlBody.includes(origin+'/join/demo'));
 });
});

test('Postmark requires credentials and a sender and stays disabled in test mode',async()=>{
 const send=()=>sendLogin('member@example.test','inert','https://prod.example.test');
 for(const env of [{...production,POSTMARK_SERVER_TOKEN:' '},{...production,MAIL_FROM:''}]){
  await isolated(env,async()=>{await assert.rejects(send(),/POSTMARK_SERVER_TOKEN and MAIL_FROM/);});
 }
 await isolated({...production,APP_ENV:'test'},async()=>{await assert.rejects(send(),/disabled in test mode/);});
});

test('Postmark failures and incomplete responses never count as sent',async()=>{
 await isolated(production,async()=>{
  for(const response of [
   Response.json({ErrorCode:10,Message:'private provider details'},{status:401}),
   Response.json({ErrorCode:300,MessageID:'rejected'}),
   Response.json({ErrorCode:0,MessageID:' '}),
   Response.json({MessageID:'missing-status'}),
   new Response('invalid response')
  ]){
   let calls=0;
   globalThis.fetch=async()=>{calls++;return response;};
   await assert.rejects(sendLogin('member@example.test','inert','https://prod.example.test'),{
    message:/^Postmark (rejected email \(HTTP 401\)|did not confirm delivery)$/
   });
   assert.equal(calls,1);
  }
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
   reviewUrl:origin+'/join/demo',expiresAt:expiry.toISOString(),
   notes:'First line\n<img src="bad">',uploadedFiles:true
  };
  await sendReviewRequest(email,review);
  const {HTML,Text,Attachments}=mail[1];
  assert.ok(HTML.includes('href="'+review.reviewUrl+'"') && Text.includes(review.reviewUrl));
  assert.match(HTML,/Studio &amp; Co/);
  assert.match(HTML,/Arts &amp; &lt;Design&gt;/);
  assert.match(HTML,/First line<br>&lt;img src=&quot;bad&quot;&gt;/);
  assert.doesNotMatch(HTML,/<img src="bad"|href="file:|cid:|pindrop\.png/);
  assert.ok(HTML.includes('src="'+origin+'/email/landscape.png"'));
  assert.equal(Attachments,undefined);
  for(const part of [HTML,Text]){
   assert.match(part,/No account/);
   assert.doesNotMatch(part,/extension/i);
   assert.match(part,/Local files/);
   assert.match(part,/Select a file name in the review guide/);
  }
  const preview=reviewEmailHtml({projectName:'Design',pages:['[Page URL]'],notes:'',reviewUrl:'',expiresAt:null},true);
  assert.ok(preview.includes('src="/email/pindrop.png"') && preview.includes('src="/email/landscape.png"'));
 });
});

test('Postmark rejects control characters and notification links encode each ID',async()=>{
 await isolated(production,async()=>{
  const email='member@example.test',origin='https://portal.example.test';
  await assert.rejects(sendLogin('member\x01@example.test','token',origin),/Invalid email header/);
  await assert.rejects(sendLogin(email,'token',origin,undefined,'Acme\x7f'),/Invalid email app name/);
  await sendNotificationEmail(email,'Studio','live',[],0);
  let text='';
  globalThis.fetch=async(_,init)=>{text=JSON.parse(String(init?.body)).TextBody;return Response.json({ErrorCode:0,MessageID:'ok'});};
  await sendNotificationEmail(email,'Studio','live',[{kind:'mention',reportId:'a/b',commentId:'c#d',reportTitle:'Title'}],1);
  assert.ok(text.includes('/issues/a%2Fb?comment=c%23d#comment-c%23d'));
 });
});
