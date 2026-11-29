import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import {sendLogin} from '../src/lib/server/mail.js';

async function isolated(env:Record<string,string>,run:()=>Promise<void>){
 const keys=['APP_ENV','NODE_ENV','MAILPIT_API_URL','DEV_FILE_MAIL','PRIVATE_DEV_SETUP','MAIL_FROM','SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASSWORD'];
 const before=Object.fromEntries(keys.map(k=>[k,process.env[k]]));const request=globalThis.fetch;const transport=nodemailer.createTransport;
 for(const key of keys)delete process.env[key];Object.assign(process.env,env);
 (nodemailer as any).createTransport=()=>{throw new Error('Real SMTP must not be attempted');};
 try{await run();}finally{globalThis.fetch=request;(nodemailer as any).createTransport=transport;for(const key of keys){if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key];}}
}

test('staging always captures sign-in mail in Mailpit, even in a production Node build',async()=>{
 await isolated({APP_ENV:'staging',NODE_ENV:'production',MAILPIT_API_URL:'http://mailpit:8025',DEV_FILE_MAIL:'true'},async()=>{
  let payload:any;let target='';globalThis.fetch=async(input:any,init:any)=>{target=String(input);payload=JSON.parse(init.body);assert.equal(init.redirect,'error');return Response.json({ID:'capture-id'});};
  await sendLogin('member@example.test','nonfunctional-test-token','https://staging.example.test');
  assert.equal(target,'http://mailpit:8025/api/v1/send');assert.equal(payload.To[0].Email,'member@example.test');assert.deepEqual(payload.Tags,['field-notes-staging']);assert.match(payload.Text,/nonfunctional-test-token/);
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
 await isolated({APP_ENV:'production',NODE_ENV:'production',SMTP_HOST:'smtp.example.test',SMTP_PORT:'587',MAIL_FROM:'Field Notes <sender@example.test>'},async()=>{
  let options:any,sent:any;globalThis.fetch=async()=>{throw new Error('Production must not call Mailpit');};
  (nodemailer as any).createTransport=(value:any)=>{options=value;return {sendMail:async(message:any)=>{sent=message;}};};
  await sendLogin('member@example.test','inert','https://prod.example.test');assert.equal(options.host,'smtp.example.test');assert.equal(options.requireTLS,true);assert.equal(sent.to,'member@example.test');
 });
});
test('Mailpit rejects credential-bearing or malformed destinations before sending',async()=>{
 for(const url of ['http://user:password@mailpit:8025','http://mailpit:8025?redirect=other','file:///tmp/mail']){
  await isolated({APP_ENV:'staging',NODE_ENV:'production',MAILPIT_API_URL:url},async()=>{globalThis.fetch=async()=>{throw new Error('Invalid destination reached fetch');};await assert.rejects(sendLogin('member@example.test','inert','https://staging.example.test'),/Mailpit URL/);});
 }
});
