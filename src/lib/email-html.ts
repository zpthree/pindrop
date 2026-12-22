import { DEFAULT_BRANDING } from './branding.js';
import { reviewInstructions, type ReviewEmail } from './review-email.js';

const ink = '#2a2324';
const body = '#5e5556';
const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif";
const paragraph = `margin:0;color:${body};font-size:16px;line-height:24px`;
const small = `margin:0;color:${body};font-size:14px;line-height:21px`;
const heading = `margin:24px 0 8px;color:${ink};font-size:17px;line-height:24px`;

function escape(value: string) {
 return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function href(url: string) {
 if (!/^https?:\/\//i.test(url)) throw new Error('Expected an HTTP(S) email link');
 return escape(url);
}

function dateLabel(value: string | Date) {
 return new Date(value).toLocaleString('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  timeZone: 'UTC', timeZoneName: 'short'
 });
}

function button(label: string, url: string) {
 return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:24px">
  <tr><td align="center" bgcolor="${ink}" style="border-radius:40px">
   <a ${url ? `href="${href(url)}"` : ''} style="display:block;border:14px solid ${ink};border-radius:40px;color:#ffffff;font-size:16px;line-height:22px;font-weight:700;text-decoration:none">${escape(label)}</a>
  </td></tr>
 </table>`;
}

function codeBlock(code: string) {
 return `<div dir="ltr" style="margin-top:12px;padding:14px 0 14px 5px;background:#f7efef;border:1px solid #e7dede;border-radius:12px;font-family:'Courier New',monospace;font-size:30px;line-height:38px;font-weight:700;letter-spacing:5px;color:${ink}">${escape(code)}</div>`;
}

function originOf(url: string) {
 if (!/^https?:\/\//i.test(url)) throw new Error('Expected an HTTP(S) email link');
 return new URL(url).origin;
}

function layout(brand: string, preheader: string, title: string, content: string, footer: string, origin?: string) {
 const base = origin ? originOf(origin) : '';
 const image = (file: string) => escape(`${base}/email/${file}`);
 const logo = brand === DEFAULT_BRANDING.appName
  ? `<img src="${image('pindrop.png')}" width="131" alt="pindrop" style="display:block;margin:auto;border:0">`
  : escape(brand);
 return `<!doctype html>
<html lang="en">
<head>
 <meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${escape(brand)}</title>
</head>
<body style="margin:0;padding:0;background:#faf8f8">
 <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escape(preheader)}</div>
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#faf8f8">
  <tr><td align="center" style="padding:32px 12px">
   <!--[if mso]><table role="presentation" width="520" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
   <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;table-layout:fixed">
    <tr><td align="center" style="${font};padding-bottom:24px;color:${ink};font-size:24px;font-weight:700;overflow-wrap:anywhere">${logo}</td></tr>
    <tr><td bgcolor="#ffffff" style="border:1px solid #e7dede;border-radius:16px">
     <img src="${image('landscape.png')}" alt="" width="518" style="display:block;width:100%;height:auto;border:0;border-radius:15px 15px 0 0">
     <div style="${font};padding:30px 7%;text-align:center;color:${ink};overflow-wrap:anywhere">
      <h1 style="margin:0 0 12px;font-size:30px;line-height:36px;letter-spacing:-1px">${escape(title)}</h1>
      ${content}
      <div style="margin-top:24px;padding-top:20px;border-top:1px dashed #cdbebe">
       <p style="${small}">${escape(footer)}</p>
      </div>
     </div>
    </td></tr>
   </table>
   <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
 </table>
</body>
</html>`;
}

export function loginHtml(brand: string, link: string, code?: string, signup = false) {
 const expiry = code ? 'Your link and code expire in 15 minutes.' : 'Your link expires in 15 minutes.';
 const title = signup ? 'Verify your email' : 'Welcome back';
 const copy = signup
  ? 'Use this one-time link to verify your email and continue setting up your team.'
  : 'Use this one-time link to sign in.';
 const cta = signup ? 'Verify email' : 'Sign in to ' + brand;
 return layout(brand, expiry, title,
  `<p style="${paragraph}">${copy}</p>
   ${button(cta, link)}
   ${code ? `<p style="${paragraph};margin-top:24px">Or enter this one-time code</p>${codeBlock(code)}` : ''}
   <p style="${small};margin-top:16px">${expiry}<br>Only the latest email works.</p>`,
  'If you didn’t request this email, you can safely ignore it.', link);
}

export function accessRequestHtml(email: string, link: string) {
 return layout(DEFAULT_BRANDING.appName, 'A visitor requested access to pindrop.', 'Access request',
  `<p style="${paragraph}"><strong>${escape(email)}</strong> requested access to create an organization on pindrop.</p>
   ${button('Review requests', link)}`,
  'This email address is unverified. Only the site owner can approve requests.', link);
}

export function accessApprovalHtml(email: string, link: string) {
 return layout(DEFAULT_BRANDING.appName, 'Your pindrop request was approved.', 'You’re approved',
  `<p style="${paragraph}">Sign in as <strong>${escape(email)}</strong> to verify your email and create your own organization.</p>
   ${button('Sign in to pindrop', link)}`,
  'If you didn’t request access, you can ignore this email.', link);
}

export function organizationInviteHtml(name: string, email: string, link: string) {
 const brand = DEFAULT_BRANDING.appName;
 return layout(brand, `Join ${name} on ${brand} within seven days.`, 'You’re invited',
  `<p style="${paragraph}">Join <strong>${escape(name)}</strong> on ${brand}.</p>
   <p style="${paragraph};margin-top:12px">Sign in as <strong>${escape(email)}</strong> and choose <strong>Join</strong> within seven days.</p>
   ${button('View invitation', link)}`,
  'If you weren’t expecting this invitation, you can ignore it.', link);
}

export function reviewEmailHtml(review: ReviewEmail, preview = false) {
 const brand = review.appName || DEFAULT_BRANDING.appName;
 const {localFiles, uploadedFiles, connectedFiles, steps} = reviewInstructions(review);
 const labels = review.pageLabels ?? review.pages;
 const pages = labels.map((label, i) => {
  const link = review.pageLinks?.[i];
  const validLink = Boolean(link && /^https?:\/\//i.test(link));
  const item = validLink
   ? (preview
    ? `<a style="color:${ink};text-decoration:underline">${escape(label)}</a>`
    : `<a href="${href(link!)}" style="color:${ink}">${escape(label)}</a>`)
   : escape(label);
  return `<li style="margin:4px 0;overflow-wrap:anywhere">${item}</li>`;
 }).join('');
 const instructions = steps.map(step => `<li style="margin:6px 0">${escape(step)}</li>`).join('');
 return layout(brand, `Please review ${review.projectName}.`, 'Review requested',
  `<p style="${paragraph}">${escape(review.projectName)}</p>
   ${button('Open review guide', preview ? '' : review.reviewUrl)}
   <div style="text-align:left">
    ${review.notes ? `<h2 style="${heading}">What to review</h2><p style="${paragraph}">${escape(review.notes).replace(/\r?\n/g, '<br>')}</p>` : ''}
    <h2 style="${heading}">${review.filesOnly ? 'Files to review' : 'Pages and files'}</h2>
    ${pages ? `<ol style="${small};padding-left:22px">${pages}</ol>` : ''}
    ${connectedFiles ? `<p style="${small};margin-top:12px">${escape(connectedFiles)}</p>` : ''}
    ${localFiles ? `<p style="${small};margin-top:12px">${escape(localFiles)}</p>` : ''}
    <h2 style="${heading}">How to leave feedback</h2>
    ${uploadedFiles ? `<p style="${small};margin-bottom:12px">${escape(uploadedFiles)}</p>` : ''}
    <ol style="${small};padding-left:22px">${instructions}</ol>
   </div>`,
  `The review guide is available until ${review.expiresAt ? dateLabel(review.expiresAt) : 'revoked'}.`, preview ? undefined : review.reviewUrl);
}

export type NotificationEntry = { label: string; title: string; link: string };

export function notificationHtml(brand: string, title: string, entries: NotificationEntry[], count: number, origin: string) {
 const rows = entries.map(entry => `<p style="${paragraph};margin-top:16px;text-align:left">
  ${escape(entry.label)}<br><a style="color:${ink};font-weight:600" href="${href(entry.link)}">${escape(entry.title)}</a></p>`).join('');
 const summary = count > entries.length ? `<p style="${small};margin-top:16px">Showing the latest ${entries.length} of ${count} notifications.</p>` : '';
 return layout(brand, title, title, rows + summary + button('View notifications', origin + '/notifications') +
  `<p style="${small};margin-top:18px"><a style="color:${ink}" href="${href(origin + '/settings/email-notifications')}">Manage email notifications</a></p>`,
  'You received this email because of your notification settings.', origin);
}
