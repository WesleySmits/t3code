import { threadKey } from "@t3tools/client-runtime/state/entities";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  type ServerProvider,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  groupDeadline,
  projectRuleKey,
  snoozedMembers,
  memberKey,
  projectDeadline,
  projectEvening,
  readDeadlines,
} from "./projectSnooze";

import {
  classifyDashboardThreads,
  extractDashboardPrSummary,
  formatCompactDuration,
  isQuotaWarningCoveredByVisibleCards,
  resolveHighestQuotaWarning,
  resolveQuotaBurnGuidance,
} from "./homeDashboard.logic";
import {
  suggestDashboardGroups,
  type GroupSuggestionThread,
} from "./homeDashboardSuggestions.logic";

describe("dashboard local grouping suggestions", () => {
  const grouped = (
    key: string,
    title: string,
    group: GroupSuggestionThread["group"] = null,
  ): GroupSuggestionThread => ({ key, title, group });
  const nightly = { id: "nightly", name: "Nightly releases" };

  it("learns an existing group from related titles without moving assigned threads", () => {
    const ideas = suggestDashboardGroups([
      grouped("mac:one", "Nightly release rollback bundle", nightly),
      grouped("imac:two", "Nightly release packaging", nightly),
      grouped("mac:three", "Nightly release verification"),
      grouped("imac:four", "Invoice address validation", { id: "orders", name: "Orders" }),
    ]);
    expect(ideas).toHaveLength(1);
    expect(ideas[0]).toMatchObject({ targetGroupId: "nightly", threadKeys: ["mac:three"] });
    expect(ideas[0]!.terms).toEqual(expect.arrayContaining(["nightly", "release"]));
  });

  it("clusters new related work across machines and ignores generic overlap", () => {
    const ideas = suggestDashboardGroups([
      grouped("mac:a", "Customer receipt email templates"),
      grouped("imac:b", "Customer receipt email translations"),
      grouped("mac:c", "Review project implementation"),
      grouped("imac:d", "Review project setup"),
      grouped("mac:e", "Customer shipping calculator"),
    ]);
    expect(ideas).toHaveLength(1);
    expect(ideas[0]).toMatchObject({ targetGroupId: null, threadKeys: ["imac:b", "mac:a"] });
    expect(ideas[0]!.terms).toEqual(expect.arrayContaining(["receipt", "email"]));
  });

  it("honors scoped exclusions and distinguishes future proposals to the same group", () => {
    const examples = [
      grouped("mac:a", "Nightly release builds", nightly),
      grouped("imac:b", "Nightly release packages"),
    ];
    const first = suggestDashboardGroups(examples)[0]!;
    expect(suggestDashboardGroups(examples, new Set(["imac:b"]))).toEqual([]);
    const future = suggestDashboardGroups([
      ...examples,
      grouped("mac:c", "Nightly release artifacts"),
    ])[0]!;
    expect(future.id).not.toBe(first.id);
    expect(future.threadKeys).toEqual(["imac:b", "mac:c"]);
  });

  it("abstains from ambiguous existing groups", () => {
    const ideas = suggestDashboardGroups([
      grouped("a", "Customer receipt email", { id: "one", name: "Receipt email" }),
      grouped("b", "Customer receipt email", { id: "two", name: "Receipt email" }),
      grouped("c", "Customer receipt email update"),
    ]);
    expect(ideas).toEqual([]);
  });
});

const ENV_LOCAL = EnvironmentId.make("env-local");
const ENV_VPS = EnvironmentId.make("env-vps");

function makeProject(
  id: string,
  workspaceRoot: string,
  environmentId: EnvironmentId = ENV_LOCAL,
): EnvironmentProject {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: TrimmedNonEmptyString.make(id),
    workspaceRoot: TrimmedNonEmptyString.make(workspaceRoot),
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-12-08T08:00:00.000Z",
    updatedAt: "2026-12-08T10:00:00.000Z",
    scripts: [],
  };
}

