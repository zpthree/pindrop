# Collect and manage feedback

[Back to the README](../README.md)

## Set up your team

In **Organization settings → Members & invitations**, invite a teammate by email. They sign in with that address and choose **Join** within seven days. If delivery fails, they can still sign in to accept a pending invitation. Revoke it and invite them again to resend.

- **Members** can report, discuss, assign, and resolve feedback across every project in the organization.
- **Admins** can also manage projects, review guides, team access, branding, and Issues API keys. Another admin must change your own role or remove you.

Each account can belong to one organization. Use separate organizations for teams that need separate inboxes. **Projects → Manage members** edits the project's contact list. Organization membership controls inbox access.

To rename your organization, open **Organization settings → General**. **White-labeling** changes the workspace name, color, logo, and favicon. The public homepage and sign-in page keep the pindrop brand.

Save the full page URL on the report. pindrop ignores the fragment after `#` when matching pages, but keeps query strings and their order. Check URLs and screenshots for private information before submitting.

## Install the website widget

1. In **Projects**, open the setting in the **Visitor feedback** column. Turn on **Allow feedback from anyone**.
2. Select **Copy embed code** and add the script to the HTML of your website. Set the `environment` query parameter on the script `src` (for example `?environment=staging`) to tag reports from non-production deployments; omitting it defaults to `production`.
3. Visit that site, open the feedback button, and send a test note. Check **All feedback** for the report.

Visitors supply a summary and can optionally add an email address, their name, details, a pin, and a screenshot. The form remembers their email and name in browser storage when available. Visitor addresses are unverified. Visitors cannot browse the inbox or be assigned reports.

The widget’s **Issues** view groups open public summaries by website and path, ignoring query strings. It opens the current page first, and selecting an issue jumps to that page or pinned spot on the site. Use **Show pins** / **Hide pins** in the widget to display or hide pinned issues on the current page, and click any pin on the page to open its issue thread and post comments or replies. New widget submissions appear automatically. The widget does not list review feedback or local files, and keeps screenshots and contact fields private.

In **Projects → Visitor feedback**, admins can turn on **Require email in the feedback widget** (unchecked by default for new and existing projects) and publish all other open website issues and threads in the widget (checked by default for new projects and unchecked for existing projects). Check summaries, details, comments, and paths for sensitive information before enabling sharing. Turning off visitor feedback hides the list and threads.

Visitors must be able to reach the widget script and feedback form through your proxy. The site's content security policy must allow scripts and frames from your pindrop origin. Disabling visitor feedback stops public widget submissions. Review guides remain active until revoked or expired.

## Request a review

Admins can select **Request review** from **All feedback** or a project's actions menu.

1. Choose a project. Add up to 20 pages and files combined. Enter website URLs, file URLs, or absolute file paths, one per line. Reviewers open the linked pages or files to leave feedback directly, so you can request reviews of third-party sites without installing a script or configuring project URLs. For local paths, reviewers need access to the same location.
2. Use **Add files** for PNG, JPEG, GIF, WebP, or PDF uploads up to 10 MiB each. A display name changes the label in the guide and email. Downloads retain the original filename.
3. Enter up to 20 reviewers’ email addresses and optional notes. Choose 1, 3, 7, or 28 days of access, or **Until revoked** for a guide with no expiration date. The default is 3 days.
4. Preview the message, then select **Send review email**. Check the delivery results. For a link you can share with several people, use **Copy review link**.

Each emailed link includes the recipient's email to prefill the form. When visitor feedback is enabled for the project, website links in review emails, review guides, proofs, and inbox reports also include the reviewer's or signed-in member's email in the URL fragment so the widget can prefill it. **Copy review link** includes the address for a single reviewer and omits it for multiple reviewers. Anyone who receives a working link can view the uploaded files and submit feedback. For PDFs, include the page number in the note.

For files on a shared drive, open the proof and select **Request review**. The guide automatically shows the current revision if the reviewer has already connected that file or folder to the proof in the same browser profile. The browser needs its own read access even when the drive is mounted.

The guide uses the same notices as the proof. **Local copy not connected** means the browser couldn’t find a matching copy. If you see **Permission needed**, select **Grant access** to renew read access. If you see **Drive disconnected**, reconnect the drive and select **Retry**.

Connected files stay on the drive. The browser sends the reviewer’s feedback, a file fingerprint and any pin coordinates without uploading the file or a screenshot.

Revoke a link under **Organization settings → Review guides**. Removing a teammate does not revoke a shared link. Removing an upload from a draft or letting a guide expire leaves the stored file in MongoDB.

