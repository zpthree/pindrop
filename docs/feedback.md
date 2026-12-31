# Collect and manage issues

[Back to the README](../README.md)

## Set up your team

In **Organization settings → Members & invitations**, invite a teammate by email. They sign in with that address and choose **Join** within seven days. If delivery fails, they can still sign in to accept a pending invitation. Revoke it and invite them again to resend.

- **Members** can report, discuss, assign, and resolve issues across every project in the organization.
- **Admins** can also manage projects, review guides, team access, branding, and Issues API keys. Another admin must change your own role or remove you.

Each account can belong to one organization. Use separate organizations for teams that need separate issue lists. **Projects → Manage members** edits the project's contact list. Organization membership controls access to issues.

To rename your organization, open **Organization settings → General**. **White-labeling** changes the workspace name, color, logo, and favicon. The shared sign-in and access request pages keep the pindrop brand.

Save the full page URL on the issue. pindrop ignores the fragment after `#` when matching pages, but keeps query strings and their order. Check URLs and screenshots for private information before submitting.

## Check storage

Open the profile menu and select **Storage** to see usage for the whole organization at `/storage`. Files, comment images and every saved screenshot version count toward the shared allowance. Linking an existing upload again adds no file bytes. Issues, proofs, comments, activity, projects, member avatars and branding appear separately. Record sizes are estimates of uncompressed content and exclude database indexes, backups and system data.

### Free up storage

Admins can search **Issues**, **Proofs**, or **Projects** under **Manage storage**. Sort by **Size**, **Date created**, or **Last activity** and use the arrow button to reverse the order. The largest amounts you can reclaim appear first by default. Project activity includes settings changes, issue and proof updates, and uploads. Review the file counts and sizes before you confirm. If the selection changes, open a new preview.

- **Remove assets** keeps the records, comments, and activity. It removes attached files and saved versions and replaces embedded attachments with a placeholder. Files also used outside the selection stay available there. Removing a proof's assets leaves linked issues intact.
- **Clean up unused files** removes uploads and comment images that have no saved references and are more than 24 hours old. Check unfinished drafts and any file links shared outside pindrop first.
- **Delete issue**, **Delete proof**, and **Delete project** also remove the selected records and their discussions and history. Deleting a proof unlinks its issues. Deleting a project removes its issues, proofs, project keys, and invitations.
- **Remove all assets** includes organization branding. Personal avatars belong to users and stay with them.

**Delete organization** permanently removes all workspace content and revokes access for everyone. Type the organization name to confirm. Personal accounts and billing history remain. If you have an active subscription, end it through **Billing** first. After the plan ends, admins can also delete the organization from the billing page. For the original installation workspace, only the configured site owner can delete it. When that owner signs back in, the app starts a fresh, empty workspace.

## Install the website widget

1. In **Projects**, open the setting in the **Visitor issues** column. Turn on **Allow anyone to report issues**.
2. Select **Copy embed code** and add the script to the HTML of your website. Set the `environment` query parameter on the script `src` (for example `?environment=staging`) to tag issues from non-production deployments; omitting it defaults to `production`.
3. Visit that site, select **Issues**, and submit a test issue. Check the issue list in your workspace.

Visitors supply a summary and can add details, a pin, and a screenshot. Email is optional unless the project requires it. The form remembers the email address in browser storage when available. Visitor addresses are unverified. Visitors cannot browse the workspace or be assigned issues.

The widget’s **Issues** view groups open public summaries by website and path, ignoring query strings. It opens the current page first, and selecting an issue jumps to that page or pinned spot on the site. Use **Show pins** / **Hide pins** in the widget to display or hide pinned issues on the current page, and click any pin on the page to open its issue thread and post comments or replies. New widget submissions appear automatically. The widget does not list issues from private reviews or local files, and keeps screenshots and contact fields private.

In **Projects → Visitor issues**, admins can turn on **Require email in the issue widget** (unchecked by default for new and existing projects) and publish all other open website issues and threads in the widget (off by default). Check summaries, details, comments, and paths for sensitive information before enabling sharing. Turning off the issue widget hides the list and threads.

Visitors must be able to reach the widget script and issue form through your proxy. The site's content security policy must allow scripts and frames from your pindrop origin. Disabling the issue widget stops public widget submissions. Review guides remain active until revoked or expired.

## Request a review

Admins can select **Request review** from **Issues** or a project's actions menu.

1. Choose a project. Add up to 20 pages and files combined. Enter website URLs, file URLs, or absolute file paths, one per line. Reviewers open the linked pages or files to report issues directly, so you can request reviews of third-party sites without installing a script or configuring project URLs. For local paths, reviewers need access to the same location.
2. Use **Add files** for PNG, JPEG, GIF, WebP, PDF, MP4, WebM, or MOV uploads up to 100 MiB each. A display name changes the label in the guide and email. Downloads retain the original filename.
3. Enter up to 20 reviewers’ email addresses and optional notes. Choose 1, 3, 7, or 28 days of access, or **Until revoked** for a guide with no expiration date. The default is 3 days.
4. Preview the message, then select **Send review email**. Check the delivery results. For a link you can share with several people, use **Copy review link**.

