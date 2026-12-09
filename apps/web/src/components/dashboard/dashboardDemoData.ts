/* oxlint-disable t3code/no-untranslated-copy -- static dummy thread titles for optional demo build */
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentPresentation as BaseEnvironmentPresentation,
  EnvironmentServerConfig,
} from "@t3tools/client-runtime/connection";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  type EnvironmentMachineKind,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import * as DateTime from "effect/DateTime";

export const IS_DASHBOARD_DEMO = import.meta.env.VITE_DASHBOARD_DEMO === "1";

const ENV_LOCAL = EnvironmentId.make("demo-macbook");
const ENV_STUDIO = EnvironmentId.make("demo-studio");
const ENV_VPS = EnvironmentId.make("demo-vps");

const DEMO_BOOT_MS = Date.now();
const minsAgo = (minutes: number) => new Date(DEMO_BOOT_MS - minutes * 60_000).toISOString();

interface DemoEnvironmentEntry {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly machineKind: EnvironmentMachineKind;
  readonly presentation: BaseEnvironmentPresentation & {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly displayUrl: string | null;
    readonly relayManaged: boolean;
    readonly pinned: boolean;
  };
}

function makeDemoEnvironment(
  environmentId: EnvironmentId,
  label: string,
  machineKind: EnvironmentMachineKind,
): DemoEnvironmentEntry {
  const serverConfig = {
    settings: { environmentIcon: machineKind },
    environment: {
      platform: { machine: machineKind },
      capabilities: { settlement: true, snooze: true },
    },
  } as unknown as EnvironmentServerConfig;

  const presentation = {
    environmentId,
    label,
    displayUrl: null,
    relayManaged: false,
    pinned: environmentId === ENV_LOCAL,
    entry: {
      id: environmentId,
      target: { label },
      pinned: environmentId === ENV_LOCAL,
    },
    connection: {
      phase: "connected",
    },
    serverConfig,
  } as unknown as DemoEnvironmentEntry["presentation"];

  return { environmentId, label, machineKind, presentation };
}

function makeDemoProject(
  id: string,
  title: string,
  environmentId: EnvironmentId,
  updatedAt: string,
): EnvironmentProject {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: TrimmedNonEmptyString.make(title),
    workspaceRoot: TrimmedNonEmptyString.make(`/projects/${title}`),
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: minsAgo(60 * 48),
    updatedAt,
    scripts: [],
  };
}

