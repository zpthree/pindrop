# Connect other tools to pindrop

[Back to the README](../README.md)

Use the [Issues API](#issues-api) to create issues from a script or support desk. Use [MCP](#connect-a-chat-app) to let a chat app read issues or post on your behalf.

## Issues API

Admins can create a key in **Account settings → API access**. Choose a project or the entire organization, select permissions, and optionally set an expiry. Copy the key once and keep it in a secret store. Keys stop working if their creator loses admin access.

### Send your first issue

Create a project-scoped key with write access. Set `PINDROP_URL` to the origin of your instance, without a trailing slash, and supply `PINDROP_KEY` through your secret manager. The first request checks the key. The second creates an issue with its own URL as the page when you omit `page`.

```sh
curl --fail-with-body "$PINDROP_URL/api/v1/me" \
  -H "Authorization: Bearer $PINDROP_KEY"

curl --fail-with-body "$PINDROP_URL/api/v1/issues" \
  -H "Authorization: Bearer $PINDROP_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: support-482' \
  -d '{"title":"Checkout button overlaps the total","source":"support"}'
```

Reuse the idempotency key when retrying the same submission. Use a fresh value for each new issue. You can also provide `externalId` in the JSON body. Deduplication is per project. With an organization-wide key, include `projectId` in the request.

### Endpoints

All paths below start with `/api/v1`. Use `Authorization: Bearer <key>` or `X-API-Key: <key>`. The API ignores browser sessions. Visit `/api/v1/openapi.json` for the full OpenAPI schema.

| Method and path | Purpose | Permission |
| --- | --- | --- |
| `GET /me` | Check the key's scope and expiry | Valid key |
| `GET /projects` | List accessible projects | `issues:read` |
| `GET /issues` | Search and filter issues | `issues:read` |
| `GET /issues/:id` | Read an issue and its comments | `issues:read` |
| `GET /issues/:id/screenshot` | Download the latest PNG screenshot | `issues:read` |
| `POST /issues` | Create an issue | `issues:write` |
| `PATCH /issues/:id` | Update status, due date, assignees, or approval requirements | `issues:write` |
| `POST /issues/:id/approval` | Approve or revoke approval as the authenticated member | `issues:write` |
| `POST /issues/:id/comments` | Add a comment | `issues:write` |
| `POST /videos` | Upload an MP4, WebM, or MOV video (up to 100 MB) | `issues:write` |
| `POST /issues/:id/videos` | Attach an uploaded video to an issue | `issues:write` |
| `GET /issues/:id/videos/:fileId` | Stream an issue's attached video (supports HTTP Range) | `issues:read` |

To set a deadline on creation or update, send `dueDate` as a calendar date such as `"2028-02-29"`. Omit the field on updates to keep the current date or send `null` to clear it. The date has no time zone.

A write-only key receives the newly created issue. Duplicate submissions and updates return only the issue ID. Comments return the comment ID and issue ID. Add read permission if you need full records.

Issue details include the newest 300 comments in chronological order. While `hasOlderComments` is true, increase `commentOffset` by `commentLimit` to fetch the next older group.

## Connect a chat app

1. In **Account settings → MCP access**, select your app. Copy the server URL and follow the setup instructions shown for the selected client. Hosted clients need to reach pindrop over HTTPS.
2. Sign in to pindrop, check the app and return address, and select a project. Read access allows the app to see issues, comments, and screenshots. Enable **Create issues, update screenshots, and post comments as you** if you want it to post.
3. Select **Allow access**. The connection lasts 30 days. Disconnect earlier under **Manage access**.

On an issue page, select **Copy summary for agent** and paste it into the connected agent along with your request. The copied text provides the issue link and how to retrieve the discussion and any screenshot with MCP, without prescribing a task, credentials, or issue text. Read access is sufficient.

Try asking “Find the open checkout issue and summarize the discussion here.” If you enabled posting, you can also ask “Draft a comment with the fix and test results for me to review.”

pindrop receives the content the chat app sends. It has no background access to your conversations. Posts appear under your name and are visible to the team.

### Clients that need a personal key

Select the personal key option for your client, name the key, choose a project and permissions, and select **Create MCP key**. Copy the setup before selecting **Done**. The Claude Desktop file option uses Node.js and [mcp-remote](https://github.com/punkpeye/mcp-remote).

Keys and generated commands can appear in clipboard history, local configuration, and terminal history. Keep them private. Members can have up to 20 active personal keys per organization. They stay active until revoked. Removing a member or demoting an admin revokes their keys and connected apps for that organization.

### MCP server reference

The server accepts Streamable HTTP at `/mcp` on the app origin. Send a personal key (`pdm_`) or scoped Issues API key (`fnk_`) as a bearer token or in `X-API-Key`. Personal MCP keys work only on MCP. Portal cookies cannot call tools.

| Permission | Tools |
| --- | --- |
| `issues:read` | `list_projects`, `search_issues`, `get_issue`, `get_issue_screenshot` |
| `issues:write` | `create_issue`, `update_issue_screenshot`, `prepare_video_upload`, `attach_issue_video`, `add_comment` |

`create_issue` requires `page` (the URL of the page where the issue was found, such as production, staging, or a development/Coder environment) and accepts an optional `dueDate` in YYYY-MM-DD format. Both `get_issue` and `search_issues` return the date or `null`. Issue details (`summary`) and comments (`body`) are formatted as Markdown, including task-list checkboxes (`- [ ]` / `- [x]`) and Markdown links (`[label](url)`).

Issue tools accept a 24-character ID or an issue URL (`/issues/:id`). Older `/inbox/:id` links still work. For older replies, pass `nextCommentOffset` back as `commentOffset`. `get_issue` returns up to ten comments per call and the screenshot version history in `screenshots`, newest first. Fetch screenshots separately with `get_issue_screenshot` (optionally passing `version` for earlier captures). `create_issue` can attach a PNG screenshot (`data:image/png;base64,...` or raw base64, up to 2 MiB decoded), a point pin or rectangular area marking on the screenshot (`screenshotPin`) and/or live page element (`pin`, which requires an HTTP(S) `page`), and `viewport` dimensions. Use `update_issue_screenshot` to add or update screenshots on an existing issue while preserving version history. Omitting `screenshotPin` or `viewport` clears that field on the new version. For both `create_issue` and `update_issue_screenshot`, use a unique `idempotencyKey` per operation and reuse it only for retries. Only include `conversationUrl` when you intend to share a chat link.

The server accepts one JSON-RPC message per POST and returns JSON. It checks credentials and membership on each request. The limit is 300 POSTs per IP per minute.

For OAuth, route `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, and `/oauth/*` to the same app. pindrop supports dynamic client registration, S256 PKCE, one-hour access tokens, and rotating refresh tokens. Native clients can submit URL-encoded token exchanges without an Origin header. Keep the form checks in [hooks.server.ts](../src/hooks.server.ts) together with the [Vite configuration](../vite.config.ts).

Signed-in members manage personal keys through `GET /api/mcp-keys`, `POST /api/mcp-keys` with a JSON body containing `name`, optional `projectId`, and `scopes`, and `DELETE /api/mcp-keys/:id` with `{}`. Creation returns `{ key, token }` once. The database stores a hash and a display prefix.
