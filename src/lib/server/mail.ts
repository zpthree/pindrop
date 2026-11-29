import nodemailer from 'nodemailer';
import {reviewEmailText,type ReviewEmail} from '../review-email.js';
import {mkdir,writeFile,chmod} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

function cleanAppName(appName?:string){
 return (appName||'Field Notes').replace(/[\r\n<>"]/g,' ').trim()||'Field Notes';
}
export async function sendLogin(email:string,token:string,origin:string,code?:string,appName?:string) {
 const brand=cleanAppName(appName);
 const link=`${origin}/?login=${encodeURIComponent(token)}`;
 const text=`Open this single-use link within 15 minutes:\n${link}`+(code?`\n\nOr enter this one-time code: ${code}\nThe link and code expire together in 15 minutes. Requesting another email replaces both.`:'');
 return deliver(email,text,{link,code},`Sign in to ${brand}`,brand);
}
export async function sendExtensionCode(email:string,code:string,expiresAt:Date,portal:string,appName?:string) {
 const brand=cleanAppName(appName);
 return deliver(email,`Your ${brand} extension sign-in code: ${code}\n\nEnter your email and this code in the extension. Portal: ${portal}\nCode and access expire at ${expiresAt.toISOString()}. This code works once. Requesting another code replaces the previous code.`,{code},`Sign in to ${brand}`,brand);
}
export async function sendReviewRequest(email:string,review:ReviewEmail){
 const brand=cleanAppName(review.appName);
 return deliver(email,reviewEmailText({...review,appName:brand}),{link:review.reviewUrl},'Review requested: '+review.projectName.replace(/[\r\n]/g,' '),brand);
}
async function deliver(email:string,text:string,metadata:{link?:string;code?:string},subject='Sign in to Field Notes',appName='Field Notes') {
 const mode=process.env.APP_ENV?.trim()||(process.env.NODE_ENV==='production'?'production':'development');
 if(!['development','staging','production','test'].includes(mode))throw new Error('Invalid APP_ENV');
 const mailpit=process.env.MAILPIT_API_URL?.trim();
 if(mode==='staging'||mailpit){
  if(mode==='production'||mode==='test')throw new Error('Mailpit is not allowed in production or test mode');
  if(!mailpit)throw new Error('Staging requires Mailpit (MAILPIT_API_URL); real email is disabled');
  let base:URL;try{base=new URL(mailpit);}catch{throw new Error('Mailpit URL is invalid');}
  if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.search||base.hash||base.pathname!=='/')throw new Error('Mailpit URL must be a plain HTTP(S) origin');
  const from=process.env.MAIL_FROM?.trim()||`${appName} <staging@example.test>`;
  const match=from.match(/^(.*?)\s*<([^<>]+)>$/);const sender=match?.[2]||from;
  if(/[\r\n]/.test(from+email)||!/^[^\s<>@,]+@[^\s<>@,]+$/.test(sender)||!/^[^\s<>@,]+@[^\s<>@,]+$/.test(email))throw new Error('Invalid Mailpit email address');
  const response=await fetch(base.origin+'/api/v1/send',{method:'POST',redirect:'error',headers:{Accept:'application/json','Content-Type':'application/json'},signal:AbortSignal.timeout(15_000),body:JSON.stringify({From:{Email:sender,Name:match?.[1]?.trim()||appName},To:[{Email:email}],Subject:subject,Text:text,Tags:[mode==='staging'?'field-notes-staging':'field-notes-dev']})});
  if(!response.ok)throw new Error('Mailpit rejected captured email; real email was not attempted');
  const result=await response.json();if(typeof result.ID!=='string'||!result.ID.trim())throw new Error('Mailpit returned no captured message ID');
  return {transport:'mailpit' as const,id:result.ID};
 }
 if(process.env.DEV_FILE_MAIL==='true') {
  if(mode!=='development'||process.env.NODE_ENV!=='development'||process.env.PRIVATE_DEV_SETUP!=='true')throw new Error('File mail requires explicit private development setup');
  const dir=resolve('.private-mail');await mkdir(dir,{recursive:true,mode:0o700});await chmod(dir,0o700);
  await writeFile(resolve(dir,`${Date.now()}-${randomUUID()}.json`),JSON.stringify({to:email,subject,text,...metadata}),{mode:0o600});return {transport:'file' as const};
 }
 if(!process.env.SMTP_HOST||!process.env.MAIL_FROM)throw new Error('Mail is not configured');
 const transport=nodemailer.createTransport({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT||587),secure:process.env.SMTP_SECURE==='true',requireTLS:process.env.SMTP_SECURE!=='true',auth:process.env.SMTP_USER?{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD}:undefined});
 const result=await transport.sendMail({from:process.env.MAIL_FROM,to:email,subject,text});
 return {transport:'smtp' as const,id:result?.messageId};
}
