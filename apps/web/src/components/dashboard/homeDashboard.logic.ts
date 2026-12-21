import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  resolveThreadConnectionStatus,
  resolveThreadWorkingStartedAt,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
  isThreadWokeUnseen,
  threadWokeAt,
} from "@t3tools/client-runtime/state/thread-settled";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import {
  PROVIDER_DISPLAY_NAMES,
  type EnvironmentId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  type ThreadId,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  remainingPercent,
  type LimitAccount,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";

import { mSource, msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import { isLatestRunSettled } from "../../session-logic";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";

export type DashboardDecisionKind =
  | "approval"
  | "input"
  | "guest"
  | "plan"
  | "limited"
  | "failed"
  | "woke";

export type DashboardAttentionKind = DashboardDecisionKind | "completed";

export type DashboardRunningStage =
  | "starting"
  | "working"
  | "waiting_subagents"
  | "waiting_thread"
  | "waiting_background"
  | "remote";

export type DashboardPrBadgeTone = "error" | "warning" | "success" | "secondary";

export interface DashboardPrSummary {
  readonly number: number;
  readonly url: string;
  readonly state:
    | "conflicts"
    | "ci_failed"
    | "changes_requested"
    | "approved"
    | "ci_passed"
    | "draft"
    | "open";
  readonly tone: DashboardPrBadgeTone;
}

export interface DashboardAttentionItem {
  readonly thread: EnvironmentThreadShell;
  readonly kind: DashboardAttentionKind;
  readonly activityAt: string | null;
  readonly isNew: boolean;
  readonly reasonText: string | null;
  readonly isErrorReason: boolean;
  readonly prSummary: DashboardPrSummary | null;
}

export interface DashboardRunningItem {
  readonly thread: EnvironmentThreadShell;
  readonly stage: DashboardRunningStage;
  readonly stageDetail: string | null;
  readonly startedAt: string | null;
  readonly isLive: boolean;
  readonly countsAsLocalExecution: boolean;
  readonly connectionLabel: "offline" | "reconnecting" | "connecting" | "syncing" | null;
  readonly sameCheckoutCount: number;
}

export interface DashboardSnapshot {
  readonly decisions: readonly DashboardAttentionItem[];
  readonly unread: readonly DashboardAttentionItem[];
  readonly running: readonly DashboardRunningItem[];
  readonly staleRunning: readonly DashboardRunningItem[];
}

export interface DashboardQuotaWarning {
  readonly driver: string;
  readonly windowId: string;
  readonly windowKind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly windowLabel: string;
  readonly remainingPercent: number;
}

export type DashboardBurnRecommendation =
  | "burn"
  | "headroom"
  | "on_pace"
  | "session_tight"
  | "conserve";

export interface DashboardResetCreditSummary {
  readonly availableCount: number;
  readonly nextExpiresAtMs: number | null;
}

export interface DashboardQuotaBurnItem {
  readonly id: string;
  readonly driver: ServerProvider["driver"];
  readonly windowId: string;
  readonly windowKind: ServerProviderUsageWindow["kind"];
  readonly memberWindowIds: readonly string[];
  readonly title: string;
  readonly windowLabel: string;
  readonly remainingPercent: number;
  readonly paceRemainingPercent: number | null;
  readonly surplusPercent: number | null;
  readonly nextResetAtMs: number | null;
  readonly accountCount: number;
  readonly sessionMemberWindowIds: readonly string[];
  readonly sessionRemainingPercent: number | null;
  readonly sessionResetAtMs: number | null;
  readonly resetCredits: DashboardResetCreditSummary | null;
  readonly sessionResetCredits: DashboardResetCreditSummary | null;
  readonly recommendation: DashboardBurnRecommendation;
}

export const MAX_VISIBLE_BURN_CARDS = 4;

export interface DashboardQuotaBurnGuidance {
  readonly items: readonly DashboardQuotaBurnItem[];
  readonly topPick: DashboardQuotaBurnItem | null;
}

const DECISION_PRIORITY: Record<DashboardDecisionKind, number> = {
  approval: 0,
  input: 1,
  guest: 2,
  limited: 3,
  failed: 4,
  plan: 5,
  woke: 6,
};

function parseTimestamp(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

function compactText(value: string | null | undefined, maxLength = 120): string | null {
  if (!value) return null;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

export function localCalendarDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function extractDashboardPrSummary(
  pullRequests: ReadonlyArray<ThreadPullRequestLink> | undefined,
): DashboardPrSummary | null {
  if (!pullRequests || pullRequests.length === 0) return null;
  const visible = visibleThreadPullRequests(pullRequests);
  // Prefer open or actively watched PRs over already merged/closed ones.
  const openOrWatched = visible.filter(
    (link) => link.watch !== undefined || link.snapshot?.state === "open",
  );
  const candidate = openOrWatched.at(-1) ?? null;
  if (!candidate) return null;

  const { snapshot, watch } = candidate;
  if (
    watch?.conflicting ||
    snapshot?.mergeability === "conflicting" ||
    watch?.rebaseRequired ||
    snapshot?.rebaseRequired
  ) {
    return {
      number: candidate.number,
      url: candidate.url,
      state: "conflicts",
      tone: "warning",
    };
  }
  if ((watch?.failedChecks.length ?? 0) > 0 || snapshot?.checksState === "failing") {
    return {
      number: candidate.number,
      url: candidate.url,
      state: "ci_failed",
      tone: "error",
    };
  }
  if (snapshot?.reviewDecision === "changes-requested") {
    return {
      number: candidate.number,
      url: candidate.url,
      state: "changes_requested",
      tone: "warning",
    };
  }
  if (snapshot?.reviewDecision === "approved") {
    return {
      number: candidate.number,
      url: candidate.url,
      state: "approved",
      tone: "success",
    };
  }
  if (watch?.passed || snapshot?.checksState === "passing") {
    return {
      number: candidate.number,
      url: candidate.url,
      state: "ci_passed",
      tone: "success",
    };
  }
  if (snapshot?.isDraft) {
    return {
      number: candidate.number,
      url: candidate.url,
      state: "draft",
      tone: "secondary",
    };
  }
  return {
    number: candidate.number,
    url: candidate.url,
    state: "open",
    tone: "secondary",
  };
}

function resolveRunningStage(
  thread: EnvironmentThreadShell,
  activeDelegatedParentKeys?: ReadonlySet<string>,
): { readonly stage: DashboardRunningStage; readonly detail: string | null } | null {
  const status = thread.runtime?.status;
  if (status === "preparing" || status === "starting" || status === "queued") {
    return { stage: "starting", detail: null };
  }
  if (status === "running" && thread.blockedOnThreadWait === true) {
    return { stage: "waiting_thread", detail: null };
  }
  if (status === "running" || status === "waiting") {
    if ((thread.runningSubagentCount ?? 0) > 0 && status === "waiting") {
      return { stage: "waiting_subagents", detail: null };
    }
    return { stage: "working", detail: null };
  }
  if (backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])) {
    if ((thread.runningSubagentCount ?? 0) > 0) {
      return { stage: "waiting_subagents", detail: null };
    }
    const firstDescription = compactText(thread.pendingBackgroundTasks?.[0]?.description, 80);
    return { stage: "waiting_background", detail: firstDescription };
  }
  if (thread.remoteWorking) {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (!activeDelegatedParentKeys?.has(key)) {
      return { stage: "remote", detail: null };
    }
  }
  return null;
}

function resolveAttentionReason(
  thread: EnvironmentThreadShell,
  kind: DashboardAttentionKind,
): { readonly text: string | null; readonly isError: boolean } {
  if (kind === "failed" || kind === "limited") {
    return {
      text: compactText(thread.runtime?.lastError, 110),
      isError: true,
    };
  }
  const latestMessage = compactText(thread.source?.latestVisibleMessage?.text, 110);
  if (kind === "completed" || kind === "plan" || kind === "input" || kind === "woke") {
    return { text: latestMessage, isError: false };
  }
  return { text: null, isError: false };
}

function resolveAttentionActivityAt(
  thread: EnvironmentThreadShell,
  kind: DashboardAttentionKind,
  wokeAt: string | null,
): string | null {
  switch (kind) {
    case "input":
      return thread.pendingUserInputAt ?? thread.runtime?.updatedAt ?? thread.updatedAt;
    case "approval":
    case "guest":
      return thread.runtime?.updatedAt ?? thread.updatedAt;
    case "failed":
    case "limited":
      return (
        thread.latestRun?.completedAt ??
        thread.latestRun?.startedAt ??
        thread.runtime?.updatedAt ??
        thread.updatedAt
      );
    case "plan":
    case "completed":
      return thread.latestRun?.completedAt ?? thread.updatedAt;
    case "woke":
      return wokeAt ?? thread.updatedAt;
  }
}

function resolveAttentionKind(
  thread: EnvironmentThreadShell,
  lastVisitedAt: string | undefined,
  nowIso: string,
  wokeAt: string | null,
): DashboardAttentionKind | null {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "approval";
  }
  const isSnoozed = effectiveSnoozed(thread, { now: nowIso });
  if (
    !isSnoozed &&
    (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input")
  ) {
    return "input";
  }
  if ((thread.pendingGuestMessageCount ?? 0) > 0) {
    return "guest";
  }
  if (thread.settledOverride === "settled" || isSnoozed) {
    return null;
  }
  if (hasUnseenRunFailure({ ...thread, lastVisitedAt })) {
    return thread.runtime?.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  // Background work holds completion: never surface Plan Ready or Unread while subagents/tasks run.
  if (backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])) {
    return null;
  }
  const hasPlanReady =
    !thread.hasPendingUserInput &&
    thread.interactionMode === "plan" &&
    isLatestRunSettled(thread.latestRun, thread.runtime) &&
    thread.hasActionableProposedPlan;
  if (hasPlanReady) {
    return "plan";
  }
  if (
    isThreadWokeUnseen({
      wokeAt,
      settled: false,
      lastVisitedAt,
      latestRunCompletedAt: thread.latestRun?.completedAt ?? null,
    })
  ) {
    return "woke";
  }
  if (hasUnseenCompletion({ latestRun: thread.latestRun, lastVisitedAt })) {
    return "completed";
  }
  return null;
}

const DELEGATED_TASK_NODE_PREFIX = "node:delegated-task:";

function isRemoteDelegatedTaskId(taskId: string): boolean {
  if (!taskId.startsWith(DELEGATED_TASK_NODE_PREFIX)) return false;
  let commandId: string;
  try {
    commandId = decodeURIComponent(taskId.slice(DELEGATED_TASK_NODE_PREFIX.length));
  } catch {
    return false;
  }
  return (
    commandId.startsWith("command:remote-followup:") ||
    commandId.startsWith("command:remote-delegate:") ||
    /^command:mcp:[^:]+:remote-delegate:/.test(commandId)
  );
}

function isOnlyWaitingOnRemoteChildren(
  thread: EnvironmentThreadShell,
  remoteChildIds: ReadonlySet<ThreadId> | undefined,
): boolean {
  const status = thread.runtime?.status;
  if (
    status === "preparing" ||
    status === "starting" ||
    status === "queued" ||
    status === "running" ||
    status === "waiting"
  ) {
    return false;
  }
  const holdingTasks = (thread.pendingBackgroundTasks ?? []).filter((task) =>
    backgroundWorkHoldsCompletion([task]),
  );
  if (holdingTasks.length === 0) {
    return thread.remoteWorking === true && (remoteChildIds?.size ?? 0) > 0;
  }
  return holdingTasks.every((task) => {
    if (task.kind !== "subagent") return false;
    if (task.childThreadId !== undefined) {
      return remoteChildIds?.has(task.childThreadId) === true;
    }
    return isRemoteDelegatedTaskId(task.taskId);
  });
}

function isBlockingUserDecision(thread: EnvironmentThreadShell): boolean {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") return true;
  if (
    (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") &&
    thread.source?.pendingRuntimeRequest?.blocking !== false
  ) {
    return true;
  }
  return false;
}

function threadCheckoutKey(
  thread: EnvironmentThreadShell,
  projectByKey: ReadonlyMap<string, EnvironmentProject>,
): string | null {
  const root =
    thread.worktreePath ??
    projectByKey.get(`${thread.environmentId}:${thread.projectId}`)?.workspaceRoot ??
    null;
  if (!root) return null;
  return `${thread.environmentId}:${root}`;
}

export function classifyDashboardThreads(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projects: readonly EnvironmentProject[];
  readonly localLastVisitedAtById: Readonly<Record<string, string | undefined>>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly liveShellEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly environmentFilter: EnvironmentId | null;
  readonly nowIso: string;
  readonly lastDashboardVisitMs: number;
}): DashboardSnapshot {
  // Keep parent rollups for triage (decisions/unread), but attribute active runs to executing shells.
  const triageThreads = filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
    environmentId: input.environmentFilter,
  });
  const runningThreads = filterVisibleThreadListThreads(input.threads, {
    environmentId: input.environmentFilter,
  });

  const activeDelegatedParentKeys = new Set<string>();
  const activeRemoteChildIdsByParent = new Map<string, Set<ThreadId>>();
  for (const thread of input.threads) {
    if (thread.archivedAt !== null || thread.delegatedFrom == null) continue;
    if (isBlockingUserDecision(thread) || resolveRunningStage(thread) !== null) {
      const parentKey = scopedThreadKey(
        scopeThreadRef(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId),
      );
      activeDelegatedParentKeys.add(parentKey);
      if (thread.delegatedFrom.environmentId !== thread.environmentId) {
        let remoteIds = activeRemoteChildIdsByParent.get(parentKey);
        if (!remoteIds) {
          remoteIds = new Set();
          activeRemoteChildIdsByParent.set(parentKey, remoteIds);
        }
        remoteIds.add(thread.id);
      }
    }
  }

  const projectByKey = new Map<string, EnvironmentProject>();
  for (const project of input.projects) {
    projectByKey.set(`${project.environmentId}:${project.id}`, project);
  }

  const decisions: DashboardAttentionItem[] = [];
  const unread: DashboardAttentionItem[] = [];
  const rawLiveRunning: Array<{
    readonly thread: EnvironmentThreadShell;
    readonly stage: DashboardRunningStage;
    readonly stageDetail: string | null;
    readonly startedAt: string | null;
    readonly countsAsLocalExecution: boolean;
    readonly checkoutKey: string | null;
  }> = [];
  const staleRunning: DashboardRunningItem[] = [];

  for (const thread of triageThreads) {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const lastVisitedAt = resolveThreadLastVisitedAt(
      thread.lastVisitedAt,
      input.localLastVisitedAtById[key],
    );
    const wokeAt = threadWokeAt(thread, { now: input.nowIso });
    const attentionKind = resolveAttentionKind(thread, lastVisitedAt, input.nowIso, wokeAt);

    if (attentionKind !== null) {
      const activityAt = resolveAttentionActivityAt(thread, attentionKind, wokeAt);
      const reason = resolveAttentionReason(thread, attentionKind);
      const item: DashboardAttentionItem = {
        thread,
        kind: attentionKind,
        activityAt,
        isNew:
          input.lastDashboardVisitMs > 0 && parseTimestamp(activityAt) > input.lastDashboardVisitMs,
        reasonText: reason.text,
        isErrorReason: reason.isError,
        prSummary: extractDashboardPrSummary(thread.pullRequests),
      };
      if (attentionKind === "completed") {
        unread.push(item);
      } else {
        decisions.push(item);
      }
    }
  }

  for (const thread of runningThreads) {
    // Exclude runs blocked on a user decision (even when snoozed) from active work.
    if (isBlockingUserDecision(thread)) continue;
    const runningInfo = resolveRunningStage(thread, activeDelegatedParentKeys);
    if (runningInfo === null) continue;

    const connectionStatus = resolveThreadConnectionStatus(thread);
    const shellIsLive = input.liveShellEnvironmentIds.has(thread.environmentId);
    const startedAt = resolveThreadWorkingStartedAt(thread);

    if (connectionStatus === null && shellIsLive) {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      const countsAsLocalExecution = !isOnlyWaitingOnRemoteChildren(
        thread,
        activeRemoteChildIdsByParent.get(key),
      );
      rawLiveRunning.push({
        thread,
        stage: runningInfo.stage,
        stageDetail: runningInfo.detail,
        startedAt,
        countsAsLocalExecution,
        checkoutKey: countsAsLocalExecution ? threadCheckoutKey(thread, projectByKey) : null,
      });
    } else {
      staleRunning.push({
        thread,
        stage: runningInfo.stage,
        stageDetail: runningInfo.detail,
        startedAt,
        isLive: false,
        countsAsLocalExecution: false,
        connectionLabel: connectionStatus ?? "syncing",
        sameCheckoutCount: 0,
      });
    }
  }

  const checkoutCounts = new Map<string, number>();
  for (const entry of rawLiveRunning) {
    if (!entry.countsAsLocalExecution || entry.checkoutKey === null) continue;
    checkoutCounts.set(entry.checkoutKey, (checkoutCounts.get(entry.checkoutKey) ?? 0) + 1);
  }

  const running: DashboardRunningItem[] = rawLiveRunning.map((entry) => ({
    thread: entry.thread,
    stage: entry.stage,
    stageDetail: entry.stageDetail,
    startedAt: entry.startedAt,
    isLive: true,
    countsAsLocalExecution: entry.countsAsLocalExecution,
    connectionLabel: null,
    sameCheckoutCount:
      !entry.countsAsLocalExecution || entry.checkoutKey === null
        ? 0
        : Math.max(0, (checkoutCounts.get(entry.checkoutKey) ?? 1) - 1),
  }));

  decisions.sort((left, right) => {
    const leftPriority = DECISION_PRIORITY[left.kind as DashboardDecisionKind];
    const rightPriority = DECISION_PRIORITY[right.kind as DashboardDecisionKind];
    if (leftPriority !== rightPriority) return leftPriority - rightPriority;
    return parseTimestamp(right.activityAt) - parseTimestamp(left.activityAt);
  });

  unread.sort((left, right) => parseTimestamp(right.activityAt) - parseTimestamp(left.activityAt));

  // Oldest known start first so long-running work surfaces at the top.
  const compareRunningOldestFirst = (left: DashboardRunningItem, right: DashboardRunningItem) => {
    const leftMs = parseTimestamp(left.startedAt);
    const rightMs = parseTimestamp(right.startedAt);
    if (leftMs > 0 && rightMs > 0) return leftMs - rightMs;
    if (leftMs > 0) return -1;
    if (rightMs > 0) return 1;
    return parseTimestamp(right.thread.updatedAt) - parseTimestamp(left.thread.updatedAt);
  };

  running.sort(compareRunningOldestFirst);
  staleRunning.sort(compareRunningOldestFirst);

  return {
    decisions,
    unread,
    running,
    staleRunning,
  };
}

