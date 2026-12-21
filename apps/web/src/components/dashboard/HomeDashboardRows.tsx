import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, Var, part, plural, useGT, useMessages } from "gt-react";
import { ClockIcon, GitBranchIcon, LayersIcon, TriangleAlertIcon } from "lucide-react";

import type { EnvironmentPresentation } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { SummaryRow } from "./core/ThreadSummary";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Badge } from "../ui/badge";
import {
  formatCompactDuration,
  type DashboardAttentionKind,
  type DashboardPrSummary,
  type DashboardRunningItem,
  type DashboardRunningStage,
} from "./homeDashboard.logic";

type BadgeVariant = "warning" | "info" | "error" | "success" | "secondary" | "outline";

function runningBadgeVariant(stage: DashboardRunningStage): BadgeVariant {
  switch (stage) {
    case "working":
    case "starting":
    case "remote":
      return "info";
    case "waiting_subagents":
    case "waiting_thread":
    case "waiting_background":
      return "secondary";
  }
}

export function AttentionBadgeLabel({ kind }: { readonly kind: DashboardAttentionKind }) {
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
    case "woke":
      return <T>Woke</T>;
    case "completed":
      return <T>Unread</T>;
  }
}

function RunningBadgeLabel({
  stage,
  connectionLabel,
}: {
  readonly stage: DashboardRunningStage;
  readonly connectionLabel: DashboardRunningItem["connectionLabel"];
}) {
  if (connectionLabel === "offline") return <T>Offline</T>;
  if (connectionLabel === "reconnecting") return <T>Reconnecting</T>;
  if (connectionLabel === "connecting" || connectionLabel === "syncing") return <T>Syncing</T>;
  switch (stage) {
    case "working":
    case "remote":
      return <T>Working</T>;
    case "starting":
      return <T>Starting</T>;
    case "waiting_subagents":
    case "waiting_thread":
    case "waiting_background":
      return <T>Waiting</T>;
  }
}

function RunningStageText({
  item,
  environmentLabel,
}: {
  readonly item: DashboardRunningItem;
  readonly environmentLabel: string | null;
}) {
  const gt = useGT();
  const subagentCount = item.thread.runningSubagentCount ?? 0;
  if (!item.isLive) {
    if (item.connectionLabel === "syncing" || item.connectionLabel === "connecting") {
      return environmentLabel ? (
        <T>
          <Var>{environmentLabel}</Var> is syncing
        </T>
      ) : (
        <T>Machine is syncing</T>
      );
    }
    if (item.connectionLabel === "reconnecting") {
      return environmentLabel ? (
        <T>
          <Var>{environmentLabel}</Var> is reconnecting
        </T>
      ) : (
        <T>Machine is reconnecting</T>
      );
    }
    return environmentLabel ? (
      <T>
        <Var>{environmentLabel}</Var> disconnected while active
      </T>
    ) : (
      <T>Machine disconnected while active</T>
    );
  }
  switch (item.stage) {
    case "starting":
      return <T>Starting provider session</T>;
    case "waiting_subagents":
      return gt`${plural(
        { count: subagentCount },
        {
          one: part`Waiting on ${{ count: subagentCount }} subagent`,
          other: part`Waiting on ${{ count: subagentCount }} subagents`,
        },
      )}`;
    case "waiting_thread":
      return <T>Waiting on delegated thread</T>;
    case "waiting_background":
      return item.stageDetail ? <span>{item.stageDetail}</span> : <T>Waiting on background work</T>;
    case "remote":
      return <T>Running on linked machine</T>;
    case "working":
      return subagentCount > 0 ? (
        gt`${plural(
          { count: subagentCount },
          {
            one: part`Active run with ${{ count: subagentCount }} subagent`,
            other: part`Active run with ${{ count: subagentCount }} subagents`,
          },
        )}`
      ) : (
        <T>Active run</T>
      );
  }
}

export function PrStatusChip({ pr }: { readonly pr: DashboardPrSummary }) {
  return (
    <Badge size="sm" variant={pr.tone}>
      <PullRequestGlyph.pullRequest />
      <span>#{pr.number}</span>
      <span>
        {pr.state === "conflicts" ? (
          <T>Conflicts</T>
        ) : pr.state === "ci_failed" ? (
          <T>CI failed</T>
        ) : pr.state === "changes_requested" ? (
          <T>Changes</T>
        ) : pr.state === "approved" ? (
          <T>Approved</T>
        ) : pr.state === "ci_passed" ? (
          <T>CI green</T>
        ) : pr.state === "draft" ? (
          <T>Draft</T>
        ) : (
          <T>Open</T>
        )}
      </span>
    </Badge>
  );
}

function DashboardCardMeta({
  projectName,
  environment,
  showEnvironment,
  branch,
  trailing,
  modelLabel,
}: {
  readonly projectName: string;
  readonly environment: EnvironmentPresentation | undefined;
  readonly showEnvironment: boolean;
  readonly branch: string | null;
  readonly trailing: string | null;
  readonly modelLabel?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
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
      {modelLabel ? (
        <span className="max-w-44 truncate font-mono text-2xs text-muted-foreground/80">
          {modelLabel}
        </span>
      ) : null}
    </div>
  );
}

export function RunningCard({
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
  const m = useMessages();
  const threadRef = scopeThreadRef(item.thread.environmentId, item.thread.id);
  const elapsed = formatCompactDuration(item.startedAt, nowMs, m);
  const modelLabel = item.thread.modelSelection?.model ?? null;
  const subagentCount = item.thread.runningSubagentCount ?? 0;

  return (
    <SummaryRow thread={item.thread}>
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(threadRef)}
        className={
          item.isLive
            ? "flex flex-col gap-1.5 rounded-lg border border-border/70 bg-card/60 px-3 py-2.5 outline-hidden transition-colors hover:border-border hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            : "flex flex-col gap-1.5 rounded-lg border border-dashed border-border/70 bg-card/40 px-3 py-2.5 opacity-75 outline-hidden transition-colors hover:border-border hover:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        }
      >
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
            {item.thread.title}
          </span>
          {subagentCount > 0 ? (
            <Badge size="sm" variant="outline">
              <LayersIcon />
              <span>+{subagentCount}</span>
            </Badge>
          ) : null}
          <Badge size="sm" variant={item.isLive ? runningBadgeVariant(item.stage) : "secondary"}>
            <RunningBadgeLabel stage={item.stage} connectionLabel={item.connectionLabel} />
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">
            <RunningStageText item={item} environmentLabel={environment?.label ?? null} />
          </span>
          {item.sameCheckoutCount > 0 ? (
            <Badge size="sm" variant="warning">
              <TriangleAlertIcon />
              <span>
                <T>Same checkout</T>
              </span>
            </Badge>
          ) : null}
        </div>

        <DashboardCardMeta
          projectName={projectName}
          environment={environment}
          showEnvironment={showEnvironment}
          branch={item.thread.branch}
          trailing={elapsed}
          modelLabel={modelLabel}
        />
      </Link>
    </SummaryRow>
  );
}