function makeDemoThread(
  id: string,
  overrides: Partial<EnvironmentThreadShell> & {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly title: string;
  },
): EnvironmentThreadShell {
  const threadId = ThreadId.make(id);
  const providerInstanceId =
    overrides.providerInstanceId ??
    overrides.modelSelection?.instanceId ??
    ProviderInstanceId.make("codex");
  const modelSelection = overrides.modelSelection ?? {
    instanceId: providerInstanceId,
    model: TrimmedNonEmptyString.make("gpt-5.3-codex"),
  };
  const createdAtIso = overrides.createdAt ?? minsAgo(90);
  const updatedAtIso = overrides.updatedAt ?? minsAgo(10);
  const shell = presentThreadShell(overrides.environmentId, {
    id: threadId,
    projectId: overrides.projectId,
    title: overrides.title,
    providerInstanceId,
    modelSelection,
    runtimeMode: overrides.runtimeMode ?? "full-access",
    interactionMode: overrides.interactionMode ?? "default",
    branch: overrides.branch ?? null,
    worktreePath: overrides.worktreePath ?? null,
    activeProviderThreadId: null,
    lineage: {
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
    itemCount: 4,
    visibleItemCount: 4,
    createdAt: DateTime.makeUnsafe(createdAtIso),
    updatedAt: DateTime.makeUnsafe(updatedAtIso),
    archivedAt: null,
    settledOverride: overrides.settledOverride ?? null,
    settledAt:
      overrides.settledAt === null || overrides.settledAt === undefined
        ? null
        : DateTime.makeUnsafe(overrides.settledAt),
    deletedAt: null,
  });

  return {
    ...shell,
    runtime: null,
    latestRun: null,
    pendingBackgroundTasks: [],
    lastVisitedAt: minsAgo(45),
    ...overrides,
  };
}

const DEMO_ENV_ENTRIES: ReadonlyArray<DemoEnvironmentEntry> = [
  makeDemoEnvironment(ENV_LOCAL, "MacBook Pro", "laptop"),
  makeDemoEnvironment(ENV_STUDIO, "Mac Studio", "mac-studio"),
  makeDemoEnvironment(ENV_VPS, "Build VPS", "server"),
];

export const DEMO_PRIMARY_ENVIRONMENT_ID: EnvironmentId = ENV_LOCAL;

export const DEMO_ENVIRONMENTS = DEMO_ENV_ENTRIES.map((entry) => entry.presentation);

export const DEMO_PRESENTATION_BY_ID: ReadonlyMap<EnvironmentId, BaseEnvironmentPresentation> =
  new Map(DEMO_ENV_ENTRIES.map((entry) => [entry.environmentId, entry.presentation]));

export const DEMO_ENVIRONMENT_IDENTITIES = DEMO_ENV_ENTRIES.map((entry) => ({
  environmentId: entry.environmentId,
  label: entry.label,
}));

export const DEMO_CONNECTED_ENVIRONMENT_IDS: ReadonlyArray<EnvironmentId> = DEMO_ENV_ENTRIES.map(
  (entry) => entry.environmentId,
);

export const DEMO_ENVIRONMENT_MACHINES: ReadonlyMap<EnvironmentId, EnvironmentMachineKind> =
  new Map(DEMO_ENV_ENTRIES.map((entry) => [entry.environmentId, entry.machineKind]));

export const DEMO_SERVER_CONFIGS: ReadonlyMap<EnvironmentId, EnvironmentServerConfig> = new Map(
  DEMO_ENV_ENTRIES.map((entry) => [entry.environmentId, entry.presentation.serverConfig!]),
);

export const DEMO_PROJECTS: ReadonlyArray<EnvironmentProject> = [
  makeDemoProject("p-saas", "saas-api", ENV_LOCAL, minsAgo(3)),
  makeDemoProject("p-web", "storefront-web", ENV_LOCAL, minsAgo(7)),
  makeDemoProject("p-rt", "realtime-engine", ENV_STUDIO, minsAgo(14)),
  makeDemoProject("p-deploy", "infra-runner", ENV_VPS, minsAgo(9)),
  makeDemoProject("p-cli", "cli-toolkit", ENV_LOCAL, minsAgo(90)),
];

export const DEMO_THREADS: ReadonlyArray<EnvironmentThreadShell> = [
  makeDemoThread("t-approval", {
    environmentId: ENV_LOCAL,
    projectId: ProjectId.make("p-saas"),
    title: "Approve Stripe webhook migration SQL",
    branch: "feat/stripe-idempotency",
    hasPendingApprovals: true,
    updatedAt: minsAgo(3),
    lastVisitedAt: minsAgo(20),
    runtime: {
      status: "running",
      activeRunId: RunId.make("r-app"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: minsAgo(3),
    },
  }),
  makeDemoThread("t-input", {
    environmentId: ENV_LOCAL,
    projectId: ProjectId.make("p-web"),
    title: "Pick checkout layout variant for mobile",
    branch: "ui/mobile-checkout",
    hasPendingUserInput: true,
    pendingUserInputAt: minsAgo(7),
    updatedAt: minsAgo(7),
    lastVisitedAt: minsAgo(30),
  }),
  makeDemoThread("t-plan", {
    environmentId: ENV_STUDIO,
    projectId: ProjectId.make("p-rt"),
    title: "Design zero-downtime shard rebalancing plan",
    branch: "feat/shard-rebalance",
    interactionMode: "plan",
    hasActionableProposedPlan: true,
    updatedAt: minsAgo(12),
    lastVisitedAt: minsAgo(30),
    latestRun: {
      runId: RunId.make("r-plan"),
      status: "completed",
      requestedAt: minsAgo(18),
      startedAt: minsAgo(18),
      completedAt: minsAgo(12),
      assistantMessageId: null,
    },
  }),
  makeDemoThread("t-failed", {
    environmentId: ENV_VPS,
    projectId: ProjectId.make("p-deploy"),
    title: "Handle Redis failover during pub/sub burst",
    branch: "fix/redis-failover",
    updatedAt: minsAgo(19),
    lastVisitedAt: minsAgo(45),
    runtime: {
      status: "failed",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      providerName: "Claude Code",
      lastError: "Connection timeout",
      updatedAt: minsAgo(19),
    },
    latestRun: {
      runId: RunId.make("r-fail"),
      status: "failed",
      requestedAt: minsAgo(25),
      startedAt: minsAgo(25),
      completedAt: minsAgo(19),
      assistantMessageId: null,
    },
  }),
  makeDemoThread("t-unread", {
    environmentId: ENV_LOCAL,
    projectId: ProjectId.make("p-saas"),
    title: "Add OpenTelemetry spans to worker pool",
    branch: "obs/otel-workers",
    updatedAt: minsAgo(24),
    lastVisitedAt: minsAgo(60),
    latestRun: {
      runId: RunId.make("r-done"),
      status: "completed",
      requestedAt: minsAgo(34),
      startedAt: minsAgo(33),
      completedAt: minsAgo(24),
      assistantMessageId: null,
    },
  }),
  makeDemoThread("t-run-1", {
    environmentId: ENV_LOCAL,
    projectId: ProjectId.make("p-saas"),
    title: "Migrate billing webhooks to idempotent queue",
    branch: "feat/webhook-queue",
    runningSubagentCount: 2,
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: TrimmedNonEmptyString.make("gpt-5.3-codex"),
    },
    updatedAt: minsAgo(1),
    runtime: {
      status: "running",
      activeRunId: RunId.make("r-run-1"),
      activityStartedAt: minsAgo(6),
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: minsAgo(1),
    },
    latestRun: {
      runId: RunId.make("r-run-1"),
      status: "running",
      requestedAt: minsAgo(6),
      startedAt: minsAgo(6),
      completedAt: null,
      assistantMessageId: null,
    },
  }),
  makeDemoThread("t-run-2", {
    environmentId: ENV_VPS,
    projectId: ProjectId.make("p-deploy"),
    title: "E2E checkout smoke suite on staging",
    branch: "test/e2e-checkout",
    runningSubagentCount: 2,
    blockedOnThreadWait: true,
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: TrimmedNonEmptyString.make("claude-opus-4-6"),
    },
    updatedAt: minsAgo(2),
    runtime: {
      status: "running",
      activeRunId: RunId.make("r-run-2"),
      activityStartedAt: minsAgo(9),
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      providerName: "Claude Code",
      lastError: null,
      updatedAt: minsAgo(2),
    },
    latestRun: {
      runId: RunId.make("r-run-2"),
      status: "running",
      requestedAt: minsAgo(9),
      startedAt: minsAgo(9),
      completedAt: null,
      assistantMessageId: null,
    },
  }),
  makeDemoThread("t-run-3", {
    environmentId: ENV_STUDIO,
    projectId: ProjectId.make("p-rt"),
    title: "Refactor WebSocket reconnect backoff",
    branch: "fix/ws-backoff",
    modelSelection: {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: TrimmedNonEmptyString.make("gemini-3-pro"),
    },
    updatedAt: minsAgo(1),
    runtime: {
      status: "running",
      activeRunId: RunId.make("r-run-3"),
      activityStartedAt: minsAgo(14),
      providerInstanceId: ProviderInstanceId.make("antigravity"),
      providerName: "Antigravity",
      lastError: null,
      updatedAt: minsAgo(1),
    },
    latestRun: {
      runId: RunId.make("r-run-3"),
      status: "running",
      requestedAt: minsAgo(14),
      startedAt: minsAgo(14),
      completedAt: null,
      assistantMessageId: null,
    },
  }),
  ...[
    "Fix race condition in token bucket limiter",
    "Optimize hero LCP image preload hints",
    "Add interactive project init wizard",
    "Tighten CORS allowlist on webhook ingress",
    "Upgrade Drizzle schema migration runner",
    "Stream CSV export chunks in billing report",
    "Cache GeoIP lookups in edge middleware",
    "Clean up stale preview branch containers",
  ].map((title, index) =>
    makeDemoThread(`t-settled-${index}`, {
      environmentId: index % 2 === 0 ? ENV_LOCAL : ENV_STUDIO,
      projectId: ProjectId.make(index % 2 === 0 ? "p-cli" : "p-rt"),
      title,
      createdAt: minsAgo(120 + index * 20),
      updatedAt: minsAgo(75 + index * 18),
      settledOverride: "settled",
      settledAt: minsAgo(70 + index * 18),
      lastVisitedAt: minsAgo(68 + index * 18),
      latestRun: {
        runId: RunId.make(`r-settled-${index}`),
        status: "completed",
        requestedAt: minsAgo(85 + index * 18),
        startedAt: minsAgo(84 + index * 18),
        completedAt: minsAgo(75 + index * 18),
        assistantMessageId: null,
      },
    }),
  ),
];

