import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, Var, useGT, useLocale } from "gt-react";
import { ChartNoAxesColumnIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { isElectron } from "../../env";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useThreadActions } from "../../hooks/useThreadActions";
import { m } from "../../i18n/messages";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
} from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { liveShellEnvironmentIdsAtom } from "../../state/shell";
import { useUsage } from "../../state/usage";
import { threadTriagePermitted } from "../../state/use-orchestration-command";
import { useUiStateStore } from "../../uiStateStore";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { SidebarInset } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  MAX_VISIBLE_BURN_CARDS,
  classifyDashboardThreads,
  localCalendarDay,
  resolveHighestQuotaWarning,
  resolveQuotaBurnGuidance,
} from "./homeDashboard.logic";
import { HomeDashboardBurnGuidance } from "./HomeDashboardBurnGuidance";
import { HomeDashboardFleetStrip, type FleetMachineStatus } from "./HomeDashboardFleetStrip";
import { AttentionCard, RunningCard } from "./HomeDashboardRows";

const LAST_DASHBOARD_VISIT_KEY = "t3code:dashboard:last-visit-ms";
const ONE_HOUR_MS = 60 * 60 * 1000;

function readLastDashboardVisitMs(): number {
  try {
    const raw = localStorage.getItem(LAST_DASHBOARD_VISIT_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeLastDashboardVisitMs(timestampMs: number): void {
  try {
    localStorage.setItem(LAST_DASHBOARD_VISIT_KEY, String(timestampMs));
  } catch {}
}

function parseMinuteTickMs(minuteTickIso: string): number {
  const direct = Date.parse(minuteTickIso.includes("Z") ? minuteTickIso : `${minuteTickIso}:00Z`);
  if (!Number.isNaN(direct)) return direct;
  const fallback = Date.parse(minuteTickIso);
  return Number.isNaN(fallback) ? 0 : fallback;
}

function formatDateHeading(nowMs: number, locale: string): string {
  const date = new Date(nowMs);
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

function reportDashboardFailure(title: string, result: AtomCommandResult<unknown, unknown>) {
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
      }),
    );
  }
}

