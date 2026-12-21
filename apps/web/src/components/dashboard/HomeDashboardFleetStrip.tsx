import {
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type HostPressure,
} from "@t3tools/contracts";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { T, Var, part, plural, useGT, useLocale } from "gt-react";
import { ArrowUpRightIcon, TriangleAlertIcon } from "lucide-react";

import type { EnvironmentPresentation } from "../../state/environments";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { DashboardQuotaWarning } from "./homeDashboard.logic";

export interface FleetMachineStatus {
  readonly environment: EnvironmentPresentation;
  readonly isLive: boolean;
  readonly liveRunCount: number;
  readonly pressure: HostPressure | undefined;
}

function machineStatusDotClass(status: FleetMachineStatus): string {
  if (status.environment.connection.phase !== "connected") {
    return "bg-warning";
  }
  if (!status.isLive) {
    return "bg-info";
  }
  return "bg-success";
}

function hasSeverePressure(pressure: HostPressure | undefined): boolean {
  if (!pressure) return false;
  return pressure.memory === "severe" || pressure.cpu === "severe" || pressure.disk === "severe";
}

export function HomeDashboardFleetStrip({
  machines,
  selectedEnvironmentId,
  onSelectEnvironment,
  usageCostUsd,
  usageTotalTokens,
  usageIsPending,
  usageReportingCount,
  usageTotalEnvironments,
  quotaWarning,
}: {
  readonly machines: readonly FleetMachineStatus[];
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onSelectEnvironment: (environmentId: EnvironmentId | null) => void;
  readonly usageCostUsd: number | null;
  readonly usageTotalTokens: number;
  readonly usageIsPending: boolean;
  readonly usageReportingCount: number;
  readonly usageTotalEnvironments: number;
  readonly quotaWarning: DashboardQuotaWarning | null;
}) {
  const gt = useGT();
  const locale = useLocale();
  const showPartialCoverage =
    usageReportingCount > 0 &&
    usageTotalEnvironments > 1 &&
    usageReportingCount < usageTotalEnvironments;

  const usageTooltip =
    usageCostUsd === null
      ? gt`Open daily usage and provider limits`
      : showPartialCoverage
        ? gt`Today's spend and tokens reported by ${{ reporting: usageReportingCount }} of ${{ total: usageTotalEnvironments }} machines`
        : gt`Today's spend and tokens across connected machines`;

  return (
    <section className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/70 pb-3">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={gt`Machines`}>
        {machines.length > 1 ? (
          <button
            type="button"
            aria-pressed={selectedEnvironmentId === null}
            onClick={() => onSelectEnvironment(null)}
            className={
              selectedEnvironmentId === null
                ? "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-foreground/25 bg-secondary px-2.5 text-xs font-medium text-foreground outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                : "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-background px-2.5 text-xs font-medium text-muted-foreground outline-hidden transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            }
          >
            <span>
              <T>All</T>
            </span>
            <span className="text-2xs tabular-nums text-muted-foreground">{machines.length}</span>
          </button>
        ) : null}

        {machines.map((machine) => {
          const isSelected = selectedEnvironmentId === machine.environment.environmentId;
          const isConnected = machine.environment.connection.phase === "connected";
          const isStrained = isConnected && hasSeverePressure(machine.pressure);
          const canFilter = machines.length > 1;
          const handleClick = () => {
            if (!canFilter) return;
            onSelectEnvironment(isSelected ? null : machine.environment.environmentId);
          };

          return (
            <button
              key={machine.environment.environmentId}
              type="button"
              disabled={!canFilter}
              aria-pressed={canFilter ? isSelected : undefined}
              onClick={handleClick}
              className={
                isSelected
                  ? "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-foreground/25 bg-secondary px-2.5 text-xs font-medium text-foreground outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  : canFilter
                    ? "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-background px-2.5 text-xs font-medium text-muted-foreground outline-hidden transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    : "inline-flex h-7 items-center gap-1.5 rounded-full border border-border/70 bg-background px-2.5 text-xs font-medium text-foreground"
              }
            >
              <span
                className={`size-1.5 shrink-0 rounded-full ${machineStatusDotClass(machine)}`}
              />
              <EnvironmentMachineIcon
                kind={resolveEnvironmentMachineKind(machine.environment.serverConfig)}
                className="size-3 shrink-0 opacity-75"
              />
              <span className="max-w-32 truncate">{machine.environment.label}</span>
              {!isConnected ? (
                <Badge size="sm" variant="warning">
                  {machine.environment.connection.phase === "reconnecting" ? (
                    <T>Reconnecting</T>
                  ) : (
                    <T>Offline</T>
                  )}
                </Badge>
              ) : !machine.isLive ? (
                <Badge size="sm" variant="secondary">
                  <T>Syncing</T>
                </Badge>
              ) : machine.liveRunCount > 0 ? (
                <span className="text-2xs tabular-nums text-muted-foreground">
                  <T>
                    <Var>{machine.liveRunCount}</Var> live
                  </T>
                </span>
              ) : null}
              {isStrained ? (
                <Badge size="sm" variant="warning">
                  <TriangleAlertIcon />
                  <span>
                    <T>High load</T>
                  </span>
                </Badge>
              ) : null}
            </button>
          );
        })}
      </div>

      <SharedTooltipTrigger
        render={
          <Link
            to="/usage"
            className="group inline-flex h-7 items-center gap-2 rounded-full border border-border/70 bg-secondary/70 px-3 text-xs tabular-nums text-foreground outline-hidden transition-colors hover:border-border hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
        label={usageTooltip}
      >
        {usageCostUsd !== null ? (
          <span className="text-muted-foreground">
            <T>Today</T>
          </span>
        ) : null}
        <span
          className={
            usageCostUsd === null && !usageIsPending ? "text-muted-foreground" : "font-semibold"
          }
        >
          {usageIsPending && usageCostUsd === null ? (
            "..."
          ) : usageCostUsd === null ? (
            <T>Usage unavailable</T>
          ) : (
            formatUsd(usageCostUsd, locale)
          )}
        </span>
        {usageTotalTokens > 0 ? (
          <span className="text-muted-foreground">
            <T>
              <Var>{formatTokens(usageTotalTokens, locale)}</Var> tok
            </T>
          </span>
        ) : null}
        {showPartialCoverage ? (
          <span className="text-2xs text-muted-foreground">
            {gt`${plural(
              { total: usageTotalEnvironments },
              {
                one: part`${{ reporting: usageReportingCount }}/${{ total: usageTotalEnvironments }} machine`,
                other: part`${{ reporting: usageReportingCount }}/${{ total: usageTotalEnvironments }} machines`,
              },
            )}`}
          </span>
        ) : null}
        {quotaWarning ? (
          <Badge size="sm" variant="warning">
            <span>{quotaWarning.label}</span>
            <span>
              <T>
                <Var>{quotaWarning.remainingPercent}</Var>% left
              </T>
            </span>
          </Badge>
        ) : null}
        <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
      </SharedTooltipTrigger>
    </section>
  );
}
