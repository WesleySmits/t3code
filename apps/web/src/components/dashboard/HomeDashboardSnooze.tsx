import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { ClockIcon } from "lucide-react";
import { T, useMessages } from "gt-react";
import { useState } from "react";
import { useClientSettings } from "../../hooks/useSettings";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { pickSnoozePreset, resolveSnoozePresets } from "../Sidebar.snooze";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";

export function HomeDashboardSnooze({
  threads,
  disabled,
  onSnooze,
}: {
  threads: readonly EnvironmentThreadShell[];
  disabled: boolean;
  onSnooze: (threads: readonly EnvironmentThreadShell[], until: string) => Promise<void>;
}) {
  const m = useMessages();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const [presets, setPresets] = useState<ReturnType<typeof resolveSnoozePresets>>([]);
  const environmentId = threads[0]?.environmentId;
  return (
    <Menu
      onOpenChange={(open) => {
        if (open && environmentId)
          setPresets(resolveSnoozePresets(new Date(), timestampFormat, environmentId, m));
      }}
    >
      <MenuTrigger
        render={<Button size="xs" variant="ghost-muted" disabled={disabled || !environmentId} />}
      >
        <ClockIcon />
        <T>Snooze</T>
      </MenuTrigger>
      <MenuPopup align="end">
        {presets.map((preset) => (
          <MenuItem
            key={preset.id}
            onClick={() => {
              if (!environmentId) return;
              const picked = pickSnoozePreset(
                presets,
                preset.id,
                timestampFormat,
                environmentId,
                m,
              );
              if (picked) void onSnooze(threads, picked.snoozedUntil);
            }}
          >
            {preset.label}
            <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem
          onClick={() => {
            void requestCustomSnooze().then((choice) => {
              if (choice) void onSnooze(threads, choice.snoozedUntil);
            });
          }}
        >
          <T>Custom…</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
