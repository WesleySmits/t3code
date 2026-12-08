import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { classifyDashboardThreads, formatCompactDuration } from "./homeDashboard.logic";

function makeThread(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make("env-local"),
    id: ThreadId.make(id),
    projectId: ProjectId.make("proj-1"),
    title: `Thread ${id}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: null,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: null,
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    handoff: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 1,
    visibleItemCount: 1,
    createdAt: "2026-12-07T10:00:00.000Z",
    updatedAt: "2026-12-08T10:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    lastVisitedAt: "2026-12-08T09:00:00.000Z",
    ...overrides,
  } as EnvironmentThreadShell;
}

describe("classifyDashboardThreads", () => {
  const nowIso = "2026-12-08T12:00:00.000Z";

  it("ranks waiting-on-you items by urgency ahead of running items", () => {
    const approvalThread = makeThread("t-approval", {
      hasPendingApprovals: true,
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-1"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-12-08T11:50:00.000Z",
      },
    });
    const inputThread = makeThread("t-input", {
      hasPendingUserInput: true,
      updatedAt: "2026-12-08T11:55:00.000Z",
    });
    const completedThread = makeThread("t-done", {
      latestRun: {
        runId: RunId.make("r-2"),
        status: "completed",
        requestedAt: "2026-12-08T11:30:00.000Z",
        startedAt: "2026-12-08T11:31:00.000Z",
        completedAt: "2026-12-08T11:40:00.000Z",
        assistantMessageId: null,
      },
      lastVisitedAt: "2026-12-08T11:00:00.000Z",
    });
    const workingThread = makeThread("t-working", {
      runningSubagentCount: 2,
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-3"),
        activityStartedAt: "2026-12-08T11:52:00.000Z",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-12-08T11:58:00.000Z",
      },
    });
    const waitingThread = makeThread("t-waiting", {
      blockedOnThreadWait: true,
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-4"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-12-08T11:51:00.000Z",
      },
    });

    const result = classifyDashboardThreads({
      threads: [completedThread, waitingThread, inputThread, workingThread, approvalThread],
      localLastVisitedAtById: {},
      delegatedUnderParent: new Set(),
      nowIso,
    });

    expect(result.attention.map((item) => [item.thread.id, item.kind])).toEqual([
      ["t-approval", "approval"],
      ["t-input", "input"],
      ["t-done", "completed"],
    ]);
    expect(result.running.map((item) => [item.thread.id, item.kind])).toEqual([
      ["t-working", "working"],
      ["t-waiting", "waiting"],
    ]);
    expect(result.dailyActivity.completedToday).toBe(1);
    expect(result.dailyActivity.runningSubagents).toBe(2);
  });

  it("excludes archived, settled, and snoozed threads from waiting-on-you while counting settledToday", () => {
    const settledThread = makeThread("t-settled", {
      settledOverride: "settled",
      settledAt: "2026-12-08T11:00:00.000Z",
      latestRun: {
        runId: RunId.make("r-s"),
        status: "completed",
        requestedAt: "2026-12-08T10:30:00.000Z",
        startedAt: "2026-12-08T10:31:00.000Z",
        completedAt: "2026-12-08T10:45:00.000Z",
        assistantMessageId: null,
      },
      lastVisitedAt: "2026-12-08T10:00:00.000Z",
    });
    const snoozedThread = makeThread("t-snoozed", {
      snoozedUntil: "2026-12-08T15:00:00.000Z",
      latestRun: {
        runId: RunId.make("r-z"),
        status: "completed",
        requestedAt: "2026-12-08T10:00:00.000Z",
        startedAt: "2026-12-08T10:01:00.000Z",
        completedAt: "2026-12-08T10:05:00.000Z",
        assistantMessageId: null,
      },
      lastVisitedAt: "2026-12-08T09:00:00.000Z",
    });
    const archivedThread = makeThread("t-archived", {
      archivedAt: "2026-12-08T11:30:00.000Z",
      hasPendingApprovals: true,
    });

    const result = classifyDashboardThreads({
      threads: [settledThread, snoozedThread, archivedThread],
      localLastVisitedAtById: {},
      delegatedUnderParent: new Set(),
      nowIso,
    });

    expect(result.attention).toHaveLength(0);
    expect(result.running).toHaveLength(0);
    expect(result.dailyActivity.settledToday).toBe(1);
    expect(result.dailyActivity.completedToday).toBe(2);
  });
});

describe("formatCompactDuration", () => {
  it("formats elapsed durations compactly", () => {
    const nowMs = Date.parse("2026-12-08T12:00:00.000Z");
    expect(formatCompactDuration("2026-12-08T11:59:30.000Z", nowMs)).toBe("<1m");
    expect(formatCompactDuration("2026-12-08T11:54:00.000Z", nowMs)).toBe("6m");
    expect(formatCompactDuration("2026-12-08T10:45:00.000Z", nowMs)).toBe("1h 15m");
    expect(formatCompactDuration("2026-12-06T12:00:00.000Z", nowMs)).toBe("2d");
  });
});
