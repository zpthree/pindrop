export type ReviewEmail={projectName:string;pages:string[];pageLabels?:string[];pageLinks?:(string|null)[];notes:string;reviewUrl:string;expiresAt:string|null;uploadedFiles?:boolean;filesOnly?:boolean;appName?:string};

export function reviewPageHref(page: string, email?: string, visitorFeedback = false, reviewToken?: string | null): string {
 const trimmed = email?.trim().toLowerCase();
 const token = reviewToken?.trim();
 if ((!trimmed && !token) || !visitorFeedback) return page;
 try {
  const target = new URL(page);
  if ((target.protocol === 'http:' || target.protocol === 'https:') && !target.hash) {
   if (trimmed && token) {
    target.hash = 'fieldnotes-email=' + encodeURIComponent(trimmed) + '&review=' + encodeURIComponent(token);
   } else if (trimmed) {
    target.hash = 'fieldnotes-email=' + encodeURIComponent(trimmed);
   } else if (token) {
    target.hash = 'fieldnotes-review=' + encodeURIComponent(token);
   }
   return target.href;
  }
 } catch {}
 return page;
}

export function reviewInstructions(review: ReviewEmail) {
 const localFiles = review.pages.some(page => page.startsWith('file:'))
  ? 'Local files: copy the file URL into your browser’s address bar. You need access to the same drive or shared folder. Use the review guide to report issues on files.' : '';
 const uploadedFiles = review.uploadedFiles
  ? 'Select a file name in the review guide to open an image, PDF, or video and report issues without signing in. Files are available while the guide is active.' : '';
 const steps = review.filesOnly
  ? ['Open each file in the guide, enter a summary and details, and submit your issue.']
  : [
   'Open a page or file from the list and review it.',
   'Report issues directly on the page or file.',
   'Add a short summary and any details, then send. No account is required.'
  ];
 return {localFiles, uploadedFiles, steps};
}

export function reviewEmailText(review: ReviewEmail) {
 const {localFiles, uploadedFiles, steps} = reviewInstructions(review);
 const labels = review.pageLabels ?? review.pages;
 const items = labels.map((label, i) => {
  const link = review.pageLinks?.[i];
  return link && /^https?:\/\//i.test(link) ? link : label;
 });
 const numbered = (list: string[]) => list.map((item, i) => `${i+1}. ${item}`).join('\n');
 return [
  `Please review the ${review.filesOnly ? 'files' : review.uploadedFiles ? 'pages and files' : 'pages'} for ${review.projectName}.`,
  numbered(items),
  localFiles,
  review.notes && `What to review\n${review.notes}`,
  `How to report an issue\nOpen the review guide:\n${review.reviewUrl}`,
  uploadedFiles,
  steps.length === 1 ? steps[0] : numbered(steps),
  `The review guide is available until ${review.expiresAt ?? 'revoked'}.`,
  'Thank you!'
 ].filter(Boolean).join('\n\n');
}