export const DEMO_EMPTY_SET: ReadonlySet<string> = new Set();

export const DEMO_MERGED_USAGE: MergedUsage = {
  costUsd: 18.42,
  uncachedInputTokens: 920_000,
  cachedInputTokens: 3_100_000,
  cacheCreationTokens: 280_000,
  outputTokens: 340_000,
  reasoningTokens: 160_000,
  totalTokens: 4_800_000,
  records: 142,
  sessions: 14,
  providers: [
    {
      provider: "codex",
      costUsd: 8.64,
      totalTokens: 2_350_000,
      records: 68,
      sessions: 6,
      costShare: 0.47,
      tokenShare: 0.49,
    },
    {
      provider: "claude",
      costUsd: 6.91,
      totalTokens: 1_550_000,
      records: 48,
      sessions: 5,
      costShare: 0.37,
      tokenShare: 0.32,
    },
    {
      provider: "antigravity",
      costUsd: 2.87,
      totalTokens: 900_000,
      records: 26,
      sessions: 3,
      costShare: 0.16,
      tokenShare: 0.19,
    },
  ],
  models: [],
  daily: [],
  hourly: [],
  costQuality: {
    providerReportedShare: 1,
    modelPricedShare: 1,
    unpricedShare: 0,
    cacheSavingsUsd: 4.2,
  },
  categoryCost: { input: 3, cacheRead: 2, cacheWrite: 1, output: 12.42, unsplit: 0 },
  speedCost: { standard: 18.42, fast: 0, ultrafast: 0, premium: 0 },
  duplicateSources: [],
  contributingEnvironments: [ENV_LOCAL, ENV_STUDIO, ENV_VPS],
  contractMismatches: [],
};

export function findDemoProject(ref: ScopedProjectRef | null): EnvironmentProject | null {
  if (ref === null) return null;
  return (
    DEMO_PROJECTS.find(
      (project) => project.environmentId === ref.environmentId && project.id === ref.projectId,
    ) ?? null
  );
}

export function findDemoThread(ref: ScopedThreadRef | null): EnvironmentThreadShell | null {
  if (ref === null) return null;
  return (
    DEMO_THREADS.find(
      (thread) => thread.environmentId === ref.environmentId && thread.id === ref.threadId,
    ) ?? null
  );
}

export function findDemoEnvironment(
  environmentId: EnvironmentId | null,
): DemoEnvironmentEntry["presentation"] | null {
  if (environmentId === null) return null;
  return DEMO_ENVIRONMENTS.find((env) => env.environmentId === environmentId) ?? null;
}
