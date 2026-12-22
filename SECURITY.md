# Security

## Report a vulnerability privately

Use the [maintainer's contact form](https://zachpatrick.com/contact) to request a private conversation about pindrop. Include the affected version or commit, the feature involved, and a brief description of the impact. Ask for a secure way to share sensitive details.

Keep vulnerability details out of public issues and pull requests. Remove credentials, sign-in links, cookies, personal data, private URLs, and customer screenshots from examples and logs. Use synthetic data and a system you control for reproduction.

If you use an instance hosted by another organization, contact that instance's administrator about account access, deletion requests, or suspected exposure of its data.

## Protect an installation

- Follow the [deployment guide](docs/deployment.md) for HTTPS, private MongoDB access, email delivery, and backups. Restrict access to `.env`, `.private-mail/`, `.data/`, and Mailpit. Never put secrets in variables prefixed with `VITE_`.
- Sign-in codes and links expire together after 15 minutes. Redeeming either invalidates both. Resending replaces them, and five incorrect attempts lock the challenge. Sessions default to seven days. Admins can set a duration of up to 3,650 days or choose no limit under **Organization settings → General**. Browsers cap persistent session cookies at 400 days, so users may need to sign in again sooner. Signing out invalidates the current session.
- Treat review links as private. Anyone with a valid link can read the guide and included files. Revoke unwanted links under **Organization settings → Review guides**.
- Treat visitor names and email addresses as unverified. Check screenshots, query strings, local paths, and uploaded files before sharing them. Uploaded files are stored without malware scanning.
- Grant integrations only the projects and permissions they need. Revoke exposed keys or connections under **Account settings → API access** or **MCP access**. Review shared links separately after changes to membership.