export function resolveHighestQuotaWarning(
  providersByEnvironment: ReadonlyMap<
    EnvironmentId,
    ReadonlyArray<{
      readonly displayName?: string | undefined;
      readonly driver: string;
      readonly usageLimits?:
        | {
            readonly windows?: ReadonlyArray<ServerProviderUsageWindow> | undefined;
          }
        | null
        | undefined;
    }>
  >,
  connectedEnvironmentIds: ReadonlySet<EnvironmentId>,
): DashboardQuotaWarning | null {
  let tightest: DashboardQuotaWarning | null = null;
  for (const [environmentId, providers] of providersByEnvironment) {
    if (!connectedEnvironmentIds.has(environmentId)) continue;
    for (const provider of providers) {
      const windows = provider.usageLimits?.windows;
      if (!windows || windows.length === 0) continue;
      for (const window of windows) {
        const remaining = remainingPercent(window);
        if (remaining > 20) continue;
        if (tightest === null || remaining < tightest.remainingPercent) {
          tightest = {
            driver: provider.driver,
            windowId: window.id,
            windowKind: window.kind,
            label: provider.displayName ?? provider.driver,
            windowLabel: window.label,
            remainingPercent: remaining,
          };
        }
      }
    }
  }
  return tightest;
}

const BURN_RECOMMENDATION_RANK: Record<DashboardBurnRecommendation, number> = {
  burn: 0,
  headroom: 1,
  on_pace: 2,
  session_tight: 3,
  conserve: 4,
};

