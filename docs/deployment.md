# Deploy and upgrade pindrop

[Back to the README](../README.md) · [Upgrade an existing installation](#upgrade-an-existing-installation)

## Docker Compose

Use a host with Docker Compose and either [Cloudflare Tunnel](#cloudflare-tunnel) or an HTTPS reverse proxy. The supplied [Compose file](../compose.yaml) runs the Node app and MongoDB 7. MongoDB stores its files in `./mongo_data/` beside `compose.yaml` and stays on a private network. Only the web app publishes a port.

**Existing installation?** [Create database users](#enable-mongodb-authentication-on-existing-data) before starting the new stack. If upgrading from the named volume, [move your existing data](#move-an-existing-mongodb-volume) before starting the new configuration. An empty directory starts a fresh database.

1. Copy [.env.example](../.env.example) to `.env` on the host and restrict access with `chmod 600 .env`. Keep production secrets out of Git, images, and build logs.
2. Set the values below. Keep `PRIVATE_DEV_SETUP=false`, `DEV_FILE_MAIL=false`, and `MAILPIT_API_URL` empty.
3. [Configure Cloudflare Tunnel](#cloudflare-tunnel) or forward the public HTTPS origin through a host proxy to `http://127.0.0.1:3000`, replacing `3000` with your chosen `APP_PORT`. For a host proxy, preserve the host, allow uploads of at least 105,000,000 bytes, and set the outgoing `X-Forwarded-For` header to the connecting client address. For a single Nginx proxy, use `proxy_set_header X-Forwarded-For $remote_addr;`. Keep the Node port private so requests cannot skip the proxy.
4. Run `docker compose up -d --build` and check `docker compose ps`. Open `/login` on the public origin and sign in with the bootstrap address. Verify delivery and the admin role before inviting teammates.

| Setting | How to choose it |
| --- | --- |
| `APP_ENV` | Use `production` for real email delivery. |
| `APP_ORIGIN` | Use the full public origin, such as `https://app.example.com`, without a path or trailing slash. Compose also passes this as `ORIGIN`. |
| `SITE_ORIGIN` | Optional separate marketing site origin, such as `https://example.com`. When set, the app footer links to `${SITE_ORIGIN}/privacy` and `${SITE_ORIGIN}/terms` and the sign-in wordmark links back to `SITE_ORIGIN`. |
| `BILLING_ADAPTER` | Optional path or package specifier for an external runtime billing plugin implementing `BillingAdapter`. Leave blank for standard approval-only self-hosting. |
| `CHROME_EXTENSION_IDS` | Optional comma-separated 32-character Chrome extension IDs allowed to sign in and call the API. Leave blank to keep extension sign-in disabled. |
| `APP_PORT` | Compose host port, default `3000`. For example, `APP_PORT=8080` publishes the app at `127.0.0.1:8080`. The container still listens on port 3000. |
| `ADDRESS_HEADER` | Compose defaults to `x-forwarded-for`. For Cloudflare Tunnel, set `cf-connecting-ip`. |
| `XFF_DEPTH` | Applies only to `x-forwarded-for`. The default depth of `1` uses the rightmost address for per-client rate limits. If multiple trusted proxies append addresses, set the depth to the number of trusted hops. The edge proxy must discard incoming client-supplied values. |
| `AUTH_CODE_SECRET` | Generate at least 32 random bytes in a password manager or secret store. Use the same private value on every instance. Rotation invalidates outstanding codes. |
| `BOOTSTRAP_ADMIN_EMAIL` | The site owner. This address claims the original organization's first admin role once. To approve requests it must remain an admin of that organization. Changing this value does not grant membership or the admin role. |
| `ACCESS_REQUEST_EMAIL` | Optional notification inbox. Defaults to `BOOTSTRAP_ADMIN_EMAIL`. Receiving notifications grants no approval rights. |
| `MONGO_ROOT_PASSWORD`, `MONGO_APP_PASSWORD` | Generate separate values with `openssl rand -hex 32`. Use hex for the app password because it goes into the connection URI. Only MongoDB receives the admin password. |
| `MONGODB_DATABASE` | Defaults to `internal_feedback`. Choose it before initialization. The portal user has read/write access only to this database. |
| `MONGODB_URI` | Leave blank for the bundled database. An explicit URI overrides the portal connection. Compose still starts the bundled database and requires its credentials. |
| `POSTMARK_SERVER_TOKEN` | Copy the [server token](https://postmarkapp.com/developer/api/overview) from the API Tokens tab of your Postmark server. Keep it private. |
| `MAIL_FROM` | Use a [confirmed Postmark sender](https://postmarkapp.com/developer/user-guide/send-email-with-api/send-a-single-email), such as `pindrop <feedback@example.com>`. Optional with staging Mailpit. |

Production sends sign-in emails, access requests, team invitations, notification emails and review guides through the [Postmark API](https://postmarkapp.com/developer/api/email-api). Allow outbound HTTPS to `api.postmarkapp.com`. Each recipient receives a separate message on the default transactional stream. The app disables click and open tracking to keep sign-in and review links intact.

The Node server checks MongoDB for pending notification emails every ten seconds. Keep at least one instance running. The queue survives restarts, and only newly created notifications are eligible. Failed messages retry with exponential backoff for up to ten attempts. A crash after the mail provider accepts a message but before MongoDB records delivery can cause a duplicate.

Admins can set email defaults for mentions and assignments in **Organization settings → General**. Both start with a daily digest at 09:00 UTC. Hourly digests run on the hour. Members can override either setting under **Account settings → Email notifications**, including live delivery and off. Members can also opt into **New issues** for all projects in the current organization, including their own submissions. This personal setting starts off and enables immediate in-app alerts alongside the selected email schedule. Mention and assignment alerts remain immediate in the app. Guests without an active membership are never emailed.

### Cloudflare R2 asset storage

Create a private bucket for this installation and [create R2 S3 credentials](https://developers.cloudflare.com/r2/api/tokens/) with **Object Read & Write** scoped to that bucket. Keep public access disabled. The portal serves files through the existing permission checks and review links. Browsers never need bucket credentials or a CORS rule.

Set these four server variables in `.env` or your deployment's secret store. Use the [S3 endpoint](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/) shown for the bucket's jurisdiction, without a bucket name or path.

```dotenv
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_BUCKET=<private-bucket-name>
R2_ACCESS_KEY_ID=<access-key-id>
R2_SECRET_ACCESS_KEY=<secret-access-key>
```

Restart every portal instance with the same settings. For Compose, run `docker compose up -d --build`. Upload and open a test image, then check the bucket. New uploads, comment images, screenshots, profile pictures, logos and favicons go to R2. MongoDB keeps the records that associate each object with its owner. Existing MongoDB and GridFS files stay readable. Leaving all four settings blank keeps MongoDB storage for new writes. Incomplete settings or failed R2 writes cause an error.

**Back up both stores together.** Once objects are in R2, keep the bucket and credentials available for reads. Avoid lifecycle rules that expire referenced objects. The portal queues file deletions in MongoDB and retries failed removals while it runs. The storage allowance updates when records are detached. The admin cleanup preview uses MongoDB references and does not scan arbitrary bucket objects left behind by interrupted uploads. The Storage page measures saved content, so it can differ from bucket usage.

#### Move existing assets

Back up MongoDB first. The dry run counts local assets across every organization without changing data or testing bucket access. Stop all portal instances before applying the migration. Leave MongoDB running.

```sh
docker compose build portal
docker compose run --rm portal npm run migrate:r2
docker compose stop portal
docker compose run --rm portal npm run migrate:r2 -- --apply
docker compose up -d portal
```

Outside Compose, run `npm run migrate:r2` and then `npm run migrate:r2 -- --apply` from the checkout with the portal's `MONGODB_URI`, `MONGODB_DATABASE` and R2 settings. The command loads `.env` when present. It reads each object back and checks its bytes before replacing the local copy. If interrupted, rerun with `--apply` before restarting the portal. Already migrated records are skipped and pending GridFS cleanup resumes. Verify old screenshots, PDF downloads and shared links after restarting. To return to a pre-R2 release, restore the matching pre-migration backup.

### Cloudflare Tunnel

Set `CLOUDFLARE_TUNNEL_TOKEN` in the production `.env` to your [Cloudflare tunnel token](https://developers.cloudflare.com/tunnel/reference/tunnel-tokens/). Set `ADDRESS_HEADER=cf-connecting-ip` so per-client rate limits use the visitor address supplied by Cloudflare. Keep the portal accessible only through the tunnel to prevent clients from supplying this header directly. In the Cloudflare dashboard, route the hostname from `APP_ORIGIN` to `http://portal:3000`. This internal address stays the same even if you change `APP_PORT`.

Run `docker compose up -d --build` and check `docker compose logs --tail=50 cloudflared` for registered connections. Leaving the token blank disables the connector.

### Approve a new organization

1. A visitor opens `/request-access` (linked from `/login`) and submits their email address. The app saves one request per email address and sends the configured inbox a notification. Requests are unverified. You can still review them if notification delivery fails.
2. Sign in as the site owner and open **Site settings → Access requests** from the profile menu. Check the organization and member totals, then approve or decline the request. Only the site owner can see this page or make decisions.
3. Approval emails the applicant a link to the sign-in page. They must verify the approved address before creating one private organization. If the email fails, direct them to `/login`. Revoke an unused approval on the same settings page.

Approving someone gives them no access to your organization. Each organization’s admins can [invite teammates](feedback.md#set-up-your-team) to their own team without site approval. Accepting an invitation clears any outstanding request or approval for that address. Declining or revoking removes the request without emailing the applicant.

### Enable MongoDB authentication on existing data

The image runs initialization scripts only on an empty database. Back up the existing database, stop the portal, and keep MongoDB isolated on the private network. Before replacing an unauthenticated stack, run `docker compose exec mongo mongosh` with the old Compose file. Create the following users, entering the matching new passwords at the prompts. Substitute your database name if it differs.

```js
use admin
db.createUser({user: "root", pwd: passwordPrompt(), roles: ["root"]})
use internal_feedback
db.createUser({user: "pindrop", pwd: passwordPrompt(), roles: ["readWrite"]})
```

Stop the old stack, preserve the MongoDB owner's access, and restrict the data directory with `chmod 700 ./mongo_data`. Set both passwords in the new environment before starting Compose. Verify MongoDB is healthy and existing projects are visible. Changing the environment alone does not rotate stored passwords. Update the corresponding MongoDB users first.

### Move an existing MongoDB volume

Back up the database and stop the old stack with `docker compose stop`. Copy the contents of the old `mongo_data` volume into an empty `./mongo_data/` directory beside `compose.yaml`, preserving ownership and permissions. Docker usually prefixes the volume name with the Compose project name. Keep the old volume until you have verified the data in the new installation.

### Run the Node build directly

Use Node.js 22.17 or newer. Run `npm ci` and `npm run build` in the repository root. Deploy the resulting `build/` directory with the package files and install runtime dependencies with `npm ci --omit=dev`.

Behind the HTTPS reverse proxy described above, set `ADDRESS_HEADER=x-forwarded-for` and `XFF_DEPTH=1` in the Node process environment. Bind `HOST=127.0.0.1` for a proxy on the same host. Follow the trusted proxy and header replacement rules above for other topologies. If clients connect directly, leave `ADDRESS_HEADER` unset.

Provide the settings above as environment variables. Also set `NODE_ENV=production`, `ORIGIN` equal to `APP_ORIGIN`, `BODY_SIZE_LIMIT=105000000`, and `MONGODB_URI` for your MongoDB service. The default `MONGODB_DATABASE` is `internal_feedback`. Start with `node build` from the directory containing `build/`. For Compose, see the database settings above.

### Before accepting real issues

- Back up MongoDB and test restoring it. Monitor database growth and mail failures. Configure database authentication, encryption, and network access for your environment.
- Set a retention policy for reports, screenshots, uploads, and visitor addresses. Self-hosting has no storage limit by default. There is no automatic removal of old uploads or built-in malware scanner.
- If you set `SITE_ORIGIN`, check that its privacy policy and terms describe your deployment. Review which routes your proxy exposes. The visitor widget, review guides, and hosted chat integrations must be reachable by their intended users.
- Review [security and privacy](../SECURITY.md) and [integration settings](integrations.md). Keep the private development server off public networks.

## Staging with Mailpit

To capture mail during staging, change these settings while keeping your usual origin, database, admin, and sign-in configuration.

```dotenv
APP_ENV=staging
MAILPIT_API_URL=http://mailpit:8025
DEV_FILE_MAIL=false
```

Provide a reachable Mailpit service separately. The example assumes a host named `mailpit`. Staging uses the Mailpit HTTP API for all messages, even when `NODE_ENV=production`. If Mailpit is missing or unreachable, delivery fails without trying Postmark. Production rejects a configured Mailpit endpoint. Keep the Mailpit inbox private because it contains active sign-in links.

## Local development

The [quick start](../README.md#run-locally) creates a minimal local configuration. If you already have a private `.env`, use the same development settings and keep your existing `AUTH_CODE_SECRET`. Clear `MAILPIT_API_URL` to use file delivery. Exported environment variables take precedence over the file.

- `npm run preview:setup` starts MongoDB on loopback and the app on port 5173. Allow network access for the initial binary download. Run one preview per data directory and stop it with Ctrl+C.
- To use an existing MongoDB service, set `MONGODB_URI` to a development database. The preview will skip its own database process. With a configured URI you can also run `npm run dev` for Vite alone.
- For a custom hostname, set `APP_ORIGIN` to the browser's exact origin, add the hostname to `VITE_ALLOWED_HOSTS`, and add the full origin to `PREVIEW_ALLOWED_ORIGINS`. Both lists accept comma-separated values.
- If mail is missing, check that `APP_ENV=development`, `PRIVATE_DEV_SETUP=true`, and `DEV_FILE_MAIL=true`. The preview sets `NODE_ENV=development`. Open the newest file in `.private-mail/` privately.

## Upgrade an existing installation

Email domains no longer authorize sign-in or organization creation. Existing members and valid team invitations continue to work. Anyone waiting on an old email-only request should submit it again so it appears in **Site settings → Access requests**. Check that `BOOTSTRAP_ADMIN_EMAIL` identifies a current admin of the original organization.

Before upgrading a production installation, replace the `SMTP_*` settings with `POSTMARK_SERVER_TOKEN` and verify that `MAIL_FROM` is authorized in Postmark. Both settings are required for sign-in emails. Restart the app and confirm you can receive a sign-in code.

Existing visitor-mode review guides continue to follow the project’s **Visitor issues** setting. New website review guides are independent of that switch. Revoke their links under Settings → Review guides to end access.

Back up the database first. This upgrade removes project location restrictions. Projects can receive issues from any supported website or file location. Successful initialization deletes the legacy `origins` settings, and project API responses no longer include that field. Review your projects and update integrations that depend on the old restrictions before upgrading. A rollback requires restoring the backup.

If you connect an external Chrome extension, upgrade the extension and server together. Version 0.2.1 depends on the removed `origins` field and will fail on websites and local files. Upgrade to version 0.3.0 or later, set `CHROME_EXTENSION_IDS` if needed, reload the extension, refresh open website tabs, and reopen file viewers.

If the old version allowed several memberships per account, run this query in `mongosh` against the app database before upgrading.

```js
db.organizations.aggregate([
  { $unwind: '$members' },
  { $match: { 'members.expiresAt': { $exists: false } } },
  { $group: { _id: '$members.email', teams: { $addToSet: '$name' }, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } }
])
```

1. Resolve duplicate memberships in the previous version. Give each organization its own admin before removing extra memberships. Conflicts stop initialization and leave the rosters intact.
2. Stop old app instances. Keep the database, bootstrap address, and authentication secret unchanged. Only when migrating a database that predates organizations, keep the old `ALLOWED_EMAIL_DOMAINS` value for the first start to restore the original roster. Set `ACCESS_REQUEST_EMAIL` if notifications from `/request-access` should go to a different inbox.
3. Rebuild and start the new app. On first database access it assigns previously unscoped records to the original organization. Existing IDs, issue numbers, screenshots, links, and branding are preserved. The migration can resume after interruption.
4. Review **Organization settings → Members & invitations**. The initial roster includes legacy admins and verified accounts from the previously allowed domains. Guest contacts and external reviewers stay outside the workspace. Invite anyone missing and check the name under **General**.

Keep older instances offline after migration. They cannot enforce the new organization boundaries. If you need to roll back, restore the matching backup first.
