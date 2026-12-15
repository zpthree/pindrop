<script lang="ts">
 import LegalPage from '#lib/LegalPage.svelte';
</script>

<LegalPage updated="2026-12-14" title="Chrome Extension Privacy Policy" description="Learn what the pindrop Chrome extension reads, when it sends page addresses and screenshots to your workspace, and how to manage access or request deletion.">
 <p>The pindrop Chrome extension lets you pin feedback to websites and local PDFs. Your organization can see the reports you submit. The extension also contacts pindrop to find existing feedback, even before you create a report.</p>

 <h2>When you visit a website</h2>
 <p>The extension reads tab addresses to determine where to show feedback. To look up reports, the extension sends pindrop the project ID and the site’s origin (the protocol, hostname and port). It matches saved pins to page elements and text in your browser.</p>
 <p>Automatic activation is off when you install the extension. If you turn on <strong>Active by default</strong> and grant access to all websites, the extension can look up reports on each site you visit. You can turn this off in the extension’s settings or restrict site access in Chrome.</p>

 <h2>What your team receives</h2>
 <p>When you select <strong>Capture &amp; submit</strong>, pindrop scrolls the pin into view and captures the entire visible area of the tab. The screenshot can include private information elsewhere on the page. Check the page and its address for sensitive details before submitting.</p>
 <p>When you select <strong>Add screenshot</strong> or <strong>Update screenshot</strong> on an existing pin, the extension sends a new image of the visible tab or the entire pinned PDF page. Website captures include the viewport size and scroll position at capture time. Your organization can see each version, who added it and when.</p>
 <p>The extension sends the full page address, which can contain search terms or private links. It also sends the pin coordinates, a selector that identifies the element, up to 120 characters of its text and the size of the visible page area.</p>
 <p>pindrop links your title, description, project and environment to your account. It saves comments, mentions and status changes with the report.</p>

 <h2>Local files and PDFs</h2>
 <p>When you open a local PDF, the extension sends its path to pindrop to look up feedback in the selected project. Saving a pin includes the PDF path with your feedback. The path can reveal your computer username, folder names and filename. Saving a file note shares that path and the text you enter.</p>
 <p>You can choose a PDF manually or grant optional file access in Chrome. The extension reads the PDF on your computer. Saving a PDF pin sends an image of the entire pinned page, its page number, the pin location and a fingerprint calculated from the file to identify its version. The original PDF stays on your computer.</p>

 <h2>Sign-in and Chrome permissions</h2>
 <p>The web app uses your email address to sign you in or reuses your existing session. If you edit your name or username in the extension, it updates your pindrop profile.</p>
 <p>Tab access lets the extension recognize its sign-in tab and accept the result once, within 15 minutes. Chrome stores your account ID and a separate access token (seven days by default, or the session length set by your organization). Only trusted parts of the extension can read this storage. The extension uses the token to contact the pindrop API without sending your web session cookies. Hosted portals use HTTPS. Local development can use HTTP on localhost.</p>
 <p>Active tab and scripting permissions let pindrop display and locate pins and capture screenshots. Chrome remembers your theme and activation preferences. Temporary session storage keeps track of open feedback tabs and their page or file addresses.</p>

 <h2>Who can access your information</h2>
 <p>Members of your organization can see your reports, screenshots, comments and profile details. Apps connected to the workspace can access data within the permissions they receive. Hosting providers process data to run pindrop, and email providers deliver sign-in messages.</p>
 <p>pindrop uses extension data to provide and secure these feedback features. We don’t sell it or use it for advertising. Our use of information from Chrome APIs follows the Chrome Web Store User Data Policy, including its <a href="https://developer.chrome.com/docs/webstore/program-policies/limited-use" rel="noreferrer">Limited Use requirements</a>.</p>

 <h2>Signing out and deleting data</h2>
 <p>Signing out in the extension clears its browser storage and asks pindrop to revoke its token. You stay signed in to the web app. Uninstalling clears the extension’s local data. Neither action deletes reports, screenshots or comments from your organization’s workspace. These records have no automatic deletion date.</p>
 <p>To request access, corrections or deletion, contact your organization’s administrator. For extension privacy questions, <a href="https://zachpatrick.com/contact" rel="noreferrer">contact Zach Patrick</a>. For information about the web app, see the <a href="/privacy">pindrop Privacy Policy</a>.</p>
 <p>We’ll post changes to this policy here and update the date above.</p>
</LegalPage>