const GENERIC_WINDOW_LABEL_RE =
  /^(weekly|monthly|session|overall|5[- ]?h(?:our)?s?|7[- ]?d(?:ay)?s?)$/i;

function antigravityBucketKey(window: Pick<LimitPoolWindow, "id" | "label">): string | null {
  const prefix = window.id.match(/^(gemini|3p)(?:[-_]|$)/i)?.[1]?.toLowerCase();
  if (prefix) return prefix;
  const label = window.label.toLowerCase();
  if (label.includes("gemini")) return "gemini";
  if (label.includes("claude") || label.includes("gpt") || label.includes("3p")) return "3p";
  return null;
}

function formatBurnItemTitle(driver: ServerProvider["driver"], windowLabel: string): string {
  const providerName = PROVIDER_DISPLAY_NAMES[driver] ?? String(driver);
  const cleanedLabel = windowLabel
    .replace(/\s*[·-]\s*(weekly|monthly|7[- ]?days?|5[- ]?hours?|session)$/i, "")
    .trim();
  if (!cleanedLabel || GENERIC_WINDOW_LABEL_RE.test(cleanedLabel)) {
    return providerName;
  }
  if (cleanedLabel.toLowerCase().startsWith(providerName.toLowerCase())) {
    return cleanedLabel;
  }
  const shortProvider = providerName === "Claude Code" ? "Claude" : providerName;
  return `${shortProvider} · ${cleanedLabel}`;
}

