import { T, Var, useGT, useLocale } from "gt-react";
import { useRef } from "react";
import { TriangleAlertIcon } from "lucide-react";
import { useClientSettings } from "../../../hooks/useSettings";
import { readPrimaryEnvironmentId } from "../../../state/environments";
import { formatShortTimestamp } from "../../../timestampFormat";
import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { toastManager } from "../../ui/toast";
import { useProjectSnoozes } from "../projectSnooze";
import { useSnoozeGroups } from "../useProjectRules";
import { connectCore, disconnectCore, importLocal, refreshCore, useCore } from "./connection";

async function openSession(file: File) {
  if (file.size > 1024) throw new Error("Invalid session");
  const primary = readPrimaryEnvironmentId();
  if (!primary) throw new Error("Missing primary environment");
  await connectCore(JSON.parse(await file.text()), primary);
}

export function CoreStatus() {
  const gt = useGT();
  const locale = useLocale();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const state = useCore();
  const groups = useSnoozeGroups();
  const local = useProjectSnoozes();
  const input = useRef<HTMLInputElement>(null);
  const online = state.status === "online";
  const enabled = state.status !== "local";
  const connect = async (file: File) => {
    try {
      await openSession(file);
    } catch {
      toastManager.add({ type: "error", title: gt`Invalid Core session file.` });
    }
  };
  const problem = state.status === "offline" || state.status === "unauthorized";
  const migrate = async () => {
    const result = await importLocal(groups);
    if (result !== "saved")
      toastManager.add({
        type: "error",
        title:
          result === "limit"
            ? gt`Select up to 32 project members.`
            : gt`Could not import all snoozes. Review the remaining local rules.`,
      });
  };
  return (
    <>
      <input
        ref={input}
        hidden
        type="file"
        accept=".t3core"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void connect(file);
        }}
      />
      <Menu>
        <MenuTrigger render={<Button size="sm" variant="ghost-muted" disabled={state.busy} />}>
          <T>Core</T>
          {problem && (
            <span role="status" className="inline-flex items-center gap-1 text-warning-foreground">
              <TriangleAlertIcon aria-hidden="true" className="size-3.5" />
              {state.status === "unauthorized" ? <T>Reconnect</T> : <T>Offline</T>}
            </span>
          )}
        </MenuTrigger>
        <MenuPopup align="end">
          {online && state.quotaFailed && (
            <div className="px-2 py-1 text-xs text-muted-foreground">
              <T>Quota unavailable</T>
            </div>
          )}
          {online && state.overview && (
            <div className="px-2 py-1 text-xs text-muted-foreground">
              <T>Pulse</T> · {state.overview.revision} ·{" "}
              {formatShortTimestamp(state.overview.generatedAt, timestampFormat, locale)}
            </div>
          )}
          {!online && (
            <MenuItem onClick={() => input.current?.click()}>
              <T>Open Core session file</T>
            </MenuItem>
          )}
          {online && local.size > 0 && (
            <MenuItem onClick={() => void migrate()}>
              <T>
                Import local snoozes (<Var>{local.size}</Var>)
              </T>
            </MenuItem>
          )}
          {state.canRetry && (online || problem) && (
            <MenuItem onClick={() => void refreshCore()}>
              <T>Refresh</T>
            </MenuItem>
          )}
          {enabled && (
            <MenuItem onClick={disconnectCore}>
              <T>Disconnect</T>
            </MenuItem>
          )}
        </MenuPopup>
      </Menu>
    </>
  );
}
