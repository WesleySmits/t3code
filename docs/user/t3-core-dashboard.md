# Connect the custom desktop dashboard to T3 Core

The dashboard starts in local mode. Connecting enables Pulse, project snooze writes and quota reporting while the desktop chat shell is open. The web and mobile clients stay unchanged. No T3 Code server or preload patch is required.

## Set up the connection

1. Use a local Core build with the v1 project, overview and quota APIs. Follow Core's install guide to configure T3 access and, separately, any peer sync. Use the IPv4 loopback listener. Include `dashboard` in the expected quota sources if you track reporting coverage.
2. Ask the Core owner for two **separate** client credentials. The dashboard client needs `read` and `project-snoozes:write`. The quota client needs only `quota-snapshots:write`. Core's `issue-client` command requires Core to be stopped. Start Core before connecting.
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

- The desktop request policy strips the origin on loopback preflight. The adapter limits responses to `t3code://app`, requires a random session secret on every data request and forwards only four method/path pairs. The renderer holds the session secret in memory. Treat the temporary file as a credential. Never share it or the two Core client keys.
- Pulse uses the first eligible Core recommendation for the current machine filter. Project snoozes cover all known members regardless of that filter. Cross-Mac propagation also requires a stable repository identity and configured Core peers. Names alone cannot link projects.
- Import uses one request per deadline, up to 32 physical members per request. A conflict or failed request leaves the affected local rules in place. Retry a lost reply in the same window. Check remaining local rules after a partial import.
- With Core offline the sidebar and dashboard keep known active deadlines until expiry. The dashboard suspends writes and Pulse and keeps local quota pacing. Data refreshes on focus and every 30 seconds while visible.
- Reporting sends hashed account keys, environment IDs and window measurements for connected sources. Hashes are pseudonymous. T3 retains its pacing and reset-credit calculations. Only fresh matching Core measurements can replace local readings.
- **Disconnect** returns the dashboard to local mode. It leaves Core records intact. Stop the adapter with Ctrl+C to invalidate its session and remove its temporary file. Revoke the client credentials in Core if they may have leaked.
