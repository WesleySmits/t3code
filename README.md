# Sidequest

![Sidequest](docs/brand/banner.png)

> **Unofficial fork.** This repository is not T3 Code and is not affiliated with, endorsed by or maintained by T3 Tools, Inc. It is an unofficial fork based on the T3 Code source code, which T3 Tools, Inc. publishes at [github.com/pingdotgg/t3code](https://github.com/pingdotgg/t3code). T3 Tools, Inc. owns the T3 Code name, wordmark, logos and application icons. See [TRADEMARK.md](./TRADEMARK.md).
>
> This fork publishes source code only. It offers no downloads, app store listings, installers or hosted service. For the official T3 Code, use the official channels listed in [TRADEMARK.md](./TRADEMARK.md#official-channels).

## What this fork adds

This fork adds a desktop dashboard and an optional local connection to Brain, a separate, unofficial companion process. The web client uses Sidequest branding. The desktop host remains T3 Code.

- **Dashboard.** A home view with threads, an inbox, project snoozes, quota pacing and suggestions (`apps/web/src/components/dashboard/`, `apps/web/src/routes/_chat.index.tsx`).
- **Core adapter.** A loopback-only Node.js adapter that passes five fixed requests from the desktop app to a local Core (`apps/web/scripts/t3-core-desktop.mjs`, `pnpm --filter @t3tools/web core:desktop`).
- **Translations.** The new interface texts in all 11 existing locales.

[Connect the custom desktop dashboard to Brain](./docs/user/t3-core-dashboard.md) describes setup, the credentials and routes, behavior offline and the quota pseudonyms.

## Base and provenance

| Item         | Value                                                                                                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream     | [github.com/pingdotgg/t3code](https://github.com/pingdotgg/t3code)                                                                                                                                    |
| Base commit  | `22832409ffc6daf459c00cf18f931fe00179d332`                                                                                                                                                            |
| Base tag     | `v0.1.17-nightly.20261218.6418` (Nightly 6418)                                                                                                                                                        |
| Fork changes | Commits on top of the base: the dashboard, the Core adapter, its documentation, translations, sidebar and route wiring, `packages/shared/src/usageLimits.ts` and a second copyright line in `LICENSE` |

`git diff 22832409 HEAD` shows every change in this fork, including this README. Files outside that diff are upstream and unchanged.

## Build from source

The upstream [development runbook](./docs/operations/00_development.md#first-checkout) applies unchanged. This fork was checked with Node.js 26.14.0 and pnpm 12.26.0 through Corepack:

```sh
pnpm install --frozen-lockfile
pnpm check
```

Sidequest replaces the web identity. The desktop and mobile hosts still carry upstream branding. Do not distribute those builds until their names and assets have been replaced.

## Upstream documentation

The upstream user and developer documentation is included unchanged. It describes T3 Code, not this fork.

- [Install and first run](./docs/user/install.md)
- [Remote access](./docs/user/remote-access.md)
- [All docs](./docs/README.md)

## License

The source code is licensed under the [MIT License](./LICENSE). It keeps the upstream copyright notice of T3 Tools Inc. and adds one for the dashboard and Core adapter contributions. The MIT License does not grant rights to T3 Tools, Inc.'s trademarks or branding; [TRADEMARK.md](./TRADEMARK.md) applies to this fork as well.