export function HomeDashboard() {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  // Subscribe to minute ticks to refresh durations and day rollovers without per-second repaints.
  const minuteTickIso = useNowMinute();
  const effectiveNowMs = parseMinuteTickMs(minuteTickIso);
  const nowIso = effectiveNowMs > 0 ? new Date(effectiveNowMs).toISOString() : "";
  const todayKey = localCalendarDay(nowIso);

  // useUsage compares its window input by reference during render, so retain one object per day.
  const [usageWindowState, setUsageWindowState] = useState(() => ({
    dayKey: todayKey,
    window: makeWindow(1, new Date(effectiveNowMs), "day"),
  }));
  if (usageWindowState.dayKey !== todayKey) {
    setUsageWindowState({
      dayKey: todayKey,
      window: makeWindow(1, new Date(effectiveNowMs), "day"),
    });
  }
  const usage = useUsage(usageWindowState.window);

  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [lastDashboardVisitMs] = useState(readLastDashboardVisitMs);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists the local visit watermark on mount and leave
  useEffect(() => {
    writeLastDashboardVisitMs(Date.now());
    return () => {
      writeLastDashboardVisitMs(Date.now());
    };
  }, []);

  const projects = useProjects();
  const threads = useQuietThreadShells();
  const serverConfigs = useServerConfigs();
  const delegatedUnderParent = useDelegatedUnderParent();
  const liveShellEnvironmentIds = useAtomValue(liveShellEnvironmentIdsAtom);
  const hostPressures = useAtomValue(environmentHostPressureAtom);
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const presentationsWithProviders = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
  );
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const { environments } = useEnvironments();
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();
  const { settleThread, snoozeThread } = useThreadActions();

  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const activeFilter =
    selectedEnvironmentId !== null && environmentById.has(selectedEnvironmentId)
      ? selectedEnvironmentId
      : null;

  const projectByKey = buildProjectMap(projects);
  const allSnapshot = classifyDashboardThreads({
    threads,
    projects,
    localLastVisitedAtById,
    delegatedUnderParent,
    liveShellEnvironmentIds,
    environmentFilter: null,
    nowIso,
    lastDashboardVisitMs,
  });

  const snapshot =
    activeFilter === null
      ? allSnapshot
      : classifyDashboardThreads({
          threads,
          projects,
          localLastVisitedAtById,
          delegatedUnderParent,
          liveShellEnvironmentIds,
          environmentFilter: activeFilter,
          nowIso,
          lastDashboardVisitMs,
        });

  const liveRunsByEnvironment = new Map<EnvironmentId, number>();
  for (const item of allSnapshot.running) {
    if (!item.countsAsLocalExecution) continue;
    liveRunsByEnvironment.set(
      item.thread.environmentId,
      (liveRunsByEnvironment.get(item.thread.environmentId) ?? 0) + 1,
    );
  }

  const fleetMachines: FleetMachineStatus[] = environments.map((environment) => ({
    environment,
    isLive: liveShellEnvironmentIds.has(environment.environmentId),
    liveRunCount: liveRunsByEnvironment.get(environment.environmentId) ?? 0,
    pressure: hostPressures.get(environment.environmentId),
  }));

  const connectedEnvironmentIds = new Set(
    environments
      .filter((environment) => environment.connection.phase === "connected")
      .map((environment) => environment.environmentId),
  );
  const quotaWarning = resolveHighestQuotaWarning(providersByEnvironment, connectedEnvironmentIds);
  const connectedLimitPresentations = new Map(
    [...presentationsWithProviders].filter(([environmentId]) =>
      connectedEnvironmentIds.has(environmentId),
    ),
  );
  const burnGuidance = resolveQuotaBurnGuidance(connectedLimitPresentations, effectiveNowMs);
  const visibleBurnItems = burnGuidance.items.slice(0, MAX_VISIBLE_BURN_CARDS);
  const warningCoveredByVisibleCards =
    quotaWarning !== null &&
    visibleBurnItems.some(
      (item) =>
        item.driver === quotaWarning.driver &&
        ((item.windowId === quotaWarning.windowId &&
          item.remainingPercent <= quotaWarning.remainingPercent) ||
          (item.sessionWindowId === quotaWarning.windowId &&
            item.sessionRemainingPercent !== null &&
            item.sessionRemainingPercent <= quotaWarning.remainingPercent)),
    );

  // Only show usage when today's window has at least one reporting machine (never $0.00 on total failure).
  const isTodayUsageWindow = usage.shown !== null && usage.shown.window === usageWindowState.window;
  const usageReportingCount = isTodayUsageWindow
    ? usage.shown.environments.filter((environment) => environment.summary !== null).length
    : 0;
  const usageTotalEnvironments = isTodayUsageWindow
    ? usage.shown.environments.length
    : usage.selectedEnvironments.length;
  const usageForToday = isTodayUsageWindow && usageReportingCount > 0 ? usage.shown.merged : null;

  const showEnvironmentBadges = environments.length > 1 && activeFilter === null;
  const anyEnvironmentSyncing = environments.some(
    (environment) =>
      environment.connection.phase === "connected" &&
      !liveShellEnvironmentIds.has(environment.environmentId),
  );

  const canSettle = (thread: EnvironmentThreadShell) =>
    threadTriagePermitted(thread.environmentId) && serverConfigs.has(thread.environmentId);

  const canSnoozeItem = (thread: EnvironmentThreadShell) =>
    threadTriagePermitted(thread.environmentId) &&
    serverConfigs.has(thread.environmentId) &&
    canSnooze(thread, { now: nowIso });

  const handleSettle = (thread: EnvironmentThreadShell) => {
    void settleThread(scopeThreadRef(thread.environmentId, thread.id)).then((result) => {
      reportDashboardFailure(m(msg("Failed to settle thread")), result);
    });
  };

  const handleSnooze = (thread: EnvironmentThreadShell) => {
    const snoozedUntil = new Date(Date.now() + ONE_HOUR_MS).toISOString();
    void snoozeThread(scopeThreadRef(thread.environmentId, thread.id), snoozedUntil).then(
      (result) => {
        reportDashboardFailure(m(msg("Failed to snooze thread")), result);
      },
    );
  };

  const settleableUnread = snapshot.unread.filter((item) => canSettle(item.thread));

  const handleSettleAllUnread = () => {
    for (const item of settleableUnread) {
      handleSettle(item.thread);
    }
  };

  const contentArea = workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`);
  const dateHeading = formatDateHeading(effectiveNowMs, locale);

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
          {defaultProjectRef ? (
            <Button
              size="sm"
              variant="default"
              onClick={() => {
                void handleNewThread(defaultProjectRef);
              }}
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
          <HomeDashboardFleetStrip
            machines={fleetMachines}
            selectedEnvironmentId={activeFilter}
            onSelectEnvironment={setSelectedEnvironmentId}
            usageCostUsd={usageForToday ? usageForToday.costUsd : null}
            usageTotalTokens={usageForToday?.totalTokens ?? 0}
            usageIsPending={usage.isPending}
            usageReportingCount={usageReportingCount}
            usageTotalEnvironments={usageTotalEnvironments}
            quotaWarning={warningCoveredByVisibleCards ? null : quotaWarning}
          />

          <HomeDashboardBurnGuidance guidance={burnGuidance} nowMs={effectiveNowMs} />

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-5">
              <section className="flex min-w-0 flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-foreground">
                      <T>Needs decision</T>
                    </h2>
                    <Badge
                      size="sm"
                      variant={snapshot.decisions.length > 0 ? "warning" : "secondary"}
                    >
                      {snapshot.decisions.length}
                    </Badge>
                  </div>
                  {anyEnvironmentSyncing ? (
                    <span className="text-xs text-muted-foreground">
                      <T>Syncing machines…</T>
                    </span>
                  ) : null}
                </div>

                {snapshot.decisions.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border/70 px-6 py-8 text-center">
                    <p className="text-sm font-medium text-foreground">
                      {anyEnvironmentSyncing ? (
                        <T>Still syncing machines</T>
                      ) : (
                        <T>No decisions waiting</T>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <T>Approvals, questions, plans, and failures appear here.</T>
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {snapshot.decisions.map((item) => {
                      const key = scopedThreadKey(
                        scopeThreadRef(item.thread.environmentId, item.thread.id),
                      );
                      return (
                        <AttentionCard
                          key={key}
                          item={item}
                          projectName={
                            projectByKey.get(
                              `${item.thread.environmentId}:${item.thread.projectId}`,
                            )?.title ?? ""
                          }
                          environment={environmentById.get(item.thread.environmentId)}
                          showEnvironment={showEnvironmentBadges}
                          nowMs={effectiveNowMs}
                          canSnoozeThread={canSnoozeItem(item.thread)}
                          canSettleThread={canSettle(item.thread)}
                          onSnooze={handleSnooze}
                          onSettle={handleSettle}
                        />
                      );
                    })}
                  </div>
                )}
              </section>

              {snapshot.unread.length > 0 ? (
                <section className="flex min-w-0 flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        <T>Unread</T>
                      </h2>
                      <Badge size="sm" variant="success">
                        {snapshot.unread.length}
                      </Badge>
                    </div>
                    {settleableUnread.length > 0 ? (
                      <Button size="xs" variant="ghost-muted" onClick={handleSettleAllUnread}>
                        {settleableUnread.length < snapshot.unread.length ? (
                          <T>
                            Settle <Var>{settleableUnread.length}</Var> of{" "}
                            <Var>{snapshot.unread.length}</Var>
                          </T>
                        ) : (
                          <T>Settle all</T>
                        )}
                      </Button>
                    ) : null}
                  </div>
                  <div className="flex flex-col gap-2">
                    {snapshot.unread.map((item) => {
                      const key = scopedThreadKey(
                        scopeThreadRef(item.thread.environmentId, item.thread.id),
                      );
                      return (
                        <AttentionCard
                          key={key}
                          item={item}
                          projectName={
                            projectByKey.get(
                              `${item.thread.environmentId}:${item.thread.projectId}`,
                            )?.title ?? ""
                          }
                          environment={environmentById.get(item.thread.environmentId)}
                          showEnvironment={showEnvironmentBadges}
                          nowMs={effectiveNowMs}
                          canSnoozeThread={canSnoozeItem(item.thread)}
                          canSettleThread={canSettle(item.thread)}
                          onSnooze={handleSnooze}
                          onSettle={handleSettle}
                        />
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </div>

            <div className="flex min-w-0 flex-col gap-5">
              <section className="flex min-w-0 flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-foreground">
                      <T>Running now</T>
                    </h2>
                    <Badge size="sm" variant={snapshot.running.length > 0 ? "info" : "secondary"}>
                      {snapshot.running.length}
                    </Badge>
                  </div>
                  {snapshot.running.length > 1 ? (
                    <span className="text-xs text-muted-foreground">
                      <T>Oldest first</T>
                    </span>
                  ) : null}
                </div>

                {snapshot.running.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border/70 px-6 py-8 text-center">
                    <p className="text-sm font-medium text-foreground">
                      <T>No live runs</T>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <T>Working threads and active subagents show up here.</T>
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {snapshot.running.map((item) => {
                      const key = scopedThreadKey(
                        scopeThreadRef(item.thread.environmentId, item.thread.id),
                      );
                      return (
                        <RunningCard
                          key={key}
                          item={item}
                          projectName={
                            projectByKey.get(
                              `${item.thread.environmentId}:${item.thread.projectId}`,
                            )?.title ?? ""
                          }
                          environment={environmentById.get(item.thread.environmentId)}
                          showEnvironment={showEnvironmentBadges}
                          nowMs={effectiveNowMs}
                        />
                      );
                    })}
                  </div>
                )}
              </section>

              {snapshot.staleRunning.length > 0 ? (
                <section className="flex min-w-0 flex-col gap-2.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      <T>Last seen</T>
                    </h2>
                    <Badge size="sm" variant="secondary">
                      {snapshot.staleRunning.length}
                    </Badge>
                  </div>
                  <div className="flex flex-col gap-2">
                    {snapshot.staleRunning.map((item) => {
                      const key = scopedThreadKey(
                        scopeThreadRef(item.thread.environmentId, item.thread.id),
                      );
                      return (
                        <RunningCard
                          key={key}
                          item={item}
                          projectName={
                            projectByKey.get(
                              `${item.thread.environmentId}:${item.thread.projectId}`,
                            )?.title ?? ""
                          }
                          environment={environmentById.get(item.thread.environmentId)}
                          showEnvironment={showEnvironmentBadges}
                          nowMs={effectiveNowMs}
                        />
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </div>
          </div>
        </WorkspacePageContainer>
      </ScrollArea>
    </SidebarInset>
  );
}