Each emailed link includes the recipient's email to prefill the form. When the issue widget is enabled for the project, website links in review emails, review guides, proofs, and issues also include the reviewer's or signed-in member's email in the URL fragment so the widget can prefill it. **Copy review link** includes the address for a single reviewer and omits it for multiple reviewers. Anyone who receives a working link can view the uploaded files and report issues. For PDFs, include the page number in the note.

Revoke a link under **Organization settings → Review guides**. Removing a teammate does not revoke a shared link. Removing an upload from a draft or letting a guide expire leaves the file in storage.

## Add a file revision

In **Pages & files** on an open proof, select **Add revision** beside an uploaded file. You can also do this in the file viewer. If the file already has revisions, select its revision number.

- **Choose existing file** groups another uploaded file on the proof with the original. Admins can also search uploads from the same project.
- **Upload revision** lets an admin upload a new image, PDF, or video up to 100 MiB. The filename can change.

Confirm the new revision. The proof shows the latest file and counts issues across all its revisions. Select the revision number to open an earlier file.

The **Issues** sidebar defaults to **All comments**. Each thread shows its revision number. Expand a thread to read or reply while keeping the current file on screen. Choose **See in revision** to open the original file with that thread selected. Only pins for the open file appear on the preview.

Choose **Current revision** to see just the threads on the file you’re viewing, even when you open an earlier revision. **Show resolved** works with either filter.

Active review guides show only the latest revision for this file.

### Update a screenshot from another revision

Open the revision you want to capture. In **All comments**, expand the original thread. For a PDF, scroll to the page or enter its number in the page controls. The button names the open page and revision. For example, select **Use page 42 from revision 3** to save that page. For an image or video, the button captures the image or current frame.

The comment and pin stay on the original revision. Select **Current screenshot** to open the screenshot and browse earlier versions. **Undo** restores the previous screenshot as a new version, keeping both in history.

## Manage issues

The **Issues** page shows unresolved issues by default. Filter by project, status, assignee, or title. Open an issue to comment, assign it, or change its status. Use **All statuses** to find a resolved issue.

Choose **Due date** when creating an issue or change it on the issue page. Clear the date to remove the deadline. Dates appear in the issue list and on linked proofs. **Issue activity** records changes.

To work on an issue with an agent, select **Copy summary for agent** on the issue page. Paste it into an agent session with [MCP read access](integrations.md#connect-a-chat-app) to the project. **Preview summary** shows exactly what will be copied.

Set your username in **Profile settings → Profile**. Type `@` in a comment and select a teammate to notify them. Existing mentions stay linked if someone changes their username.

Website pins follow the page element when pindrop can still identify it. Changed or ambiguous elements can leave a pin without a target. Pins inside shadow DOM and cross-origin frames are unsupported.

In desktop Chrome, **Capture & submit** asks you to share the current tab. Captures include the visible viewport and accept up to 2 MiB of PNG data. Use **Locate pin** on the screenshot to highlight the original position even if the page changes. The marker is fixed at capture time.

### Show progress with screenshots

Open a pinned website issue and select **Update screenshot**, or **Add screenshot** if it has none. Keep the issue tab open. On the pinned page, use the extension’s pin menu or select **Capture screenshot** in the widget. For a widget capture, share the current tab in Chrome, return to the issue and select **Save screenshot** after reviewing the preview. Only signed-in members can save updates.

You can capture updates on another monitor or at a different window size. The extension and widget bring the pin into view. Check the entire visible area for private information before capturing.

The latest screenshot appears below the description and page or file details. Select **Compare** to see the original and the selected version. Choose any earlier and later versions with **Before** and **After**, then drag the divider or use the arrow keys. **Expand** opens a larger view. The earlier screenshot fits inside the later one without cropping or stretching. You may see margins if their proportions differ.

Use the arrows or version menu to browse the history. **Issue activity** shows who added each update and when. **View version** opens that screenshot.

Each website screenshot keeps the marker at its captured position. Compare hides the markers so you can see changes underneath them.

## Chrome extension

The Chrome extension is maintained separately from this repository. To allow an installed Chrome extension to sign in and call your pindrop API, set `CHROME_EXTENSION_IDS` to a comma-separated list of trusted 32-character Chrome extension IDs in `.env`. Only listed extensions can sign in or access the API.

1. Set `CHROME_EXTENSION_IDS` in `.env` and restart the server.
2. Open **Settings** in the extension toolbar and select **Sign in**. In the browser tab, check the email address and select **Connect extension**. If it shows the wrong account, close the tab and switch accounts before trying again.
3. On a website, open the toolbar and select **Show pins**. If you have multiple projects, choose which project to view. Select **Drop pin** to mark a point or drag across an area.

To capture progress, open an existing pin and select **Update screenshot**. Open the issue to browse earlier versions.
