# <img src="src/lib/pindrop.svg" width="32" alt=""> pindrop

pindrop is a self-hosted feedback inbox for websites, images, and PDFs. A visitor can pin a note to a button on your site and attach a screenshot. Your team can see the exact page, discuss a fix, and assign someone to follow up.

You can also send clients a link to review a set of pages or files. They can leave feedback without an account. Only your team can see the inbox.

[Run locally](#run-locally) · [Collect feedback](#collect-feedback) · [Self-host](docs/deployment.md) · [API and MCP](docs/integrations.md) · [Changelog](CHANGELOG.md) · [Contribute](CONTRIBUTING.md)

## Run locally

You’ll need **Node.js 22.17 or newer** and npm. If you use nvm, run `nvm install` in the project directory first.

The local preview downloads MongoDB and saves email to a private folder. You can try it without Docker, an email account, or a browser extension.

### 1. Start the app

From a fresh checkout, run these commands in Bash or Zsh. They create a private `.env` with a random sign-in secret. If you already have a `.env`, keep it and check the [development settings](docs/deployment.md#local-development) instead.

```sh
npm ci
(
  set -C
  umask 077
  cat > .env <<EOF_LOCAL
APP_ENV=development
APP_ORIGIN=http://localhost:5173
BOOTSTRAP_ADMIN_EMAIL=admin@example.test
PRIVATE_DEV_SETUP=true
DEV_FILE_MAIL=true
AUTH_CODE_SECRET=$(node -p "require('node:crypto').randomBytes(48).toString('hex')")
EOF_LOCAL
)
npm run preview:setup
```

Keep the terminal open. Use this preview on a private development network only. The web server listens on all interfaces.

### 2. Sign in

1. Open [localhost:5173/login](http://localhost:5173/login).
2. Enter `admin@example.test` and select **Send sign-in code**.
3. Open the newest JSON file in `.private-mail/` in your editor. Enter its six-digit `code` in the browser.

The code expires after 15 minutes. If you request another one, use the newest file.

### 3. Create your first report

1. Go to **Projects → New project**. Name it `Storefront`. Select **Create project**.
2. Go to **All feedback → New feedback**. Choose **Storefront**, enter `Checkout button overlaps the total` as the title, and use `https://example.com/checkout` as the page URL.
3. Select **Create feedback**. The report opens in your inbox. Try adding a comment or assigning it to yourself.

Press Ctrl+C to stop. Run `npm run preview:setup` again to pick up where you left off. Your local database lives in `.data/mongo/`.

## Control access

New organizations require your approval. Sign in with the bootstrap address, open the profile menu and choose **Site settings → Access requests**. Approve a request to let that person verify their email and start a separate organization. You can also decline a request or revoke an unused approval.

To add someone to your own team, use **Organization settings → Members & invitations**. An invitation only grants access to that organization.

## Collect feedback

| Who’s giving feedback? | Where to start |
| --- | --- |
| Your team | Invite teammates in **Organization settings → Members & invitations**. Everyone in the organization can see all its projects. |
| Website visitors | In **Projects**, open the project's **Visitor feedback** setting, enable **Allow feedback from anyone**, and copy the embed code into your site. |
| Clients or reviewers | Select **Request review**. Add pages or upload files, enter the reviewers’ emails, and choose when the link expires. Anyone with the link can view the included files until it expires or you revoke it. |
| A script or chat app | Use **Account settings → API access** for scripts or **MCP access** for chat apps. |

For a walkthrough, see [projects, pins, and reviews](docs/feedback.md). To connect an external [Chrome extension](docs/feedback.md#chrome-extension), configure `CHROME_EXTENSION_IDS`.

## Self-hosting

The web app uses SvelteKit and MongoDB. You can store files and images in a [private Cloudflare R2 bucket](docs/deployment.md#cloudflare-r2-asset-storage) and [check storage usage](docs/feedback.md#check-storage) from the profile menu. The [deployment guide](docs/deployment.md) covers Docker Compose, HTTPS, email delivery, and backups. Before upgrading an existing database, read the [upgrade instructions](docs/deployment.md#upgrade-an-existing-installation).

## Development

See [Contributing](CONTRIBUTING.md) for tests, builds, and the project layout. Please [report security issues privately](SECURITY.md).

## License

[MIT](LICENSE)
