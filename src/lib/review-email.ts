export type ReviewEmail={projectName:string;pages:string[];notes:string;reviewUrl:string;expiresAt:string;visitorFeedback:boolean;uploadedFiles?:boolean;filesOnly?:boolean;appName?:string};
export function reviewEmailText(review:ReviewEmail){
 const app=review.appName||'Field Notes';
 return `Please review these pages for ${review.projectName}:\n\n`+
 review.pages.map((page,index)=>`${index+1}. ${page}`).join('\n')+
 (review.pages.some(page=>page.startsWith('file:'))?'\n\nLocal files: copy the file URL into your browser’s address bar. You need access to the same drive or shared folder. Use Leave feedback in the review guide to comment on files.':'')+
 (review.notes?`\n\nWhat to review\n${review.notes}`:'')+
 `\n\nHow to leave feedback\nOpen the review guide:\n${review.reviewUrl}\n\n`+
 (review.uploadedFiles?'Uploaded images and PDFs: use “Open file and leave feedback” in the review guide. Files open in the application; no extension or account is required. Access ends when this review guide expires or is revoked.\n\n':'')+
 (review.filesOnly?'Open each file in the guide, enter a summary and details, and send your feedback.':review.visitorFeedback
  ?'1. Open a page from the list and review it.\n2. Click the website’s Feedback button, or use “Leave feedback” beside the page in the review guide.\n3. Add a short summary and any details, then send. No account, email code, or extension is required.'
  :`1. Open the review guide to install ${app} and request a sign-in code using this email address.\n2. Sign in to the extension, then open a page from the list.\n3. Click ${app}, choose “Pin feedback,” click the area to discuss, and submit your feedback.\n4. Repeat for the other pages. The guide includes complete setup instructions.`)+
 `\n\nThe review guide is available until ${review.expiresAt}.\n\nThank you!`;
}
