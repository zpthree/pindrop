export type ReviewEmail={projectName:string;pages:string[];pageLabels?:string[];notes:string;reviewUrl:string;expiresAt:string;visitorFeedback:boolean;uploadedFiles?:boolean;filesOnly?:boolean;appName?:string};

export function reviewInstructions(review: ReviewEmail) {
 const localFiles = review.pages.some(page => page.startsWith('file:'))
  ? 'Local files: copy the file URL into your browser’s address bar. You need access to the same drive or shared folder. Use Leave feedback in the review guide to comment on files.' : '';
 const uploadedFiles = review.uploadedFiles
  ? 'Select a file name in the review guide to open an image or PDF and leave feedback without signing in. Access ends when the guide expires or is revoked.' : '';
 const steps = review.filesOnly
  ? ['Open each file in the guide, enter a summary and details, and send your feedback.']
  : [
   'Open a page from the list and review it.',
   'Click the website’s Feedback button, or use “Leave feedback” beside the page in the review guide.',
   'Add a short summary and any details, then send. No account is required.'
  ];
 return {localFiles, uploadedFiles, steps};
}

export function reviewEmailText(review: ReviewEmail) {
 const {localFiles, uploadedFiles, steps} = reviewInstructions(review);
 const numbered = (items: string[]) => items.map((item, i) => `${i+1}. ${item}`).join('\n');
 return [
  `Please review these pages for ${review.projectName}:`,
  numbered(review.pageLabels??review.pages),
  localFiles,
  review.notes && `What to review\n${review.notes}`,
  `How to leave feedback\nOpen the review guide:\n${review.reviewUrl}`,
  uploadedFiles,
  steps.length === 1 ? steps[0] : numbered(steps),
  `The review guide is available until ${review.expiresAt}.`,
  'Thank you!'
 ].filter(Boolean).join('\n\n');
}
