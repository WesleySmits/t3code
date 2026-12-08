import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  resolveThreadWorkingStartedAt,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
} from "@t3tools/client-runtime/state/thread-settled";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { isLatestRunSettled } from "../../session-logic";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";

export type DashboardAttentionKind =
  | "approval"
  | "input"
  | "guest"
  | "plan"
  | "limited"
  | "failed"
  | "completed";

export type DashboardRunningKind = "working" | "starting" | "waiting";

export interface DashboardAttentionItem {
  readonly thread: EnvironmentThreadShell;
  readonly kind: DashboardAttentionKind;
  readonly activityAt: string;
}

export interface DashboardRunningItem {
  readonly thread: EnvironmentThreadShell;
  readonly kind: DashboardRunningKind;
  readonly startedAt: string | null;
}

export interface DashboardDailyActivity {
  readonly completedToday: number;
  readonly settledToday: number;
  readonly createdToday: number;
  readonly runningSubagents: number;
}

export interface DashboardSnapshot {
  readonly attention: readonly DashboardAttentionItem[];
  readonly running: readonly DashboardRunningItem[];
  readonly dailyActivity: DashboardDailyActivity;
}

const ATTENTION_PRIORITY: Record<DashboardAttentionKind, number> = {
  approval: 0,
  input: 1,
  guest: 2,
  plan: 3,
  limited: 4,
  failed: 5,
  completed: 6,
};

export function localCalendarDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function resolveRunningKind(thread: EnvironmentThreadShell): DashboardRunningKind | null {
  if (
    thread.remoteWorking ||
    (thread.runtime?.status === "running" && thread.blockedOnThreadWait !== true) ||
    thread.runtime?.status === "waiting"
  ) {
    return "working";
  }
  if (
    thread.runtime?.status === "preparing" ||
    thread.runtime?.status === "starting" ||
    thread.runtime?.status === "queued"
  ) {
    return "starting";
  }
  if (
    (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) ||
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])
  ) {
    return "waiting";
  }
  return null;
}

function resolveAttentionKind(
  thread: EnvironmentThreadShell,
  lastVisitedAt: string | undefined,
  nowIso: string,
): DashboardAttentionKind | null {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "approval";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return "input";
  }
  if ((thread.pendingGuestMessageCount ?? 0) > 0) {
    return "guest";
  }
  if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now: nowIso })) {
    return null;
  }
  if (hasUnseenRunFailure({ ...thread, lastVisitedAt })) {
    return thread.runtime?.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  const hasPlanReady =
    !thread.hasPendingUserInput &&
    thread.interactionMode === "plan" &&
    isLatestRunSettled(thread.latestRun, thread.runtime) &&
    thread.hasActionableProposedPlan;
  if (hasPlanReady) {
    return "plan";
  }
  if (hasUnseenCompletion({ latestRun: thread.latestRun, lastVisitedAt })) {
    return "completed";
  }
  return null;
}

function parseTimestamp(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

export function classifyDashboardThreads(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly localLastVisitedAtById: Readonly<Record<string, string | undefined>>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly nowIso: string;
}): DashboardSnapshot {
  const todayDay = localCalendarDay(input.nowIso);
  const attention: DashboardAttentionItem[] = [];
  const running: DashboardRunningItem[] = [];
  let completedToday = 0;
  let settledToday = 0;
  let createdToday = 0;
  let runningSubagents = 0;

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (input.delegatedUnderParent.has(key)) continue;

    if (todayDay !== null) {
      if (
        thread.latestRun?.status === "completed" &&
        localCalendarDay(thread.latestRun.completedAt) === todayDay
      ) {
        completedToday += 1;
      }
      if (localCalendarDay(thread.settledAt) === todayDay) {
        settledToday += 1;
      }
      if (localCalendarDay(thread.createdAt) === todayDay) {
        createdToday += 1;
      }
    }

    const lastVisitedAt = resolveThreadLastVisitedAt(
      thread.lastVisitedAt,
      input.localLastVisitedAtById[key],
    );
    const attentionKind = resolveAttentionKind(thread, lastVisitedAt, input.nowIso);
    if (attentionKind !== null) {
      attention.push({
        thread,
        kind: attentionKind,
        activityAt:
          thread.pendingUserInputAt ??
          thread.latestRun?.completedAt ??
          thread.runtime?.updatedAt ??
          thread.updatedAt,
      });
      continue;
    }

    const runningKind = resolveRunningKind(thread);
    if (runningKind !== null) {
      runningSubagents += thread.runningSubagentCount ?? 0;
      running.push({
        thread,
        kind: runningKind,
        startedAt: resolveThreadWorkingStartedAt(thread),
      });
    }
  }

  attention.sort((left, right) => {
    const priorityDiff = ATTENTION_PRIORITY[left.kind] - ATTENTION_PRIORITY[right.kind];
    if (priorityDiff !== 0) return priorityDiff;
    return parseTimestamp(right.activityAt) - parseTimestamp(left.activityAt);
  });

  running.sort((left, right) => {
    const rightTime = parseTimestamp(right.startedAt ?? right.thread.updatedAt);
    const leftTime = parseTimestamp(left.startedAt ?? left.thread.updatedAt);
    return rightTime - leftTime;
  });

  return {
    attention,
    running,
    dailyActivity: {
      completedToday,
      settledToday,
      createdToday,
      runningSubagents,
    },
  };
}

export function formatCompactDuration(
  iso: string | null | undefined,
  nowMs: number,
): string | null {
  if (!iso) return null;
  const startMs = Date.parse(iso);
  if (Number.isNaN(startMs)) return null;
  const diffSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  if (diffSeconds < 60) return "<1m";
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (hours < 24) return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}
