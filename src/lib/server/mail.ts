import type { NotificationRecord } from './store.js';
import {DEFAULT_BRANDING} from '../branding.js';
import {normalizeEmail} from './policy.js';
import {reviewEmailText,type ReviewEmail} from '../review-email.js';
import {notificationHtml,accessRequestHtml,accessApprovalHtml,emailImages,loginHtml,organizationInviteHtml,reviewEmailHtml} from '../email-html.js';
import {existsSync} from 'node:fs';
import {mkdir,writeFile,chmod,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

function cleanAppName(appName?:string){
 return (appName||DEFAULT_BRANDING.appName).replace(/[\r\n<>"]/g,' ').trim()||DEFAULT_BRANDING.appName;
}
export async function sendLogin(email:string,token:string,origin:string,code?:string,appName?:string,next?:string) {
 const brand=cleanAppName(appName);
 const link=`${origin}/?login=${encodeURIComponent(token)}`+(next?'&next='+encodeURIComponent(next):'');
 const text=`Open this single-use link within 15 minutes:\n${link}`+(code?`\n\nOr enter this one-time code: ${code}\nThe link and code expire together in 15 minutes. Requesting another email replaces both.`:'');
 return deliver(email,{subject:`Sign in to ${brand}`,appName:brand,text,html:loginHtml(brand,link,code),link,code});
}
export async function sendAccessRequest(email:string,origin:string) {
 const recipient=normalizeEmail(process.env.ACCESS_REQUEST_EMAIL?.trim() || process.env.BOOTSTRAP_ADMIN_EMAIL);
 const link=origin+'/settings/access-requests';
 const text=`${email} requested access to create an organization on pindrop.\n\nThis email address is unverified. Only the site owner can approve requests.\n${link}`;
 return deliver(recipient,{subject:'pindrop access request',text,html:accessRequestHtml(email,link)});
}
export async function sendAccessApproval(email:string,origin:string) {
 const link=origin+'/login?next=/organizations';
 const text=`Your pindrop request was approved. Sign in as ${email} to verify your email and create your own organization.\n\n${link}\n\nIf you didn’t request access, you can ignore this email.`;
 return deliver(email,{subject:'Your pindrop access request was approved',text,html:accessApprovalHtml(email,link),link});
}
export async function sendOrganizationInvite(email:string,name:string,origin:string) {
 const link=origin+'/login?next=/organizations';
 const text=`You’ve been invited to join ${name} on ${DEFAULT_BRANDING.appName}. Sign in as ${email} and choose Join within seven days.\n\n${link}\n\nIf you weren't expecting this invitation, you can ignore this email.`;
 return deliver(email,{subject:'Invitation to join '+cleanAppName(name)+' on '+DEFAULT_BRANDING.appName,text,html:organizationInviteHtml(name,email,link),link});
}
export async function sendReviewRequest(email:string,review:ReviewEmail){
 const brand=cleanAppName(review.appName);
 const message={...review,appName:brand};
 return deliver(email,{
  subject:'Review requested: '+review.projectName.replace(/[\r\n]/g,' '),appName:brand,
  text:reviewEmailText(message),html:reviewEmailHtml(message),link:review.reviewUrl
 });
}

// SvelteKit copies static assets into build/client in the standalone Node deployment.
const imageDir=resolve(existsSync('static/email')?'static/email':'build/client/email');
async function inlineImages(appName:string) {
 return Promise.all(emailImages(appName).map(async filename=>({
  filename,cid:filename+'@pindrop',contentType:'image/png',content:await readFile(resolve(imageDir,filename))
 })));
}

type Message = {subject:string;appName?:string;text:string;html:string;link?:string;code?:string};
async function deliver(email:string,message:Message) {
 const {subject,appName=DEFAULT_BRANDING.appName,text,html,...metadata}=message;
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
  const attachments=(await inlineImages(appName)).map(image=>({
   Filename:image.filename,ContentID:image.cid,ContentType:image.contentType,Content:image.content.toString('base64')
  }));
  const response=await fetch(base.origin+'/api/v1/send',{method:'POST',redirect:'error',headers:{Accept:'application/json','Content-Type':'application/json'},signal:AbortSignal.timeout(15_000),body:JSON.stringify({From:{Email:sender,Name:match?.[1]?.trim()||appName},To:[{Email:email}],Subject:subject,Text:text,HTML:html,Attachments:attachments,Tags:[mode==='staging'?'field-notes-staging':'field-notes-dev']})});
  if(!response.ok)throw new Error('Mailpit rejected captured email; real email was not attempted');
  const result=await response.json();if(typeof result.ID!=='string'||!result.ID.trim())throw new Error('Mailpit returned no captured message ID');
  return {transport:'mailpit' as const,id:result.ID};
 }
 if(process.env.DEV_FILE_MAIL==='true') {
  if(mode!=='development'||process.env.NODE_ENV!=='development'||process.env.PRIVATE_DEV_SETUP!=='true')throw new Error('File mail requires explicit private development setup');
  const dir=resolve(process.env.DEV_MAIL_DIR || '.private-mail');await mkdir(dir,{recursive:true,mode:0o700});await chmod(dir,0o700);
  let preview=html;
  for(const image of await inlineImages(appName)){
   preview=preview.replace('cid:'+image.cid,'data:'+image.contentType+';base64,'+image.content.toString('base64'));
  }
  await writeFile(resolve(dir,`${Date.now()}-${randomUUID()}.json`),JSON.stringify({to:email,subject,text,html:preview,...metadata}),{mode:0o600});return {transport:'file' as const};
 }
 if(mode==='test')throw new Error('Real email is disabled in test mode');
 const token=process.env.POSTMARK_SERVER_TOKEN?.trim();
 const from=process.env.MAIL_FROM?.trim();
 if(!token||!from)throw new Error('Email delivery requires POSTMARK_SERVER_TOKEN and MAIL_FROM');
 const attachments=(await inlineImages(appName)).map(image=>({
  Name:image.filename,ContentID:'cid:'+image.cid,ContentType:image.contentType,Content:image.content.toString('base64')
 }));
 const response=await fetch('https://api.postmarkapp.com/email',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(15_000),
  headers:{Accept:'application/json','Content-Type':'application/json','X-Postmark-Server-Token':token},
  body:JSON.stringify({
   From:from,To:email,Subject:subject,TextBody:text,HtmlBody:html,Attachments:attachments,
   TrackLinks:'None',TrackOpens:false
  })
 });
 if(!response.ok)throw new Error('Postmark rejected email (HTTP '+response.status+')');
 const result=await response.json().catch(()=>null);
 if(result?.ErrorCode!==0||typeof result.MessageID!=='string'||!result.MessageID.trim())
  throw new Error('Postmark did not confirm delivery');
 return {transport:'postmark' as const,id:result.MessageID};
}

export async function sendNotificationEmail(email:string, appName:string, frequency:'live'|'hourly'|'daily',
 items:Pick<NotificationRecord,'reportId'|'commentId'|'reportTitle'|'kind'>[], count:number) {
 const origin = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
 const brand = cleanAppName(appName);
 const entries = items.map(item => ({
  label: item.kind === 'mention' ? 'You were mentioned in a comment' : item.kind === 'newIssue' ? 'New issue' : 'You were assigned feedback',
  title: item.reportTitle,
  link: origin + '/inbox/' + item.reportId + (item.commentId ? '?comment=' + item.commentId + '#comment-' + item.commentId : '')
 }));
 const title = frequency === 'live' ? entries[0].label : (frequency === 'hourly' ? 'Hourly' : 'Daily') + ' digest';
 const subject = brand + ' · ' + title + (frequency === 'live' ? '' : ' (' + count + ')');
 const text = [title, ...entries.map(entry => entry.label + '\n' + entry.title + '\n' + entry.link),
  ...(count > entries.length ? [`Showing the latest ${entries.length} of ${count} notifications.`] : []),
  'View all notifications: ' + origin + '/notifications', 'Manage email notifications: ' + origin + '/settings/email-notifications'].join('\n\n');
 return deliver(email, {appName: brand, subject, text, html: notificationHtml(brand, title, entries, count, origin)});
}