const RESET_CREDIT_URGENT_MS = 72 * 60 * 60 * 1000;

function isFableWindow(window: Pick<LimitPoolWindow, "id" | "label">): boolean {
  return /fable/i.test(window.id) || /fable/i.test(window.label);
}

function nextFutureResetAtMs(window: LimitPoolWindow, nowMs: number): number | null {
  return window.resets.find((reset) => reset.at > nowMs)?.at ?? null;
}

function optionAppliesToWindow(
  optionLabel: string,
  window: Pick<LimitPoolWindow, "id" | "kind" | "label">,
  isSharedWeeklyTarget: boolean,
  sessionOnly: boolean,
): boolean {
  const lower = optionLabel.toLowerCase();
  // Monthly spend caps are never refilled by rate-limit reset credits.
  if (window.kind === "monthly") return false;
  if (isFableWindow(window)) {
    return lower.includes("fable");
  }
  if (window.kind === "session") {
    return (
      lower.includes("5-hour") ||
      lower.includes("session") ||
      (!sessionOnly && lower.includes("full"))
    );
  }
  if (window.kind === "weekly") {
    if (!isSharedWeeklyTarget) return false;
    return !lower.includes("fable") && !lower.includes("5-hour") && !lower.includes("session");
  }
  return false;
}

function resolveMatchingResetCredits(
  window: LimitPoolWindow,
  options: {
    readonly isSharedWeeklyTarget: boolean;
    readonly isPrimaryFallbackWindow: boolean;
    readonly sessionOnly?: boolean;
  },
  nowMs: number,
): DashboardResetCreditSummary | null {
  let availableCount = 0;
  let nextExpiresAtMs: number | null = null;

  for (const member of window.members) {
    const credits = member.account.limits.resetCredits;
    if (!credits || credits.availableCount <= 0) continue;

    if (credits.options && credits.options.length > 0) {
      for (const option of credits.options) {
        if (
          option.availableCount <= 0 ||
          !optionAppliesToWindow(
            option.label,
            window,
            options.isSharedWeeklyTarget,
            options.sessionOnly === true,
          )
        ) {
          continue;
        }
        const expiresMs = option.expiresAt ? Date.parse(option.expiresAt) : Number.NaN;
        if (Number.isFinite(expiresMs) && expiresMs <= nowMs) continue;
        availableCount += option.availableCount;
        if (Number.isFinite(expiresMs)) {
          nextExpiresAtMs =
            nextExpiresAtMs === null ? expiresMs : Math.min(nextExpiresAtMs, expiresMs);
        }
      }
      continue;
    }

    if (!options.isPrimaryFallbackWindow) continue;
    const expiresMs = credits.nextExpiresAt ? Date.parse(credits.nextExpiresAt) : Number.NaN;
    if (Number.isFinite(expiresMs) && expiresMs <= nowMs) continue;
    availableCount += credits.availableCount;
    if (Number.isFinite(expiresMs)) {
      nextExpiresAtMs = nextExpiresAtMs === null ? expiresMs : Math.min(nextExpiresAtMs, expiresMs);
    }
  }

  if (availableCount <= 0) return null;
  return {
    availableCount,
    nextExpiresAtMs,
  };
}

