import {
  resolveSnoozePreset,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import { DEFAULT_SNOOZE_PRESETS, type SnoozePresetSetting } from "@t3tools/contracts/settings";
import type { M } from "gt-react";
import { useSyncExternalStore } from "react";

type Member = { readonly environmentId: string; readonly projectId: string };
export type ProjectDuration = "hour" | "sixty" | "today" | "custom" | SnoozePreset;

export function projectEvening(
  now: Date,
  presets: readonly SnoozePresetSetting[],
  resolve?: M,
  formatTime?: (date: Date) => string,
  locale?: string,
) {
  const isEvening = (preset: SnoozePresetSetting) =>
    preset.kind === "at" && preset.day === "today" && preset.time >= "17:00";
  const setting = presets.find(isEvening) ?? DEFAULT_SNOOZE_PRESETS.find(isEvening);
  return setting ? resolveSnoozePreset(setting, now, formatTime, resolve, locale) : null;
}

export function memberKey(member: Member) {
  return JSON.stringify([member.environmentId, member.projectId]);
}

export function projectDeadline(choice: ProjectDuration, now: number, custom: string) {
  if (typeof choice !== "string") {
    // Keep the date the user saw, even if the editor stays open past midnight.
    const wake = Date.parse(choice.snoozedUntil);
    return wake > now ? wake : null;
  }
  const end = new Date(now);
  switch (choice) {
    case "hour":
      return end.setMinutes(60, 0, 0);
    case "sixty":
      return now + 3_600_000;
    case "today":
      return end.setHours(24, 0, 0, 0);
    case "custom": {
      const ms = Date.parse(custom);
      return Number.isFinite(ms) && ms > now ? ms : null;
    }
  }
}

const storageKey = "t3code:dashboard:project-snoozes:v1";
type Deadlines = ReadonlyMap<string, number>;

export function readDeadlines(raw: string | null, now: number): Deadlines {
  const result = new Map<string, number>();
  if (!raw) return result;
  try {
    const data: unknown = JSON.parse(raw);
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (
          Array.isArray(entry) &&
          typeof entry[0] === "string" &&
          typeof entry[1] === "number" &&
          Number.isSafeInteger(entry[1]) &&
          entry[1] > now &&
          entry[1] <= 8_640_000_000_000_000
        ) {
          result.set(entry[0], entry[1]);
        }
      }
    }
  } catch {
    // Invalid local state must never hide work.
    return result;
  }
  return result;
}

type SnoozeGroup = { key: string; memberProjectRefs: readonly Member[] };

export function projectRuleKey(group: SnoozeGroup) {
  return JSON.stringify(["project", group.key, "snooze"]);
}

// Older builds could snooze just one member. Keep the latest deadline for the whole project.
export function groupDeadline(group: SnoozeGroup, rules: Deadlines) {
  let end = rules.get(projectRuleKey(group)) ?? 0;
  for (const ref of group.memberProjectRefs) {
    end = Math.max(end, rules.get(memberKey(ref)) ?? 0);
  }
  return end || undefined;
}

export function snoozedMembers(groups: readonly SnoozeGroup[], rules: Deadlines) {
  if (!rules.size) return rules;
  const result = new Map(rules);
  for (const group of groups) {
    const end = groupDeadline(group, rules);
    if (end) for (const ref of group.memberProjectRefs) result.set(memberKey(ref), end);
  }
  return result;
}

function readLocal() {
  try {
    return readDeadlines(localStorage.getItem(storageKey), Date.now());
  } catch {
    return new Map<string, number>();
  }
}

let snapshot: Deadlines = readLocal();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function sync() {
  const deadlines = readLocal();
  clearTimeout(timer);
  if (deadlines.size && listeners.size) {
    const delay = Math.min(...deadlines.values()) - Date.now();
    timer = setTimeout(sync, Math.max(1, Math.min(delay, 2_147_483_647)));
  }
  if (
    snapshot.size === deadlines.size &&
    [...deadlines].every(([key, end]) => snapshot.get(key) === end)
  )
    return;
  snapshot = deadlines;
  for (const notify of listeners) notify();
}
function onStorage(event: StorageEvent) {
  if (event.key === null || event.key === storageKey) sync();
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      clearTimeout(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    }
  };
}
export function currentProjectSnoozes() {
  return snapshot;
}
export function useProjectSnoozes() {
  return useSyncExternalStore(subscribe, currentProjectSnoozes);
}

export function updateProjectSnoozes(
  keys: ReadonlySet<string>,
  until: number | null,
  expected: Deadlines,
) {
  try {
    const next = new Map(readDeadlines(localStorage.getItem(storageKey), Date.now()));
    for (const key of keys) {
      if (next.get(key) !== expected.get(key)) {
        sync();
        return "conflict";
      }
      if (until === null) next.delete(key);
      else next.set(key, until);
    }
    localStorage.setItem(storageKey, JSON.stringify([...next]));
    sync();
    return "saved";
  } catch {
    return "unavailable";
  }
}