function makeThread(
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell {
  const threadId = ThreadId.make(id);
  const environmentId = overrides.environmentId ?? ENV_LOCAL;
  const projectId = overrides.projectId ?? ProjectId.make("proj-1");
  const shell = presentThreadShell(environmentId, {
    id: threadId,
    projectId,
    title: overrides.title ?? `Thread ${id}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: TrimmedNonEmptyString.make("gpt-5.4"),
    },
    runtimeMode: "full-access",
    interactionMode: overrides.interactionMode ?? "default",
    branch: overrides.branch ?? null,
    worktreePath: overrides.worktreePath ?? null,
    activeProviderThreadId: null,
    lineage: overrides.lineage ?? {
      rootThreadId: threadId,
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: overrides.latestRun?.runId ?? null,
    activeRunId: overrides.runtime?.activeRunId ?? null,
    status: overrides.runtime?.status ?? "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: overrides.hasActionableProposedPlan ?? false,
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: DateTime.makeUnsafe("2026-12-08T09:00:00.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-12-08T10:00:00.000Z"),
    archivedAt: overrides.archivedAt ? DateTime.makeUnsafe(overrides.archivedAt) : null,
    settledOverride: overrides.settledOverride ?? null,
    settledAt: overrides.settledAt ? DateTime.makeUnsafe(overrides.settledAt) : null,
    deletedAt: null,
  });

  return {
    ...shell,
    runtime: null,
    latestRun: null,
    pendingBackgroundTasks: [],
    lastVisitedAt: "2026-12-08T09:00:00.000Z",
    ...overrides,
  };
}

describe("classifyDashboardThreads", () => {
  const nowIso = "2026-12-08T12:00:00.000Z";
  const projects = [
    makeProject("proj-1", "/repo/saas-api", ENV_LOCAL),
    makeProject("proj-2", "/repo/infra", ENV_VPS),
  ];

  it("separates decisions from unread, ranks urgency, and marks items newer than last visit", () => {
    const approvalThread = makeThread("t-approval", {
      hasPendingApprovals: true,
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-1"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T11:55:00.000Z",
      },
    });
    const failedThread = makeThread("t-failed", {
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: "ECONNREFUSED 10.0.0.1:6379",
        updatedAt: "2026-12-08T11:40:00.000Z",
      },
      latestRun: {
        runId: RunId.make("r-f"),
        status: "failed",
        requestedAt: "2026-12-08T11:35:00.000Z",
        startedAt: "2026-12-08T11:36:00.000Z",
        completedAt: "2026-12-08T11:40:00.000Z",
        assistantMessageId: null,
      },
    });
    const unreadThread = makeThread("t-unread", {
      latestRun: {
        runId: RunId.make("r-u"),
        status: "completed",
        requestedAt: "2026-12-08T11:20:00.000Z",
        startedAt: "2026-12-08T11:21:00.000Z",
        completedAt: "2026-12-08T11:30:00.000Z",
        assistantMessageId: null,
      },
      lastVisitedAt: "2026-12-08T11:00:00.000Z",
    });

    const result = classifyDashboardThreads({
      threads: [unreadThread, failedThread, approvalThread],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent: new Set(),
      liveShellEnvironmentIds: new Set([ENV_LOCAL]),
      environmentFilter: null,
      nowIso,
      lastDashboardVisitMs: Date.parse("2026-12-08T11:50:00.000Z"),
    });

    expect(result.decisions.map((item) => [item.thread.id, item.kind, item.isNew])).toEqual([
      ["t-approval", "approval", true],
      ["t-failed", "failed", false],
    ]);
    expect(result.decisions[1]?.reasonText).toBe("ECONNREFUSED 10.0.0.1:6379");
    expect(result.unread.map((item) => [item.thread.id, item.kind])).toEqual([
      ["t-unread", "completed"],
    ]);
  });

  it("keeps threads with active background work out of unread and routes offline runs to staleRunning", () => {
    const swarmHoldingThread = makeThread("t-swarm", {
      runningSubagentCount: 2,
      pendingBackgroundTasks: [
        {
          taskId: "bg-1",
          kind: "subagent",
          description: "Reviewing diff",
          startedAt: "2026-12-08T11:45:00.000Z",
        } as unknown as EnvironmentThreadShell["pendingBackgroundTasks"][number],
      ],
      latestRun: {
        runId: RunId.make("r-s"),
        status: "completed",
        requestedAt: "2026-12-08T11:40:00.000Z",
        startedAt: "2026-12-08T11:41:00.000Z",
        completedAt: "2026-12-08T11:44:00.000Z",
        assistantMessageId: null,
      },
      lastVisitedAt: "2026-12-08T11:00:00.000Z",
    });

    const offlineVpsRun = makeThread("t-vps", {
      environmentId: ENV_VPS,
      projectId: ProjectId.make("proj-2"),
      connectionPhase: "offline",
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-vps"),
        activityStartedAt: "2026-12-08T11:20:00.000Z",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T11:25:00.000Z",
      },
    });

    const localChildSubagent = makeThread("t-child", {
      lineage: {
        rootThreadId: ThreadId.make("t-swarm"),
        parentThreadId: ThreadId.make("t-swarm"),
        relationshipToParent: "subagent",
      },
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-child"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T11:55:00.000Z",
      },
    });

    const result = classifyDashboardThreads({
      threads: [swarmHoldingThread, offlineVpsRun, localChildSubagent],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent: new Set(),
      liveShellEnvironmentIds: new Set([ENV_LOCAL]),
      environmentFilter: null,
      nowIso,
      lastDashboardVisitMs: 0,
    });

    expect(result.unread).toHaveLength(0);
    expect(result.running.map((item) => [item.thread.id, item.stage])).toEqual([
      ["t-swarm", "waiting_subagents"],
    ]);
    expect(result.staleRunning.map((item) => [item.thread.id, item.connectionLabel])).toEqual([
      ["t-vps", "offline"],
    ]);
  });

  it("respects snoozed user_input and keeps snoozed blocking runs out of active work", () => {
    const snoozedQuestion = makeThread("t-snoozed-q", {
      hasPendingUserInput: true,
      pendingUserInputAt: "2026-12-08T10:00:00.000Z",
      snoozedAt: "2026-12-08T10:30:00.000Z",
      snoozedUntil: "2026-12-08T14:00:00.000Z",
      runtime: {
        status: "waiting",
        activeRunId: RunId.make("r-snoozed"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T10:00:00.000Z",
      },
    });
    const wokenThread = makeThread("t-woke", {
      snoozedAt: "2026-12-08T09:30:00.000Z",
      snoozedUntil: "2026-12-08T11:30:00.000Z",
      lastVisitedAt: "2026-12-08T09:30:00.000Z",
    });

    const result = classifyDashboardThreads({
      threads: [snoozedQuestion, wokenThread],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent: new Set(),
      liveShellEnvironmentIds: new Set([ENV_LOCAL]),
      environmentFilter: null,
      nowIso,
      lastDashboardVisitMs: 0,
    });

    expect(result.decisions.map((item) => [item.thread.id, item.kind])).toEqual([
      ["t-woke", "woke"],
    ]);
    expect(result.running).toHaveLength(0);
  });

  it("attributes delegated remote runs to the executing machine while keeping parent triage rollup", () => {
    const parentOnLocal = makeThread("t-parent", {
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("proj-1"),
      remoteWorking: true,
      latestRun: {
        runId: RunId.make("r-parent"),
        status: "completed",
        requestedAt: "2026-12-08T11:00:00.000Z",
        startedAt: "2026-12-08T11:01:00.000Z",
        completedAt: "2026-12-08T11:05:00.000Z",
        assistantMessageId: null,
      },
    });
    const childOnVps = makeThread("t-child-vps", {
      environmentId: ENV_VPS,
      projectId: ProjectId.make("proj-2"),
      delegatedFrom: {
        environmentId: ENV_LOCAL,
        threadId: ThreadId.make("t-parent"),
        title: "Thread t-parent",
      },
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-child-vps"),
        activityStartedAt: "2026-12-08T11:20:00.000Z",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T11:55:00.000Z",
      },
    });
    const siblingOnVpsSameCheckout = makeThread("t-sibling-vps", {
      environmentId: ENV_VPS,
      projectId: ProjectId.make("proj-2"),
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-sibling-vps"),
        activityStartedAt: "2026-12-08T11:40:00.000Z",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T11:58:00.000Z",
      },
    });

    const delegatedUnderParent = new Set([
      threadKey({ environmentId: ENV_VPS, threadId: ThreadId.make("t-child-vps") }),
    ]);
    const liveEnvs = new Set([ENV_LOCAL, ENV_VPS]);

    const all = classifyDashboardThreads({
      threads: [parentOnLocal, childOnVps, siblingOnVpsSameCheckout],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent,
      liveShellEnvironmentIds: liveEnvs,
      environmentFilter: null,
      nowIso,
      lastDashboardVisitMs: 0,
    });

    expect(
      all.running.map((item) => [
        item.thread.id,
        item.thread.environmentId,
        item.sameCheckoutCount,
      ]),
    ).toEqual([
      ["t-child-vps", ENV_VPS, 1],
      ["t-sibling-vps", ENV_VPS, 1],
    ]);

    const vpsOnly = classifyDashboardThreads({
      threads: [parentOnLocal, childOnVps, siblingOnVpsSameCheckout],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent,
      liveShellEnvironmentIds: liveEnvs,
      environmentFilter: ENV_VPS,
      nowIso,
      lastDashboardVisitMs: 0,
    });
    expect(vpsOnly.running.map((item) => item.thread.id)).toEqual(["t-child-vps", "t-sibling-vps"]);

    const localOnly = classifyDashboardThreads({
      threads: [parentOnLocal, childOnVps, siblingOnVpsSameCheckout],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent,
      liveShellEnvironmentIds: liveEnvs,
      environmentFilter: ENV_LOCAL,
      nowIso,
      lastDashboardVisitMs: 0,
    });
    expect(localOnly.running).toHaveLength(0);

    // When the finished parent retains pending remote follow-up tasks (omitting childThreadId,
    // including multiple queued tasks for one remote child), keep the wait visible on local
    // without counting it as a local execution or local checkout collision.
    const parentWaitingOnRemoteFollowUps = makeThread("t-parent", {
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("proj-1"),
      runningSubagentCount: 2,
      pendingBackgroundTasks: [
        {
          taskId: `node:delegated-task:${encodeURIComponent(`command:remote-followup:t-parent:${ENV_VPS}:msg-1`)}`,
          kind: "subagent",
          description: "Run slow suite on VPS",
        } as unknown as EnvironmentThreadShell["pendingBackgroundTasks"][number],
        {
          taskId: `node:delegated-task:${encodeURIComponent(`command:remote-followup:t-parent:${ENV_VPS}:msg-2`)}`,
          kind: "subagent",
          description: "Run e2e suite on VPS",
        } as unknown as EnvironmentThreadShell["pendingBackgroundTasks"][number],
      ],
      latestRun: {
        runId: RunId.make("r-parent"),
        status: "completed",
        requestedAt: "2026-12-08T11:00:00.000Z",
        startedAt: "2026-12-08T11:01:00.000Z",
        completedAt: "2026-12-08T11:05:00.000Z",
        assistantMessageId: null,
      },
    });
    const localRunSameCheckout = makeThread("t-local-active", {
      environmentId: ENV_LOCAL,
      projectId: ProjectId.make("proj-1"),
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-local-active"),
        activityStartedAt: "2026-12-08T11:30:00.000Z",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T11:58:00.000Z",
      },
    });
    const withPendingSubagent = classifyDashboardThreads({
      threads: [
        parentWaitingOnRemoteFollowUps,
        localRunSameCheckout,
        childOnVps,
        siblingOnVpsSameCheckout,
      ],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent,
      liveShellEnvironmentIds: liveEnvs,
      environmentFilter: null,
      nowIso,
      lastDashboardVisitMs: 0,
    });
    expect(
      withPendingSubagent.running.map((item) => [
        item.thread.id,
        item.stage,
        item.countsAsLocalExecution,
        item.sameCheckoutCount,
      ]),
    ).toEqual([
      ["t-child-vps", "working", true, 1],
      ["t-local-active", "working", true, 0],
      ["t-sibling-vps", "working", true, 1],
      ["t-parent", "waiting_subagents", false, 0],
    ]);

    // Adding a local native subagent alongside the remote follow-up restores local execution attribution.
    const parentWithMixedSubagents = makeThread("t-parent", {
      ...parentWaitingOnRemoteFollowUps,
      pendingBackgroundTasks: [
        ...parentWaitingOnRemoteFollowUps.pendingBackgroundTasks,
        {
          taskId: "toolu_local_native_subagent",
          kind: "subagent",
          description: "Local helper",
        } as unknown as EnvironmentThreadShell["pendingBackgroundTasks"][number],
      ],
    });
    const mixed = classifyDashboardThreads({
      threads: [parentWithMixedSubagents, localRunSameCheckout, childOnVps],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent,
      liveShellEnvironmentIds: liveEnvs,
      environmentFilter: null,
      nowIso,
      lastDashboardVisitMs: 0,
    });
    expect(mixed.running.find((item) => item.thread.id === "t-parent")).toMatchObject({
      stage: "waiting_subagents",
      countsAsLocalExecution: true,
      sameCheckoutCount: 1,
    });

    // Triage keeps parent rollup without duplicating the delegated child.
    const triage = classifyDashboardThreads({
      threads: [
        { ...parentOnLocal, pendingSubagentRequest: "approval" },
        { ...childOnVps, hasPendingApprovals: true },
      ],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent,
      liveShellEnvironmentIds: liveEnvs,
      environmentFilter: null,
      nowIso,
      lastDashboardVisitMs: 0,
    });
    expect(triage.decisions.map((item) => [item.thread.id, item.kind])).toEqual([
      ["t-parent", "approval"],
    ]);
    expect(triage.running).toHaveLength(0);
  });

  it("sorts live runs oldest first and flags same-checkout collisions", () => {
    const olderRun = makeThread("t-old", {
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-old"),
        activityStartedAt: "2026-12-08T11:10:00.000Z",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T11:58:00.000Z",
      },
    });
    const newerRunSameRepo = makeThread("t-new", {
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-new"),
        activityStartedAt: "2026-12-08T11:50:00.000Z",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T11:59:00.000Z",
      },
    });
    const isolatedWorktreeRun = makeThread("t-wt", {
      worktreePath: "/repo/.worktrees/isolated",
      runtime: {
        status: "running",
        activeRunId: RunId.make("r-wt"),
        activityStartedAt: "2026-12-08T11:30:00.000Z",
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-08T11:59:00.000Z",
      },
    });

    const result = classifyDashboardThreads({
      threads: [newerRunSameRepo, isolatedWorktreeRun, olderRun],
      projects,
      localLastVisitedAtById: {},
      delegatedUnderParent: new Set(),
      liveShellEnvironmentIds: new Set([ENV_LOCAL]),
      environmentFilter: null,
      nowIso,
      lastDashboardVisitMs: 0,
    });

    expect(result.running.map((item) => [item.thread.id, item.sameCheckoutCount])).toEqual([
      ["t-old", 1],
      ["t-wt", 0],
      ["t-new", 1],
    ]);
  });
});

describe("extractDashboardPrSummary", () => {
  it("prioritizes conflicts and failing CI over passing status", () => {
    const failing = {
      number: 418,
      url: "https://github.com/org/repo/pull/418",
      snapshot: { state: "open", checksState: "failing", isDraft: false },
      watch: { failedChecks: ["test"], conflicting: false, passed: false },
    } as unknown as ThreadPullRequestLink;
    expect(extractDashboardPrSummary([failing])).toEqual({
      number: 418,
      url: "https://github.com/org/repo/pull/418",
      state: "ci_failed",
      tone: "error",
    });

    const approved = {
      number: 421,
      url: "https://github.com/org/repo/pull/421",
      snapshot: {
        state: "open",
        checksState: "passing",
        reviewDecision: "approved",
        isDraft: false,
      },
    } as unknown as ThreadPullRequestLink;
    expect(extractDashboardPrSummary([approved])).toEqual({
      number: 421,
      url: "https://github.com/org/repo/pull/421",
      state: "approved",
      tone: "success",
    });

    const dismissed = {
      number: 422,
      url: "https://github.com/org/repo/pull/422",
      source: "stack-dismissed",
      snapshot: { state: "open", checksState: "failing", isDraft: false },
    } as unknown as ThreadPullRequestLink;
    expect(extractDashboardPrSummary([approved, dismissed])).toEqual({
      number: 421,
      url: "https://github.com/org/repo/pull/421",
      state: "approved",
      tone: "success",
    });
    expect(extractDashboardPrSummary([dismissed])).toBeNull();
  });
});

describe("resolveHighestQuotaWarning", () => {
  it("returns the tightest connected provider window at or below 20% remaining", () => {
    const warning = resolveHighestQuotaWarning(
      new Map([
        [
          ENV_LOCAL,
          [
            {
              displayName: "Codex",
              driver: "codex",
              usageLimits: {
                windows: [
                  { id: "5h", kind: "session", label: "5h", usedPercent: 86 },
                  { id: "7d", kind: "weekly", label: "7d", usedPercent: 40 },
                ],
              },
            },
          ],
        ],
        [
          ENV_VPS,
          [
            {
              displayName: "Claude",
              driver: "claudeAgent",
              usageLimits: {
                windows: [{ id: "5h", kind: "session", label: "5h", usedPercent: 95 }],
              },
            },
          ],
        ],
      ]),
      new Set([ENV_LOCAL]),
    );
    expect(warning).toEqual({
      driver: "codex",
      windowId: "5h",
      windowKind: "session",
      label: "Codex",
      windowLabel: "5h",
      remainingPercent: 14,
    });
  });
});

describe("resolveQuotaBurnGuidance", () => {
  const nowMs = Date.parse("2026-12-08T12:00:00.000Z");
  const weekMins = 7 * 24 * 60;
  const sessionMins = 5 * 60;
  const isoAfterHours = (hours: number) => new Date(nowMs + hours * 3_600_000).toISOString();

  it("ranks under-pace renewal buckets first and flags tight short-term sessions", () => {
    const presentations: LimitPresentations = new Map([
      [
        ENV_LOCAL,
        {
          entry: { target: { label: "MacBook" } },
          serverConfig: {
            providers: [
              {
                instanceId: ProviderInstanceId.make("claudeAgent"),
                driver: ProviderDriverKind.make("claudeAgent"),
                displayName: "Claude Code",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "dev@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  windows: [
                    {
                      id: "seven_day",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 45,
                      resetsAt: isoAfterHours(84),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "seven_day_fable",
                      kind: "weekly",
                      label: "Fable",
                      usedPercent: 30,
                      resetsAt: isoAfterHours(24),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "seven_day_opus",
                      kind: "weekly",
                      label: "Opus",
                      usedPercent: 50,
                      resetsAt: isoAfterHours(84),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
              {
                instanceId: ProviderInstanceId.make("codex"),
                driver: ProviderDriverKind.make("codex"),
                displayName: "Codex",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "dev@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  windows: [
                    {
                      id: "primary",
                      kind: "session",
                      label: "5h",
                      usedPercent: 86,
                      resetsAt: isoAfterHours(2),
                      windowDurationMins: sessionMins,
                    },
                    {
                      id: "secondary",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 20,
                      resetsAt: isoAfterHours(36),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
              {
                instanceId: ProviderInstanceId.make("antigravity"),
                driver: ProviderDriverKind.make("antigravity"),
                displayName: "Antigravity",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "dev@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  windows: [
                    {
                      id: "gemini-session",
                      kind: "session",
                      label: "Gemini · 5h",
                      usedPercent: 90,
                      resetsAt: isoAfterHours(1),
                      windowDurationMins: sessionMins,
                    },
                    {
                      id: "gemini-weekly",
                      kind: "weekly",
                      label: "Gemini · Weekly",
                      usedPercent: 35,
                      resetsAt: isoAfterHours(48),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "3p-weekly",
                      kind: "weekly",
                      label: "Claude / GPT · Weekly",
                      usedPercent: 40,
                      resetsAt: isoAfterHours(48),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
            ],
          },
        },
      ],
    ]);

    const guidance = resolveQuotaBurnGuidance(presentations, nowMs);

    expect(guidance.topPick?.title).toBe("Claude · Fable");
    expect(guidance.items.map((item) => [item.title, item.recommendation])).toEqual([
      ["Claude · Fable", "burn"],
      ["Antigravity · Claude / GPT", "burn"],
      ["Claude", "on_pace"],
      ["Claude · Opus", "on_pace"],
      ["Antigravity · Gemini", "session_tight"],
      ["Codex", "session_tight"],
    ]);
  });

  it("matches banked reset credit options to their bucket and promotes soon-expiring resets", () => {
    const presentations: LimitPresentations = new Map([
      [
        ENV_LOCAL,
        {
          entry: { target: { label: "MacBook" } },
          serverConfig: {
            providers: [
              {
                instanceId: ProviderInstanceId.make("claudeAgent"),
                driver: ProviderDriverKind.make("claudeAgent"),
                displayName: "Claude Code",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "dev@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  resetCredits: {
                    availableCount: 3,
                    nextExpiresAt: isoAfterHours(14),
                    options: [
                      {
                        creditId: "fable-1",
                        label: "Fable reset",
                        description: "Refills Fable.",
                        availableCount: 2,
                        expiresAt: isoAfterHours(14),
                      },
                      {
                        creditId: "weekly-1",
                        label: "Weekly reset",
                        description: "Refills weekly.",
                        availableCount: 1,
                        expiresAt: isoAfterHours(120),
                      },
                      {
                        creditId: "session-1",
                        label: "5-hour reset",
                        description: "Refills 5-hour limit.",
                        availableCount: 1,
                        expiresAt: isoAfterHours(20),
                      },
                      {
                        creditId: "expired-1",
                        label: "Weekly reset",
                        description: "Expired.",
                        availableCount: 4,
                        expiresAt: new Date(nowMs - 3_600_000).toISOString(),
                      },
                    ],
                  },
                  windows: [
                    {
                      id: "five_hour",
                      kind: "session",
                      label: "5h",
                      usedPercent: 40,
                      resetsAt: isoAfterHours(3),
                      windowDurationMins: sessionMins,
                    },
                    {
                      id: "seven_day",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 30,
                      resetsAt: isoAfterHours(48),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "seven_day_fable",
                      kind: "weekly",
                      label: "Fable",
                      // On pace on its own, but 2 Fable resets expiring in 14h promote it to burn #1.
                      usedPercent: 50,
                      resetsAt: isoAfterHours(84),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "monthly_spend",
                      kind: "monthly",
                      label: "Monthly spend",
                      usedPercent: 45,
                      resetsAt: isoAfterHours(360),
                      windowDurationMins: 30 * 24 * 60,
                    },
                  ],
                },
              } as unknown as ServerProvider,
            ],
          },
        },
      ],
    ]);

    const guidance = resolveQuotaBurnGuidance(presentations, nowMs);
    expect(guidance.topPick?.title).toBe("Claude · Fable");
    expect(
      guidance.items.map((item) => [
        item.title,
        item.recommendation,
        item.resetCredits?.availableCount ?? 0,
        item.sessionResetCredits?.availableCount ?? 0,
      ]),
    ).toEqual([
      ["Claude · Fable", "burn", 2, 0],
      ["Claude", "burn", 1, 1],
      ["Claude · Monthly spend", "on_pace", 0, 0],
    ]);
  });

  it("applies shared weekly cap to model-specific buckets and picks the first future pooled reset", () => {
    const presentations: LimitPresentations = new Map([
      [
        ENV_LOCAL,
        {
          entry: { target: { label: "MacBook" } },
          serverConfig: {
            providers: [
              {
                instanceId: ProviderInstanceId.make("claude-a"),
                driver: ProviderDriverKind.make("claudeAgent"),
                displayName: "Claude Code",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "a@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  windows: [
                    {
                      id: "seven_day",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 98,
                      resetsAt: new Date(nowMs - 60_000).toISOString(),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "seven_day_fable",
                      kind: "weekly",
                      label: "Fable",
                      usedPercent: 40,
                      resetsAt: new Date(nowMs - 60_000).toISOString(),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
            ],
          },
        },
      ],
      [
        ENV_VPS,
        {
          entry: { target: { label: "VPS" } },
          serverConfig: {
            providers: [
              {
                instanceId: ProviderInstanceId.make("claude-b"),
                driver: ProviderDriverKind.make("claudeAgent"),
                displayName: "Claude Code",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "b@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  windows: [
                    {
                      id: "seven_day",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 96,
                      resetsAt: isoAfterHours(12),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "seven_day_fable",
                      kind: "weekly",
                      label: "Fable",
                      usedPercent: 40,
                      resetsAt: isoAfterHours(36),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
            ],
          },
        },
      ],
    ]);

    const guidance = resolveQuotaBurnGuidance(presentations, nowMs);
    expect(guidance.topPick).toBeNull();
    expect(
      guidance.items.map((item) => [item.title, item.recommendation, item.nextResetAtMs]),
    ).toEqual([
      ["Claude", "conserve", Date.parse(isoAfterHours(12))],
      ["Claude · Fable", "conserve", Date.parse(isoAfterHours(36))],
    ]);
  });

  it("isolates shared weekly caps per bucket account, keeps 5h credits without seven_day, and prioritizes urgent 5h visibility", () => {
    const presentations: LimitPresentations = new Map([
      [
        ENV_LOCAL,
        {
          entry: { target: { label: "MacBook" } },
          serverConfig: {
            providers: [
              // Account A has Fable (60% left) but its own shared seven_day is at 2% left,
              // plus a tight 5h session with an urgent 5h reset expiring in 4h.
              {
                instanceId: ProviderInstanceId.make("claude-a"),
                driver: ProviderDriverKind.make("claudeAgent"),
                displayName: "Claude Code",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "a@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  resetCredits: {
                    availableCount: 1,
                    nextExpiresAt: isoAfterHours(4),
                    options: [
                      {
                        creditId: "session-urgent",
                        label: "5-hour reset",
                        description: "Refills 5h.",
                        availableCount: 1,
                        expiresAt: isoAfterHours(4),
                      },
                      {
                        creditId: "weekly-a",
                        label: "Weekly reset",
                        description: "Refills weekly.",
                        availableCount: 1,
                        expiresAt: isoAfterHours(120),
                      },
                    ],
                  },
                  windows: [
                    {
                      id: "five_hour",
                      kind: "session",
                      label: "5h",
                      usedPercent: 90,
                      resetsAt: isoAfterHours(2),
                      windowDurationMins: sessionMins,
                    },
                    {
                      id: "seven_day",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 98,
                      resetsAt: isoAfterHours(24),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "seven_day_fable",
                      kind: "weekly",
                      label: "Fable",
                      usedPercent: 40,
                      resetsAt: isoAfterHours(24),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
              // Account B has plenty of shared weekly headroom, but NO Fable bucket.
              {
                instanceId: ProviderInstanceId.make("claude-b"),
                driver: ProviderDriverKind.make("claudeAgent"),
                displayName: "Claude Code",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "b@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  windows: [
                    {
                      id: "seven_day",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 10,
                      resetsAt: isoAfterHours(48),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
            ],
          },
        },
      ],
    ]);

    const guidance = resolveQuotaBurnGuidance(presentations, nowMs);
    // Fable belongs only to Account A (whose seven_day is 2% left) -> must be conserve!
    const fable = guidance.items.find((item) => item.windowId === "seven_day_fable");
    expect(fable?.recommendation).toBe("conserve");
    // Shared Claude card has an urgent 5h reset -> prioritized for visibility while staying session_tight!
    expect(guidance.items[0]?.windowId).toBe("seven_day");
    expect(guidance.items[0]?.recommendation).toBe("session_tight");
    expect(guidance.items[0]?.sessionResetCredits?.availableCount).toBe(1);
    expect(guidance.topPick).toBeNull();

    // Without seven_day: Weekly reset must NOT attach to seven_day_opus, while 5h credit still surfaces.
    const noSharedWeekly: LimitPresentations = new Map([
      [
        ENV_LOCAL,
        {
          entry: { target: { label: "MacBook" } },
          serverConfig: {
            providers: [
              {
                instanceId: ProviderInstanceId.make("claude-opus-only"),
                driver: ProviderDriverKind.make("claudeAgent"),
                displayName: "Claude Code",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "c@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  resetCredits: {
                    availableCount: 2,
                    nextExpiresAt: isoAfterHours(10),
                    options: [
                      {
                        creditId: "weekly-only",
                        label: "Weekly reset",
                        description: "Refills weekly.",
                        availableCount: 1,
                        expiresAt: isoAfterHours(10),
                      },
                      {
                        creditId: "session-only",
                        label: "5-hour reset",
                        description: "Refills 5h.",
                        availableCount: 1,
                        expiresAt: isoAfterHours(12),
                      },
                    ],
                  },
                  windows: [
                    {
                      id: "five_hour",
                      kind: "session",
                      label: "5h",
                      usedPercent: 30,
                      resetsAt: isoAfterHours(3),
                      windowDurationMins: sessionMins,
                    },
                    {
                      id: "seven_day_opus",
                      kind: "weekly",
                      label: "Opus",
                      // Under pace on its own, but without seven_day shared confirmation it must not recommend burn/headroom.
                      usedPercent: 20,
                      resetsAt: isoAfterHours(24),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
            ],
          },
        },
      ],
    ]);
    const opusOnly = resolveQuotaBurnGuidance(noSharedWeekly, nowMs);
    expect(opusOnly.items).toHaveLength(1);
    expect(opusOnly.items[0]?.recommendation).toBe("on_pace");
    expect(opusOnly.topPick).toBeNull();
    expect(opusOnly.items[0]?.resetCredits).toBeNull();
    expect(opusOnly.items[0]?.sessionResetCredits?.availableCount).toBe(1);
  });

  it("requires one account with headroom in both model and shared weekly buckets, and matches Fleet warning suppression accurately", () => {
    // Account A has 100% Fable + 0% shared weekly; Account B has 0% Fable + 100% shared weekly.
    // Pooled Fable is 50%, but NO single account has usable Fable quota -> must stay conserve!
    const splitUsability: LimitPresentations = new Map([
      [
        ENV_LOCAL,
        {
          entry: { target: { label: "MacBook" } },
          serverConfig: {
            providers: [
              {
                instanceId: ProviderInstanceId.make("claude-a"),
                driver: ProviderDriverKind.make("claudeAgent"),
                displayName: "Claude Code",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "a@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  windows: [
                    {
                      id: "seven_day",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 100,
                      resetsAt: isoAfterHours(24),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "seven_day_fable",
                      kind: "weekly",
                      label: "Fable",
                      usedPercent: 0,
                      resetsAt: isoAfterHours(24),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
              {
                instanceId: ProviderInstanceId.make("claude-b"),
                driver: ProviderDriverKind.make("claudeAgent"),
                displayName: "Claude Code",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "b@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  windows: [
                    {
                      id: "seven_day",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 0,
                      resetsAt: isoAfterHours(24),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "seven_day_fable",
                      kind: "weekly",
                      label: "Fable",
                      usedPercent: 100,
                      resetsAt: isoAfterHours(24),
                      windowDurationMins: weekMins,
                    },
                  ],
                },
              } as unknown as ServerProvider,
              {
                instanceId: ProviderInstanceId.make("codex"),
                driver: ProviderDriverKind.make("codex"),
                displayName: "Codex",
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated", email: "dev@example.com" },
                usageLimits: {
                  checkedAt: new Date(nowMs - 60_000).toISOString(),
                  windows: [
                    {
                      id: "primary",
                      kind: "session",
                      label: "5h",
                      usedPercent: 92,
                      resetsAt: isoAfterHours(2),
                      windowDurationMins: sessionMins,
                    },
                    {
                      id: "secondary",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 85,
                      resetsAt: isoAfterHours(48),
                      windowDurationMins: weekMins,
                    },
                    {
                      id: "individual",
                      kind: "monthly",
                      label: "Credits",
                      usedPercent: 95,
                      resetsAt: isoAfterHours(240),
                      windowDurationMins: 30 * 24 * 60,
                    },
                  ],
                },
              } as unknown as ServerProvider,
            ],
          },
        },
      ],
    ]);

    const guidance = resolveQuotaBurnGuidance(splitUsability, nowMs);
    expect(guidance.items.find((item) => item.windowId === "seven_day_fable")?.recommendation).toBe(
      "conserve",
    );

    // Codex card is `conserve` (weekly 15%), so it does NOT render its tighter 5h session (8%).
    const codexConserve = guidance.items.find(
      (item) => item.driver === "codex" && item.memberWindowIds.includes("secondary"),
    )!;
    const codexCredit = guidance.items.find(
      (item) => item.driver === "codex" && item.memberWindowIds.includes("individual"),
    )!;
    expect(codexConserve.recommendation).toBe("conserve");
    expect(
      isQuotaWarningCoveredByVisibleCards(
        {
          driver: "codex",
          windowId: "primary",
          windowKind: "session",
          label: "Codex",
          windowLabel: "5h",
          remainingPercent: 8,
        },
        [codexConserve, codexCredit],
      ),
    ).toBe(false);
    // Matching Codex weekly warning IS covered by its underlying member window ID ("secondary") + kind.
    expect(
      isQuotaWarningCoveredByVisibleCards(
        {
          driver: "codex",
          windowId: "secondary",
          windowKind: "weekly",
          label: "Codex",
          windowLabel: "Weekly",
          remainingPercent: 15,
        },
        [codexConserve, codexCredit],
      ),
    ).toBe(true);
    // A separate monthly credit card (5%) must NOT suppress a tighter warning for a different monthly bucket.
    expect(
      isQuotaWarningCoveredByVisibleCards(
        {
          driver: "codex",
          windowId: "monthly_primary",
          windowKind: "monthly",
          label: "Codex",
          windowLabel: "Monthly",
          remainingPercent: 5,
        },
        [codexConserve, codexCredit],
      ),
    ).toBe(false);
    // Mixed-plan Codex: a monthly card with member ID "primary" at 8% must NOT suppress a 5h session "primary" warning at 8%.
    expect(
      isQuotaWarningCoveredByVisibleCards(
        {
          driver: "codex",
          windowId: "primary",
          windowKind: "session",
          label: "Codex",
          windowLabel: "5h",
          remainingPercent: 8,
        },
        [
          {
            ...codexCredit,
            windowKind: "monthly",
            memberWindowIds: ["primary"],
            remainingPercent: 8,
            recommendation: "conserve",
          },
        ],
      ),
    ).toBe(false);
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

  it("delegates compact duration units to the message resolver", () => {
    const nowMs = Date.parse("2026-12-08T12:00:00.000Z");
    const calls: unknown[] = [];
    const resolver = ((message: unknown) => {
      calls.push(message);
      return "localized";
    }) as Parameters<typeof formatCompactDuration>[2];
    expect(formatCompactDuration("2026-12-08T11:59:30.000Z", nowMs, resolver)).toBe("localized");
    expect(formatCompactDuration("2026-12-08T11:54:00.000Z", nowMs, resolver)).toBe("localized");
    expect(formatCompactDuration("2026-12-08T10:45:00.000Z", nowMs, resolver)).toBe("localized");
    expect(formatCompactDuration("2026-12-08T10:00:00.000Z", nowMs, resolver)).toBe("localized");
    expect(formatCompactDuration("2026-12-06T12:00:00.000Z", nowMs, resolver)).toBe("localized");
    expect(calls).toHaveLength(5);
  });
});

describe("dashboard project snooze", () => {
  it("applies one project rule to current and later members, independent of title", () => {
    const first = { environmentId: "one", projectId: "lib" };
    const second = { environmentId: "two", projectId: "lib-2" };
    const group = { key: "repo", memberProjectRefs: [first] };
    const deadlines = new Map([[projectRuleKey(group), 400]]);
    const expanded = { ...group, memberProjectRefs: [first, second] };
    const members = snoozedMembers([expanded], deadlines);
    expect(members.get(memberKey(first))).toBe(400);
    expect(members.get(memberKey(second))).toBe(400);
    expect(groupDeadline({ ...expanded, key: "other" }, deadlines)).toBeUndefined();
    const legacy = new Map([
      [memberKey(first), 200],
      [memberKey(second), 300],
    ]);
    expect(groupDeadline(expanded, legacy)).toBe(300);
    expect(snoozedMembers([expanded], legacy).get(memberKey(first))).toBe(300);
  });
  it("uses the T3 evening time and never rolls a missed choice into tomorrow", () => {
    const now = new Date(2026, 11, 18, 17, 59);
    const six = new Date(2026, 11, 18, 18);
    const shown = projectEvening(now, []);
    expect(shown?.snoozedUntil).toBe(six.toISOString());
    expect(projectEvening(six, [])).toBeNull();
    if (!shown) throw new Error("Missing evening preset");
    expect(projectDeadline(shown, now.getTime(), "")).toBe(six.getTime());
    expect(projectDeadline(shown, six.getTime(), "")).toBeNull();
    expect(projectEvening(six, [{ kind: "at", day: "today", time: "19:30" }])?.snoozedUntil).toBe(
      new Date(2026, 11, 18, 19, 30).toISOString(),
    );
  });
  it("hides later threads of the selected project only, until its deadline", () => {
    const mac = { environmentId: "mac", projectId: "lib:one" };
    const rules = JSON.stringify([
      [memberKey(mac), 200],
      [memberKey({ environmentId: "mac", projectId: "two" }), 101],
    ]);
    const active = readDeadlines(rules, 101);
    expect(active.size).toBe(1);
    expect(active.has(memberKey({ ...mac }))).toBe(true);
    expect(active.has(memberKey({ environmentId: "mac:lib", projectId: "one" }))).toBe(false);
    expect(readDeadlines(rules, 200).size).toBe(0);
    expect(readDeadlines("invalid", 101).size).toBe(0);
  });
  it("distinguishes this hour, sixty minutes and the next local midnight", () => {
    const now = new Date(2026, 11, 18, 10, 42, 30).getTime();
    expect(projectDeadline("hour", now, "")).toBe(new Date(2026, 11, 18, 11).getTime());
    expect(projectDeadline("sixty", now, "")).toBe(now + 3600000);
    expect(projectDeadline("today", now, "")).toBe(new Date(2026, 11, 19).getTime());
    expect(projectDeadline("custom", now, "2026-12-18T10:42")).toBeNull();
  });
});