function earliestUrgentExpiryMs(item: DashboardQuotaBurnItem, nowMs: number): number | null {
  let earliest: number | null = null;
  for (const summary of [item.resetCredits, item.sessionResetCredits]) {
    const expiresAt = summary?.nextExpiresAtMs ?? null;
    if (expiresAt === null || expiresAt <= nowMs || expiresAt - nowMs > RESET_CREDIT_URGENT_MS) {
      continue;
    }
    earliest = earliest === null ? expiresAt : Math.min(earliest, expiresAt);
  }
  return earliest;
}

function sharedWeeklyStatus(
  driver: ServerProvider["driver"],
  window: LimitPoolWindow,
): "ok" | "unconfirmed" | "exhausted" {
  if (driver !== "claudeAgent" || window.kind !== "weekly" || window.id === "seven_day") {
    return "ok";
  }
  let sawSharedWeekly = false;
  for (const member of window.members) {
    const shared = member.account.limits.windows.find((candidate) => candidate.id === "seven_day");
    if (!shared) continue;
    sawSharedWeekly = true;
    if (remainingPercent(member.window) > 20 && remainingPercent(shared) > 20) {
      return "ok";
    }
  }
  return sawSharedWeekly ? "exhausted" : "unconfirmed";
}

export function isQuotaWarningCoveredByVisibleCards(
  warning: DashboardQuotaWarning | null,
  visibleItems: readonly DashboardQuotaBurnItem[],
): boolean {
  if (warning === null) return false;
  return visibleItems.some((item) => {
    if (item.driver !== warning.driver) return false;
    if (
      item.windowKind === warning.windowKind &&
      item.memberWindowIds.includes(warning.windowId) &&
      item.remainingPercent <= warning.remainingPercent
    ) {
      return true;
    }
    // BurnQuotaCard only renders sessionRemainingPercent when recommendation === "session_tight".
    if (
      item.recommendation === "session_tight" &&
      warning.windowKind === "session" &&
      item.sessionRemainingPercent !== null &&
      item.sessionRemainingPercent <= warning.remainingPercent &&
      item.sessionMemberWindowIds.includes(warning.windowId)
    ) {
      return true;
    }
    return false;
  });
}