## Add a file revision

In **Pages & files** on an open proof, select **Add revision** beside an upload or connected file. You can also do this in the file viewer. If the file already has revisions, select its revision number.

- **Choose existing file** groups another file on the proof with the original. Admins can also search uploads from the same project.
- **Upload revision** lets an admin upload a new image or PDF up to 10 MiB. The filename can change.
- **Connect local file** uses a file on your computer or shared drive without uploading it. This requires a browser with file picker access, such as Chrome or Edge.

Confirm the new revision. The proof shows the latest file and counts issues across all its revisions. Select the revision number to open an earlier file. Connected files still need to be available on your drive for a preview. Changes at the same path continue to appear in the local file's version menu.

The **Feedback** sidebar defaults to **All comments**. Each thread shows its revision number. Expand a thread to read or reply while keeping the current file on screen. Choose **See in revision** to open the original file with that thread selected. Only pins for the open file appear on the preview.

Choose **Current revision** to see just the threads on the file you’re viewing, even when you open an earlier revision. **Show resolved** works with either filter.

Active review guides show only the latest revision for this file. Choosing a local revision removes the previous upload from those guides. The new revision appears automatically in browsers that already have access to the connected copy.

### Update a screenshot from another revision

Open the revision you want to capture. In **All comments**, expand the original thread. For a PDF, scroll to the page or enter its number in the page controls. The button names the open page and revision. For example, select **Use page 42 from revision 3** to save that page. For an image or video, the button captures the image or current frame.

The comment and pin stay on the original revision. Select **Current screenshot** to open the screenshot and browse earlier versions. **Undo** restores the previous screenshot as a new version, keeping both in history.

## Work through the inbox

**All feedback** starts with unresolved reports. Filter by project, status, assignee, or title. Open a report to comment, assign it, or change its status. Use **All statuses** to find a resolved report.

Set your username in **Profile settings → Profile**. Type `@` in a comment and select a teammate to notify them. Existing mentions stay linked if someone changes their username.

Website pins follow the page element when pindrop can still identify it. Changed or ambiguous elements can leave a pin without a target. Pins inside shadow DOM and cross-origin frames are unsupported.

In desktop Chrome, **Capture & submit** asks you to share the current tab. Captures include the visible viewport and accept up to 2 MiB of PNG data. Use **Locate pin** on the screenshot to highlight the original position even if the page changes. The marker is fixed at capture time.

### Show progress with screenshots

Open a pinned website issue and select **Update screenshot**, or **Add screenshot** if it has none. Keep the inbox tab open. On the pinned page, use the extension’s pin menu or select **Capture screenshot** in the widget. For a widget capture, share the current tab in Chrome, return to the inbox and select **Save screenshot** after reviewing the preview. Only signed-in members can save updates.

You can capture updates on another monitor or at a different window size. The extension and widget bring the pin into view. Check the entire visible area for private information before capturing.

The inbox shows the latest screenshot first. Select **Compare** to see the original and the selected version. Choose any earlier and later versions with **Before** and **After**, then drag the divider or use the arrow keys. **Expand** opens a larger view. The earlier screenshot fits inside the later one without cropping or stretching. You may see margins if their proportions differ.

Use the arrows or version menu to browse the history. **Issue activity** shows who added each update and when. **View version** opens that screenshot.

Each website screenshot keeps the marker at its captured position. Compare hides the markers so you can see changes underneath them.

## Chrome extension

The [local preview](../README.md#run-locally) enables the bundled extension with `PRIVATE_DEV_SETUP=true` and `APP_ENV=development` on a development server. For other deployments, set `CHROME_EXTENSION_IDS` to a comma-separated list of trusted Chrome extension IDs. Only listed extensions can sign in outside private development.

1. Start the local preview. In another terminal, run `npm run build:extension` from the repository root.
2. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `extension/dist/`.
3. Open **Settings** in the extension toolbar and select **Sign in**. In the browser tab, check the email address and select **Connect extension**. If it shows the wrong account, close the tab and switch accounts before trying again.
4. On a website, open the toolbar and select **Show pins**. If you have multiple projects, choose which project to view. Select **Drop pin** to mark a point or drag across an area.

To capture progress, open an existing pin and select **Update screenshot**. Open the report in the inbox to browse earlier versions.

The build reads `APP_ORIGIN` and also produces `extension/pindrop-extension.zip`. If the origin changes, rebuild and reload the extension.
