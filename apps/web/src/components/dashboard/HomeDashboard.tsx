import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { formatTokens, formatUsd, makeWindow } from "@t3tools/shared/usageFormat";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, Var, useGT, useLocale } from "gt-react";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  ChartNoAxesColumnIcon,
  CheckCircle2Icon,
  CheckIcon,
  ClockIcon,
  GitBranchIcon,
  InboxIcon,
  LayersIcon,
  PlusIcon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "../../env";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useThreadActions } from "../../hooks/useThreadActions";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useDelegatedUnderParent, useProjects, useVisibleThreadShells } from "../../state/entities";
import { useEnvironments, type EnvironmentPresentation } from "../../state/environments";
import { useUsage } from "../../state/usage";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { sortScopedProjectsForSidebar } from "../Sidebar.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { PROVIDER_PRESENTATION, providersWithUsage } from "../usage/usageProviders";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  classifyDashboardThreads,
  formatCompactDuration,
  localCalendarDay,
  type DashboardAttentionItem,
  type DashboardAttentionKind,
  type DashboardRunningItem,
  type DashboardRunningKind,
} from "./homeDashboard.logic";

type BadgeVariant = "warning" | "info" | "error" | "success" | "secondary" | "outline";

function attentionBadgeVariant(kind: DashboardAttentionKind): BadgeVariant {
  switch (kind) {
    case "approval":
      return "warning";
    case "input":
    case "plan":
      return "info";
    case "failed":
    case "limited":
      return "error";
    case "completed":
      return "success";
    case "guest":
      return "secondary";
  }
}

function runningBadgeVariant(kind: DashboardRunningKind): BadgeVariant {
  switch (kind) {
    case "working":
    case "starting":
      return "info";
    case "waiting":
      return "secondary";
  }
}

function AttentionBadgeLabel({ kind }: { readonly kind: DashboardAttentionKind }) {
  switch (kind) {
    case "approval":
      return <T>Approval</T>;
    case "input":
      return <T>Input</T>;
    case "guest":
      return <T>Guest</T>;
    case "plan":
      return <T>Plan ready</T>;
    case "limited":
      return <T>Rate limit</T>;
    case "failed":
      return <T>Failed</T>;
    case "completed":
      return <T>Unread</T>;
  }
}

function RunningBadgeLabel({ kind }: { readonly kind: DashboardRunningKind }) {
  switch (kind) {
    case "working":
      return <T>Working</T>;
    case "starting":
      return <T>Starting</T>;
    case "waiting":
      return <T>Waiting</T>;
  }
}