export function resolveQuotaBurnGuidance(
  presentations: LimitPresentations,
  nowMs: number,
  transform?: (account: LimitAccount) => LimitAccount,
): DashboardQuotaBurnGuidance {
  if (presentations.size === 0 || Number.isNaN(nowMs)) {
    return { items: [], topPick: null };
  }
  const accounts = collectLimitAccounts(presentations);
  if (accounts.length === 0) {
    return { items: [], topPick: null };
  }
  const pools = collectLimitPools(transform ? accounts.map(transform) : accounts, nowMs);
  const items: DashboardQuotaBurnItem[] = [];

  for (const pool of pools) {
    const windows = displayLimitWindows(pool);
    if (windows.length === 0) continue;

    const renewalWindows = windows.filter(
      (window) => window.kind === "weekly" || window.kind === "monthly",
    );
    const weeklyWindows = windows.filter((window) => window.kind === "weekly");
    const sessionWindows = windows.filter((window) => window.kind === "session");
    const targetWindows = renewalWindows.length > 0 ? renewalWindows : windows;

    // For Claude, only `seven_day` is the shared weekly allowance (never attach Weekly/Full
    // resets to model-specific buckets like `seven_day_opus`).
    const sharedWeeklyWindow =
      pool.driver === "claudeAgent"
        ? (weeklyWindows.find((window) => window.id === "seven_day") ?? null)
        : (weeklyWindows.find((window) => window.id === "seven_day") ??
          weeklyWindows.find((window) => !isFableWindow(window)) ??
          null);
    const sharedWeeklyTargetId = sharedWeeklyWindow?.id ?? null;
    const sessionCreditsTargetId = sharedWeeklyTargetId ?? targetWindows[0]?.id ?? null;

    for (const window of targetWindows) {
      const matchingSession =
        window.kind === "session"
          ? null
          : (sessionWindows.find((candidate) => {
              if (pool.driver !== "antigravity") return true;
              const targetBucket = antigravityBucketKey(window);
              const sessionBucket = antigravityBucketKey(candidate);
              return (
                targetBucket === null || sessionBucket === null || targetBucket === sessionBucket
              );
            }) ?? null);

      const tightSession =
        matchingSession !== null && matchingSession.remainingPercent <= 20 ? matchingSession : null;
      const surplusPercent =
        window.paceRemainingPercent !== null
          ? window.remainingPercent - window.paceRemainingPercent
          : null;
      const isSharedWeeklyTarget = window.kind === "weekly" && window.id === sharedWeeklyTargetId;
      const resetCredits = resolveMatchingResetCredits(
        window,
        {
          isSharedWeeklyTarget,
          isPrimaryFallbackWindow: isSharedWeeklyTarget,
        },
        nowMs,
      );
      const sessionResetCredits =
        matchingSession !== null && window.id === sessionCreditsTargetId
          ? resolveMatchingResetCredits(
              matchingSession,
              {
                isSharedWeeklyTarget: false,
                isPrimaryFallbackWindow: false,
                sessionOnly: true,
              },
              nowMs,
            )
          : null;
      const urgentReset =
        resetCredits !== null &&
        resetCredits.nextExpiresAtMs !== null &&
        resetCredits.nextExpiresAtMs - nowMs <= RESET_CREDIT_URGENT_MS;

      const sharedStatus = sharedWeeklyStatus(pool.driver, window);

      let recommendation: DashboardBurnRecommendation;
      if (window.remainingPercent <= 20 || sharedStatus === "exhausted") {
        recommendation = "conserve";
      } else if (tightSession !== null) {
        recommendation = "session_tight";
      } else if (sharedStatus === "unconfirmed") {
        recommendation = window.pace === "ahead" ? "conserve" : "on_pace";
      } else if (urgentReset || (resetCredits !== null && resetCredits.availableCount >= 2)) {
        recommendation = "burn";
      } else if (window.pace === "under") {
        const resettingSoon =
          window.paceRemainingPercent !== null && window.paceRemainingPercent <= 35;
        recommendation =
          surplusPercent !== null &&
          (surplusPercent >= 20 || (surplusPercent >= 10 && resettingSoon))
            ? "burn"
            : "headroom";
      } else if (window.pace === "ahead") {
        recommendation = "conserve";
      } else {
        recommendation = "on_pace";
      }

      items.push({
        id: `${pool.driver}:${window.id}`,
        driver: pool.driver,
        windowId: window.id,
        windowKind: window.kind,
        memberWindowIds: [...new Set(window.members.map((member) => member.window.id))],
        title: formatBurnItemTitle(pool.driver, window.label),
        windowLabel: window.label,
        remainingPercent: window.remainingPercent,
        paceRemainingPercent: window.paceRemainingPercent,
        surplusPercent,
        nextResetAtMs: nextFutureResetAtMs(window, nowMs),
        accountCount: window.members.length,
        sessionMemberWindowIds: matchingSession
          ? [...new Set(matchingSession.members.map((member) => member.window.id))]
          : [],
        sessionRemainingPercent: tightSession ? tightSession.remainingPercent : null,
        sessionResetAtMs: tightSession ? nextFutureResetAtMs(tightSession, nowMs) : null,
        resetCredits,
        sessionResetCredits,
        recommendation,
      });
    }
  }

  items.sort((left, right) => {
    const leftUrgentExp = earliestUrgentExpiryMs(left, nowMs);
    const rightUrgentExp = earliestUrgentExpiryMs(right, nowMs);
    const leftUrgent = leftUrgentExp !== null;
    const rightUrgent = rightUrgentExp !== null;

    // Prioritize any card with an urgent expiring credit (including 5h credits) for visibility
    // without changing a tight session's recommendation.
    if (leftUrgent !== rightUrgent) return leftUrgent ? -1 : 1;
    if (leftUrgent && rightUrgent) {
      const leftBurn = left.recommendation === "burn";
      const rightBurn = right.recommendation === "burn";
      if (leftBurn !== rightBurn) return leftBurn ? -1 : 1;
      if (leftUrgentExp !== rightUrgentExp) return leftUrgentExp - rightUrgentExp;
    }

    const rankDiff =
      BURN_RECOMMENDATION_RANK[left.recommendation] -
      BURN_RECOMMENDATION_RANK[right.recommendation];
    if (rankDiff !== 0) return rankDiff;

    if (left.recommendation === "burn" || left.recommendation === "headroom") {
      const surplusDiff = (right.surplusPercent ?? 0) - (left.surplusPercent ?? 0);
      if (surplusDiff !== 0) return surplusDiff;
      const leftReset = left.nextResetAtMs ?? Number.POSITIVE_INFINITY;
      const rightReset = right.nextResetAtMs ?? Number.POSITIVE_INFINITY;
      if (leftReset !== rightReset) return leftReset - rightReset;
      return right.remainingPercent - left.remainingPercent;
    }

    if (left.recommendation === "conserve" || left.recommendation === "session_tight") {
      const leftCap = left.sessionRemainingPercent ?? left.remainingPercent;
      const rightCap = right.sessionRemainingPercent ?? right.remainingPercent;
      if (leftCap !== rightCap) return leftCap - rightCap;
    }

    return right.remainingPercent - left.remainingPercent;
  });

  const topPick =
    items.find((item) => item.recommendation === "burn" || item.recommendation === "headroom") ??
    null;

  return { items, topPick };
}

export function formatCompactDuration(
  iso: string | null | undefined,
  nowMs: number,
  resolve: MessageResolver = mSource,
): string | null {
  if (!iso || Number.isNaN(nowMs)) return null;
  const startMs = Date.parse(iso);
  if (Number.isNaN(startMs)) return null;
  const diffSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  if (diffSeconds < 60) {
    return resolve(msg({ context: "compact duration under one minute" })`<1m`);
  }
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) {
    return resolve(msg({ context: "minutes, abbreviated" })`${{ count: minutes }}m`);
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (hours < 24) {
    return remMinutes > 0
      ? resolve(msg`${{ hours }}h ${{ minutes: remMinutes }}m`)
      : resolve(msg({ context: "hours, abbreviated" })`${{ count: hours }}h`);
  }
  const days = Math.floor(hours / 24);
  return resolve(msg({ context: "days, abbreviated" })`${{ count: days }}d`);
}
