export type ReviewEmail={projectName:string;pages:string[];pageLabels?:string[];pageLinks?:(string|null)[];notes:string;reviewUrl:string;expiresAt:string|null;uploadedFiles?:boolean;connectedFiles?:boolean;filesOnly?:boolean;appName?:string};

export function reviewPageHref(page: string, email?: string, visitorFeedback = false): string {
 const trimmed = email?.trim().toLowerCase();
 if (!trimmed || !visitorFeedback) return page;
 try {
  const target = new URL(page);
  if ((target.protocol === 'http:' || target.protocol === 'https:') && !target.hash) {
   target.hash = 'fieldnotes-email=' + encodeURIComponent(trimmed);
   return target.href;
  }
 } catch {}
 return page;
}

export function reviewInstructions(review: ReviewEmail) {
 const connectedFiles = review.connectedFiles
  ? 'Connected files appear automatically if your browser already has access to the current copy on the shared drive. These files are never uploaded.' : '';
 const localFiles = review.pages.some(page => page.startsWith('file:'))
  ? 'Local files: copy the file URL into your browser’s address bar. You need access to the same drive or shared folder. Use Leave feedback in the review guide to comment on files.' : '';
 const uploadedFiles = review.uploadedFiles
  ? 'Select a file name in the review guide to open an image or PDF and leave feedback without signing in. Files are available while the guide is active.' : '';
 const steps = review.filesOnly
  ? ['Open each file in the guide, enter a summary and details, and send your feedback.']
  : [
   'Open a page or file from the list and review it.',
   'Leave feedback directly on the page or file.',
   'Add a short summary and any details, then send. No account is required.'
  ];
 return {localFiles, uploadedFiles, connectedFiles, steps};
}

export function reviewEmailText(review: ReviewEmail) {
 const {localFiles, uploadedFiles, connectedFiles, steps} = reviewInstructions(review);
 const labels = review.pageLabels ?? review.pages;
 const items = labels.map((label, i) => {
  const link = review.pageLinks?.[i];
  return link && /^https?:\/\//i.test(link) ? link : label;
 });
 const numbered = (list: string[]) => list.map((item, i) => `${i+1}. ${item}`).join('\n');
 return [
  `Please review the ${review.filesOnly ? 'files' : review.connectedFiles || review.uploadedFiles ? 'pages and files' : 'pages'} for ${review.projectName}.`,
  numbered(items),
  localFiles,
  review.notes && `What to review\n${review.notes}`,
  `How to leave feedback\nOpen the review guide:\n${review.reviewUrl}`,
  connectedFiles,
  uploadedFiles,
  steps.length === 1 ? steps[0] : numbered(steps),
  `The review guide is available until ${review.expiresAt ?? 'revoked'}.`,
  'Thank you!'
 ].filter(Boolean).join('\n\n');
}
