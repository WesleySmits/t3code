import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { DashboardAttentionItem } from "./homeDashboard.logic";

export const dashboardThreadKey = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

export type DashboardScope = { dimension: "group" | "project"; key: string; name: string };
export type DashboardThreadFilter =
  | "all"
  | "needsYou"
  | "running"
  | "returned"
  | "snoozed"
  | "quiet"
  | "pinned";
export const DASHBOARD_THREAD_FILTERS: readonly DashboardThreadFilter[] = [
  "all",
  "needsYou",
  "running",
  "returned",
  "snoozed",
  "quiet",
  "pinned",
];

export function dashboardScopeKey(
  thread: EnvironmentThreadShell,
  dimension: DashboardScope["dimension"],
) {
  return dimension === "group"
    ? (thread.group?.id ?? "ungrouped")
    : `${thread.environmentId}:${thread.projectId}`;
}

export function inDashboardScope(thread: EnvironmentThreadShell, scope: DashboardScope | null) {
  return scope === null || dashboardScopeKey(thread, scope.dimension) === scope.key;
}

export function needsDashboardDecision(item: DashboardAttentionItem | undefined) {
  return item !== undefined && ["approval", "input", "guest", "plan"].includes(item.kind);
}

export function dashboardThreadStatus(
  thread: EnvironmentThreadShell,
  attention: DashboardAttentionItem | undefined,
  nowIso: string,
) {
  if (needsDashboardDecision(attention)) {
    return attention!.kind === "approval"
      ? "approval"
      : attention!.kind === "plan"
        ? "planReady"
        : "question";
  }
  if (attention?.kind === "failed" || attention?.kind === "limited") return "failed";
  if (effectiveSnoozed(thread, { now: nowIso })) return "snoozed";
  if (isThreadWorking(thread)) return "running";
  if (attention?.kind === "woke") return "returned";
  if (attention?.kind === "completed") return "ready";
  return "idle";
}

export function matchesDashboardFilter(
  thread: EnvironmentThreadShell,
  attention: DashboardAttentionItem | undefined,
  filter: DashboardThreadFilter,
  nowIso: string,
) {
  if (filter === "all") return true;
  if (filter === "needsYou") return needsDashboardDecision(attention);
  if (filter === "pinned") return thread.pinnedAt != null;
  if (filter === "quiet") {
    return (
      !needsDashboardDecision(attention) &&
      !isThreadWorking(thread) &&
      Date.parse(nowIso) - Date.parse(thread.updatedAt) >= 3 * 86_400_000
    );
  }
  return dashboardThreadStatus(thread, attention, nowIso) === filter;
}
