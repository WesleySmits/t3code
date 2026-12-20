import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import { ChartNoAxesColumnIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { isElectron } from "../../env";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useNowMinute } from "../../hooks/useNowMinute";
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
import { useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import {
  MAX_VISIBLE_BURN_CARDS,
  classifyDashboardThreads,
  isQuotaWarningCoveredByVisibleCards,
  localCalendarDay,
  resolveHighestQuotaWarning,
  resolveQuotaBurnGuidance,
} from "./homeDashboard.logic";
import { HomeDashboardBurnGuidance } from "./HomeDashboardBurnGuidance";
import { HomeDashboardFleetStrip, type FleetMachineStatus } from "./HomeDashboardFleetStrip";
import { HomeDashboardWorkspace } from "./HomeDashboardWorkspace";
import { CoreStatus } from "./core/CoreStatus";
import { ThreadSummaries } from "./core/ThreadSummary";
import { useCore } from "./core/connection";
import { applyQuota } from "./core/quota";
import { DashboardProjects } from "./DashboardProjects";

const LAST_DASHBOARD_VISIT_KEY = "t3code:dashboard:last-visit-ms";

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

export function HomeDashboard() {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  // Subscribe to minute ticks to refresh durations and day rollovers without per-second repaints.
  const minuteTickIso = useNowMinute();
  const threads = useQuietThreadShells();
  const snoozeWakeClock = useSnoozeWakeClock(threads);
  const effectiveNowMs = Math.max(parseMinuteTickMs(minuteTickIso), snoozeWakeClock);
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
  const [workspace, setWorkspace] = useState(false);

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

  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const activeFilter =
    selectedEnvironmentId !== null && environmentById.has(selectedEnvironmentId)
      ? selectedEnvironmentId
      : null;

  const projectByKey = buildProjectMap(projects);
  const usage = useUsage(usageWindowState.window, activeFilter ? new Set([activeFilter]) : null);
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
      .filter(
        (environment) =>
          environment.connection.phase === "connected" &&
          (!activeFilter || activeFilter === environment.environmentId),
      )
      .map((environment) => environment.environmentId),
  );
  const quotaWarning = resolveHighestQuotaWarning(providersByEnvironment, connectedEnvironmentIds);
  const connectedLimitPresentations = new Map(
    [...presentationsWithProviders].filter(([environmentId]) =>
      connectedEnvironmentIds.has(environmentId),
    ),
  );
  const core = useCore();
  const quota = core.overview?.quota;
  const burnGuidance = resolveQuotaBurnGuidance(
    connectedLimitPresentations,
    effectiveNowMs,
    quota ? (account) => applyQuota(account, core.mappings, quota, effectiveNowMs) : undefined,
  );

  const warningCoveredByVisibleCards = isQuotaWarningCoveredByVisibleCards(
    quotaWarning,
    burnGuidance.items.slice(0, MAX_VISIBLE_BURN_CARDS),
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
        className="@container/header justify-between border-b border-border/60"
      >
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h1 className="truncate text-sm font-semibold tracking-tight text-foreground">
            <T>Dashboard</T>
          </h1>
          {dateHeading ? (
            <span className="hidden truncate text-xs text-muted-foreground @xl/header:inline">
              {dateHeading}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
          {isElectron ? <CoreStatus /> : null}
          <Button size="sm" variant="ghost" onClick={() => setWorkspace(!workspace)}>
            {workspace ? <T>Overview</T> : <T>Workspace</T>}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="hidden @lg/header:inline-flex"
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
              <span className="sr-only @md/header:not-sr-only">
                <T>New thread</T>
              </span>
            </Button>
          ) : null}
        </div>
      </WorkspacePageHeader>

      <ScrollArea className="min-h-0 flex-1">
        <WorkspacePageContainer width="expanded" className="gap-3 pt-3">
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

          <ThreadSummaries overview={core.overview}>
            {workspace ? (
              <>
                <HomeDashboardBurnGuidance guidance={burnGuidance} nowMs={effectiveNowMs} />

                <HomeDashboardWorkspace
                  threads={threads}
                  projects={projectByKey}
                  environments={environments}
                  delegatedUnderParent={delegatedUnderParent}
                  supportedEnvironments={serverConfigs}
                  environmentFilter={activeFilter}
                  syncing={fleetMachines.some(
                    ({ environment, isLive }) =>
                      (!activeFilter || environment.environmentId === activeFilter) &&
                      environment.connection.phase === "connected" &&
                      !isLive,
                  )}
                  snapshot={snapshot}
                  nowIso={nowIso}
                  nowMs={effectiveNowMs}
                />
              </>
            ) : (
              <DashboardProjects
                key={activeFilter ?? "all"}
                threads={threads}
                delegatedUnderParent={delegatedUnderParent}
                snapshot={snapshot}
                allSnapshot={allSnapshot}
                filter={activeFilter}
                live={liveShellEnvironmentIds}
                environments={environments}
                guidance={burnGuidance}
                nowMs={effectiveNowMs}
                nowIso={nowIso}
              />
            )}
          </ThreadSummaries>
        </WorkspacePageContainer>
      </ScrollArea>
    </SidebarInset>
  );
}