function formatDateHeading(nowIso: string, locale: string): string {
  const date = new Date(nowIso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : locale, {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(date);
}

function buildProjectMap(
  projects: readonly EnvironmentProject[],
): ReadonlyMap<string, EnvironmentProject> {
  const map = new Map<string, EnvironmentProject>();
  for (const project of projects) {
    map.set(`${project.environmentId}:${project.id}`, project);
  }
  return map;
}

function threadProjectName(
  thread: EnvironmentThreadShell,
  projectByKey: ReadonlyMap<string, EnvironmentProject>,
): string {
  return projectByKey.get(`${thread.environmentId}:${thread.projectId}`)?.title ?? "";
}

function DashboardCardMeta({
  projectName,
  environment,
  showEnvironment,
  branch,
  trailing,
}: {
  readonly projectName: string;
  readonly environment: EnvironmentPresentation | undefined;
  readonly showEnvironment: boolean;
  readonly branch: string | null;
  readonly trailing: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
      {projectName ? (
        <span className="truncate font-medium text-foreground/75">{projectName}</span>
      ) : null}
      {showEnvironment && environment ? (
        <span className="inline-flex min-w-0 items-center gap-1">
          <EnvironmentMachineIcon
            kind={resolveEnvironmentMachineKind(environment.serverConfig)}
            className="size-3 shrink-0 opacity-75"
          />
          <span className="truncate">{environment.label}</span>
        </span>
      ) : null}
      {branch ? (
        <span className="inline-flex min-w-0 items-center gap-1">
          <GitBranchIcon className="size-3 shrink-0 opacity-70" />
          <span className="max-w-36 truncate">{branch}</span>
        </span>
      ) : null}
      {trailing ? (
        <span className="inline-flex items-center gap-1 tabular-nums">
          <ClockIcon className="size-3 shrink-0 opacity-70" />
          <span>{trailing}</span>
        </span>
      ) : null}
    </div>
  );
}

function AttentionRow({
  item,
  projectName,
  environment,
  showEnvironment,
  nowMs,
  onSettle,
}: {
  readonly item: DashboardAttentionItem;
  readonly projectName: string;
  readonly environment: EnvironmentPresentation | undefined;
  readonly showEnvironment: boolean;
  readonly nowMs: number;
  readonly onSettle: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const threadRef = scopeThreadRef(item.thread.environmentId, item.thread.id);
  const age = formatCompactDuration(item.activityAt, nowMs);
  const canQuickSettle =
    item.kind === "completed" || item.kind === "failed" || item.kind === "limited";

  return (
    <div className="group flex items-center gap-2 rounded-lg border border-border/70 bg-card/60 px-3 py-2.5 transition-colors hover:border-border hover:bg-accent/40">
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(threadRef)}
        className="flex min-w-0 flex-1 flex-col gap-1 outline-hidden focus-visible:underline"
      >
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
            {item.thread.title}
          </span>
          <Badge size="sm" variant={attentionBadgeVariant(item.kind)}>
            <AttentionBadgeLabel kind={item.kind} />
          </Badge>
        </div>
        <DashboardCardMeta
          projectName={projectName}
          environment={environment}
          showEnvironment={showEnvironment}
          branch={item.thread.branch}
          trailing={age}
        />
      </Link>
      {canQuickSettle ? (
        <div className="shrink-0 opacity-80 transition-opacity group-hover:opacity-100">
          <SharedTooltipTrigger
            render={
              <Button
                aria-label={gt`Settle thread`}
                size="icon-xs"
                variant="ghost-muted"
                onClick={() => onSettle(item.thread)}
              >
                <CheckIcon />
              </Button>
            }
            label={gt`Settle`}
          />
        </div>
      ) : null}
    </div>
  );
}

function RunningRow({
  item,
  projectName,
  environment,
  showEnvironment,
  nowMs,
}: {
  readonly item: DashboardRunningItem;
  readonly projectName: string;
  readonly environment: EnvironmentPresentation | undefined;
  readonly showEnvironment: boolean;
  readonly nowMs: number;
}) {
  const threadRef = scopeThreadRef(item.thread.environmentId, item.thread.id);
  const elapsed = formatCompactDuration(item.startedAt ?? item.thread.updatedAt, nowMs);
  const modelLabel = item.thread.modelSelection?.model ?? item.thread.runtime?.providerName ?? null;
  const subagentCount = item.thread.runningSubagentCount ?? 0;

  return (
    <Link
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(threadRef)}
      className="flex flex-col gap-1 rounded-lg border border-border/70 bg-card/60 px-3 py-2.5 outline-hidden transition-colors hover:border-border hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {item.thread.title}
        </span>
        {subagentCount > 0 ? (
          <Badge size="sm" variant="outline">
            <LayersIcon />
            <span>+{subagentCount}</span>
          </Badge>
        ) : null}
        <Badge size="sm" variant={runningBadgeVariant(item.kind)}>
          <RunningBadgeLabel kind={item.kind} />
        </Badge>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <DashboardCardMeta
          projectName={projectName}
          environment={environment}
          showEnvironment={showEnvironment}
          branch={item.thread.branch}
          trailing={elapsed}
        />
        {modelLabel ? (
          <span className="max-w-44 truncate text-2xs text-muted-foreground/80">{modelLabel}</span>
        ) : null}
      </div>
    </Link>
  );
}

export function HomeDashboard() {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const rawNowIso = useNowMinute();
  // minuteTick truncates UTC ISO strings to `YYYY-MM-DDTHH:mm` without a `Z` suffix;
  // append `Z` so Date.parse interprets it as UTC instead of local wall time.
  const nowIso = rawNowIso.length === 16 ? `${rawNowIso}:00.000Z` : rawNowIso;
  const todayKey = localCalendarDay(nowIso);
  // useUsage compares its window input by reference during render, so retain one object per day.
  const [usageWindowState, setUsageWindowState] = useState(() => ({
    dayKey: todayKey,
    window: makeWindow(1, new Date(nowIso), "day"),
  }));
  if (usageWindowState.dayKey !== todayKey) {
    setUsageWindowState({
      dayKey: todayKey,
      window: makeWindow(1, new Date(nowIso), "day"),
    });
  }
  const usage = useUsage(usageWindowState.window);
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const { environments } = useEnvironments();
  const handleNewThread = useNewThreadHandler();
  const { settleThread } = useThreadActions();

  const nowMs = Date.parse(nowIso);
  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const mergedUsage = usage.shown?.merged ?? usage.merged;
  const activeUsageProviders = providersWithUsage(mergedUsage.providers);

  const snapshot = classifyDashboardThreads({
    threads,
    localLastVisitedAtById,
    delegatedUnderParent,
    nowIso,
  });

  const projectByKey = buildProjectMap(projects);
  const activeProjects = sortScopedProjectsForSidebar(
    projects.filter((project) => project.archivedAt == null),
    threads,
    "updated_at",
  );
  const recentProjects = activeProjects.slice(0, 6);
  const mostRecentProject = recentProjects[0] ?? null;
  const showEnvironmentBadges = environments.length > 1;
  const connectedMachineCount = environments.filter(
    (environment) => environment.connection.phase === "connected",
  ).length;

  const urgentCount = snapshot.attention.filter(
    (item) =>
      item.kind === "approval" ||
      item.kind === "input" ||
      item.kind === "guest" ||
      item.kind === "plan",
  ).length;
  const unreadCount = snapshot.attention.filter((item) => item.kind === "completed").length;
  const failedCount = snapshot.attention.filter(
    (item) => item.kind === "failed" || item.kind === "limited",
  ).length;

  const startProjectThread = (project: EnvironmentProject) => {
    void handleNewThread(scopeProjectRef(project.environmentId, project.id));
  };

  const handleSettle = (thread: EnvironmentThreadShell) => {
    void settleThread(scopeThreadRef(thread.environmentId, thread.id));
  };

  const contentArea = workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`);
  const dateHeading = formatDateHeading(nowIso, locale);

  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="flex h-dvh min-h-0 flex-col overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between border-b border-border/60"
      >
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h1 className="truncate text-sm font-semibold tracking-tight text-foreground">
            <T>Dashboard</T>
          </h1>
          {dateHeading ? (
            <span className="hidden truncate text-xs text-muted-foreground sm:inline">
              {dateHeading}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void navigate({ to: "/usage" });
            }}
          >
            <ChartNoAxesColumnIcon />
            <span>
              <T>Usage</T>
            </span>
          </Button>
          {mostRecentProject ? (
            <Button
              size="sm"
              variant="default"
              onClick={() => startProjectThread(mostRecentProject)}
            >
              <PlusIcon />
              <span>
                <T>New thread</T>
              </span>
            </Button>
          ) : null}
        </div>
      </WorkspacePageHeader>

      <ScrollArea className="min-h-0 flex-1">
        <WorkspacePageContainer width="expanded">
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="flex flex-col justify-between gap-2 rounded-xl border border-border/70 bg-card/60 p-4">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>
                  <T>Waiting on you</T>
                </span>
                <InboxIcon className="size-3.5 opacity-70" />
              </div>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {snapshot.attention.length}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {snapshot.attention.length === 0 ? (
                  <T>All caught up</T>
                ) : (
                  <T>
                    <Var>{urgentCount}</Var> action · <Var>{failedCount}</Var> failed ·{" "}
                    <Var>{unreadCount}</Var> unread
                  </T>
                )}
              </div>
            </div>

            <div className="flex flex-col justify-between gap-2 rounded-xl border border-border/70 bg-card/60 p-4">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>
                  <T>Running now</T>
                </span>
                <ActivityIcon className="size-3.5 opacity-70" />
              </div>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {snapshot.running.length}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {snapshot.dailyActivity.runningSubagents > 0 ? (
                  <T>
                    +<Var>{snapshot.dailyActivity.runningSubagents}</Var> subagents ·{" "}
                    <Var>{connectedMachineCount}</Var> online
                  </T>
                ) : (
                  <T>
                    <Var>{connectedMachineCount}</Var> connected machines
                  </T>
                )}
              </div>
            </div>

            <div className="flex flex-col justify-between gap-2 rounded-xl border border-border/70 bg-card/60 p-4">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>
                  <T>Today</T>
                </span>
                <CheckCircle2Icon className="size-3.5 opacity-70" />
              </div>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {snapshot.dailyActivity.completedToday}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                <T>
                  <Var>{snapshot.dailyActivity.settledToday}</Var> settled ·{" "}
                  <Var>{snapshot.dailyActivity.createdToday}</Var> started
                </T>
              </div>
            </div>

            <Link
              to="/usage"
              className="group flex flex-col justify-between gap-2 rounded-xl border border-border/70 bg-card/60 p-4 outline-hidden transition-colors hover:border-border hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>
                  <T>Usage today</T>
                </span>
                <ArrowUpRightIcon className="size-3.5 opacity-70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                  {usage.isPending && mergedUsage.totalTokens === 0
                    ? "-"
                    : formatUsd(mergedUsage.costUsd, locale)}
                </span>
                {mergedUsage.totalTokens > 0 ? (
                  <span className="text-xs font-medium tabular-nums text-muted-foreground">
                    {formatTokens(mergedUsage.totalTokens, locale)}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-2 truncate text-xs text-muted-foreground">
                {activeUsageProviders.length > 0 ? (
                  activeUsageProviders.slice(0, 3).map((provider) => (
                    <span key={provider} className="inline-flex items-center gap-1 truncate">
                      <span
                        className="size-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: PROVIDER_PRESENTATION[provider].color }}
                      />
                      <span className="truncate">{PROVIDER_PRESENTATION[provider].label}</span>
                    </span>
                  ))
                ) : usage.isPending ? (
                  <T>Loading usage…</T>
                ) : (
                  <T>View usage & limits</T>
                )}
              </div>
            </Link>
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="flex min-w-0 flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">
                  <T>Waiting on you</T>
                </h2>
                <Badge size="sm" variant={snapshot.attention.length > 0 ? "warning" : "secondary"}>
                  {snapshot.attention.length}
                </Badge>
              </div>
              {snapshot.attention.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border/70 px-6 py-10 text-center">
                  <p className="text-sm font-medium text-foreground">
                    <T>Nothing waiting on you</T>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    <T>Approvals, questions, failures, and unread replies appear here.</T>
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {snapshot.attention.map((item) => {
                    const key = scopedThreadKey(
                      scopeThreadRef(item.thread.environmentId, item.thread.id),
                    );
                    const environment = environmentById.get(item.thread.environmentId);
                    return (
                      <AttentionRow
                        key={key}
                        item={item}
                        projectName={threadProjectName(item.thread, projectByKey)}
                        environment={environment}
                        showEnvironment={showEnvironmentBadges}
                        nowMs={nowMs}
                        onSettle={handleSettle}
                      />
                    );
                  })}
                </div>
              )}
            </section>

            <section className="flex min-w-0 flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">
                  <T>Running now</T>
                </h2>
                <Badge size="sm" variant={snapshot.running.length > 0 ? "info" : "secondary"}>
                  {snapshot.running.length}
                </Badge>
              </div>
              {snapshot.running.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border/70 px-6 py-10 text-center">
                  <p className="text-sm font-medium text-foreground">
                    <T>No active runs</T>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    <T>Working threads and delegated agents show up here live.</T>
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {snapshot.running.map((item) => {
                    const key = scopedThreadKey(
                      scopeThreadRef(item.thread.environmentId, item.thread.id),
                    );
                    const environment = environmentById.get(item.thread.environmentId);
                    return (
                      <RunningRow
                        key={key}
                        item={item}
                        projectName={threadProjectName(item.thread, projectByKey)}
                        environment={environment}
                        showEnvironment={showEnvironmentBadges}
                        nowMs={nowMs}
                      />
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {recentProjects.length > 0 ? (
            <section className="flex flex-col gap-2.5 border-t border-border/60 pt-5">
              <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                <T>Quick start</T>
              </h2>
              <div className="flex flex-wrap gap-2">
                {recentProjects.map((project) => {
                  const environment = environmentById.get(project.environmentId);
                  return (
                    <Button
                      key={`${project.environmentId}:${project.id}`}
                      size="sm"
                      variant="outline"
                      onClick={() => startProjectThread(project)}
                    >
                      <PlusIcon />
                      <span>{project.title}</span>
                      {showEnvironmentBadges && environment ? (
                        <EnvironmentMachineIcon
                          kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                          className="size-3 opacity-60"
                        />
                      ) : null}
                    </Button>
                  );
                })}
              </div>
            </section>
          ) : null}
        </WorkspacePageContainer>
      </ScrollArea>
    </SidebarInset>
  );
}
