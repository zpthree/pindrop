import {normalizeEmail,Problem} from './policy.js';

export const accessDurations=[1,24,72,168] as const;
export function accessExpiry(hours:unknown=24,now=Date.now()) {
 if(typeof hours!=='number'||!accessDurations.includes(hours as typeof accessDurations[number]))throw new Problem(400,'Choose 1 hour, 24 hours, 3 days, or 7 days');
 return new Date(now+hours*60*60*1000);
}
export function approvalRules(input:unknown):string[] {
 if(!Array.isArray(input)||input.length<1||input.length>100)throw new Problem(400,'Provide 1–100 approved emails or domains');
 return [...new Set(input.map(value=>{
  if(typeof value!=='string')throw new Problem(400,'Invalid approved email or domain');
  const rule=value.trim().toLowerCase();
  if(rule.includes('@')&&!rule.startsWith('@'))return normalizeEmail(rule);
  const domain=rule.replace(/^@/,'');
  if(domain.length>253||!domain.includes('.')||!domain.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))throw new Problem(400,'Enter an exact email or domain, without wildcards or URLs');
  return '@'+domain;
 }))];
}
export function approvedExtensionEmail(input:unknown,rules:string[]) {
 let email:string;try{email=normalizeEmail(input);}catch{return false;}
 return rules.includes(email)||rules.includes('@'+email.split('@')[1]);
}

// Visitor and uploaded-file guides allow submissions only. Older file-only
// guides were stored as "extension" reviews, so check their pages too.
export function grantsExtensionAccess(invite: Record<string,unknown>) {
 if (invite.kind !== 'review') return invite.kind === undefined || invite.kind === 'portal';
 if (invite.reviewMode !== 'extension' || !Array.isArray(invite.reviewPages)) return false;
 if (invite.filesOnly !== undefined) return invite.filesOnly===false;
 const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
 return invite.reviewPages.some(page => {
  if (typeof page !== 'string' || !URL.canParse(page)) return false;
  const url = new URL(page);
  return ['http:', 'https:', 'file:'].includes(url.protocol) &&
   !(url.origin === portal && /^\/files\/[a-f0-9]{24}\/?$/.test(url.pathname));
 });
}
