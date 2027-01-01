# Contributing to pindrop

Start with the [local setup](README.md#run-locally). Use Node.js 22.17 or newer and npm. If you use nvm, run `nvm install` from the repository root to select the version in `.nvmrc`.

## Where to make a change

| Area | Files |
| --- | --- |
| Pages, layouts, and HTTP endpoints | [src/routes](src/routes) |
| Shared components and inbox UI | [src/lib](src/lib) and [src/lib/app](src/lib/app) |
| MongoDB, authorization, mail, and integrations | [src/lib/server](src/lib/server) |
| Local preview and database initialization scripts | [scripts](scripts) |

## Verify your change

Run the following checks before submitting a change.

```sh
npm run check
npm run build
npm run test:bombadil:create-issues
```

See [docs/testing/bombadil.md](docs/testing/bombadil.md) for the full Bombadil property-based testing guide, fuzz campaigns, coverage reports, and trace inspection.

## Send a pull request

Explain the problem, how to reproduce it, and which checks you ran. Include screenshots for visible changes using synthetic data. Note user-facing changes in [CHANGELOG.md](CHANGELOG.md) and update the relevant guide for changes to configuration or user workflows. Include the lockfile when dependencies change.

Keep local configuration, mail captures, databases, and generated builds out of commits. For a potential vulnerability, use the [private reporting process](SECURITY.md).
