# Connect the custom desktop dashboard to Brain

The custom dashboard and its Core adapter are additions in an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). They are not affiliated with, endorsed by or maintained by T3 Tools, Inc.

The custom dashboard and adapter contributions use the repository's [MIT license](../../LICENSE). The upstream [branding policy](../../TRADEMARK.md) still applies.

The dashboard starts in local mode. Connecting enables Pulse, project snooze writes and quota reporting while the desktop chat shell is open. The web and mobile clients stay unchanged. No T3 Code server or preload patch is required.

## Set up the connection

1. Use a local Core build with the v1 project, overview and quota APIs. Follow Core's install guide to configure T3 access and, separately, any peer sync. Use the IPv4 loopback listener. Include `dashboard` in the expected quota sources if you track reporting coverage.
2. Ask the Core owner for two **separate** client credentials. The dashboard client needs `read` and `project-snoozes:write`. The quota client needs only `quota-snapshots:write`. Core's `issue-client` command requires Core to be stopped. Summary cards are optional: they also need `T3_CORE_THREAD_CONTENT=on` in Core and the owner's `grant-thread-content <clientId>` for the dashboard client, also while Core is stopped. Without that grant the dashboard shows no cards and works otherwise unchanged. Start Core before connecting.
3. From this checkout, pipe the two credentials on separate lines into the local adapter. Use a secret manager or the following interactive zsh function with shell tracing off. Set `T3_CORE_PORT` if Core uses a port other than 4317.

```zsh
start_dashboard_adapter() {
  local dashboard_key quota_key
  read -rs 'dashboard_key?Dashboard credential: ' || return 1
  printf '\n'
  read -rs 'quota_key?Quota credential: ' || return 1
  printf '\n'
  printf '%s\n%s\n' "$dashboard_key" "$quota_key" | node apps/web/scripts/t3-core-desktop.mjs
}
start_dashboard_adapter
```

4. Leave the adapter running. Choose **Core → Open Core session file** on the dashboard. Use **⌘⇧G** in the macOS picker to paste the printed path. Only open a file from your own adapter. Reopen it after a renderer reload.
5. The Core button shows **Offline** when a request fails or returns unusable data and **Reconnect** when access is denied. A successful refresh clears the warning. Local mode stays quiet. Quota errors appear inside the menu. Use **Import local snoozes** once you want existing rules to move to Core. New project snoozes already use Core while connected.

## Behavior and recovery

- The desktop client maps Core's `local` identifier to the primary T3 environment for Pulse, project rules and quota. Connect only to a Core running against that primary server.

- The desktop request policy strips the origin on loopback preflight. The adapter limits responses to `t3code://app`, requires a random session secret on every data request and forwards only five method/path pairs (see [Routes](#routes)). The renderer holds the session secret in memory. Treat the temporary file as a credential. Never share it or the two Core client keys.
- Pulse uses the first eligible Core recommendation for the current machine filter. Project snoozes cover all known members regardless of that filter. Cross-Mac propagation also requires a stable repository identity and configured Core peers. Names alone cannot link projects.
- Import uses one request per deadline, up to 32 physical members per request. A conflict or failed request leaves the affected local rules in place. Retry a lost reply in the same window. Check remaining local rules after a partial import.
- With Core offline the sidebar and dashboard keep known active deadlines until expiry. The dashboard suspends writes and Pulse and keeps local quota pacing. Data refreshes on focus and every 30 seconds while visible.
- Reporting sends pseudonymous account IDs, environment IDs and window measurements for connected sources. T3 retains its pacing and reset-credit calculations. Only fresh matching Core measurements can replace local readings.
- **Disconnect** returns the dashboard to local mode. It leaves Core records intact. Stop the adapter with Ctrl+C to invalidate its session and remove its temporary file. Revoke the client credentials in Core if they may have leaked.

## Routes

The adapter forwards exactly these requests to Core on `127.0.0.1` and refuses every other path with 404 and every other method with 405.

| Request                             | Core credential | Core access needed                          | Sends or returns                                                                   |
| ----------------------------------- | --------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `GET /v1/projects`                  | dashboard       | `read`                                      | Projects, identities and snooze rules                                              |
| `GET /v1/overview`                  | dashboard       | `read`                                      | Pulse priorities, sources and quota accounts                                       |
| `POST /v1/thread-digests`           | dashboard       | `read` and the owner's thread content grant | Thread content: titles, last message snippets, pending questions and summary cards |
| `POST /v1/project-snoozes`          | dashboard       | `project-snoozes:write`                     | Project snooze changes                                                             |
| `PUT /v1/quota-snapshots/dashboard` | quota           | `quota-snapshots:write`                     | Pseudonymous quota measurements                                                    |

`POST /v1/thread-digests` returns thread content. Grant it only if you want summary cards in the dashboard.

## Quota pseudonyms

Account IDs sent to Core are HMAC-SHA-256 values (`t3-quota-v2`) of the account grouping key. Window kinds carry a truncated HMAC of the window ID. The key is a random 256-bit WebCrypto secret, created on first use. It is non-extractable and stored as a `CryptoKey` in this desktop profile's IndexedDB (`t3code:core-quota`). It never appears in requests, logs, Git or local storage, and no table links pseudonyms to accounts. Without the key, nobody can derive an ID from an e-mail address or credential fingerprint.

- **Scope.** One key per desktop installation and profile. Restarts and reloads keep the key, so IDs stay stable. Accounts the dashboard merges across environments still get one ID. Another installation gets unrelated IDs. Core keeps quota per Mac only and does not sync it between peers. Each Core therefore sees one `dashboard` source with one key.
- **Failure.** If the key cannot be read or created, the dashboard publishes nothing and shows the quota error. It never falls back to a predictable ID. If the stored value is not a usable non-extractable HMAC key, the dashboard replaces it with a new one. That counts as a rotation.
- **Migration from v1.** Earlier builds sent an unkeyed SHA-256 of `t3-quota-v1:` plus the grouping key. That ID can be recomputed from an e-mail address. No conversion is needed. Core keeps one snapshot per source in memory. The first v2 publish replaces the v1 snapshot, so v1 IDs are neither kept nor counted alongside the new ones. Until that publish, the dashboard has no mappings and shows local readings. Pacing is computed locally from window measurements, so no pacing history is lost. Core and its v1 contract are unchanged. Upgrade order does not matter. A Core restart clears every remaining v1 ID.
- **Rotation and recovery.** To rotate, quit the desktop app and clear the site data of its profile, or delete the `t3code:core-quota` database. The next publish uses new IDs and replaces the previous snapshot. Restarting Core also discards the old IDs immediately.
- **Rollback.** An older build ignores the key and sends v1 IDs again. Its first publish replaces the v2 snapshot. The key stays stored and unused, so moving forward again restores the same v2 IDs.
- **Remaining risks.** Window measurements and environment IDs are still sent in plain form. Pseudonyms stay linkable over time within one installation, which matching requires. Code running in the desktop renderer can still use the key to compute pseudonyms, though it cannot export it. If two installations publish to the same Core, each publish replaces the other's snapshot. The dashboard then shows local readings for the installation whose snapshot is not current. Nothing is counted twice.
