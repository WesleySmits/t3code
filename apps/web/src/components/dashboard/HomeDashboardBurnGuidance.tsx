import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { Plural, T, Var, part, plural, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, FlameIcon, RotateCcwIcon } from "lucide-react";

import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { barColor } from "../usage/UsageLimits";
import {
  MAX_VISIBLE_BURN_CARDS,
  type DashboardBurnRecommendation,
  type DashboardQuotaBurnGuidance,
  type DashboardQuotaBurnItem,
} from "./homeDashboard.logic";

type BadgeVariant = "success" | "info" | "secondary" | "warning" | "error";

function recommendationVariant(item: DashboardQuotaBurnItem): BadgeVariant {
  switch (item.recommendation) {
    case "burn":
      return "success";
    case "headroom":
      return "info";
    case "on_pace":
      return "secondary";
    case "session_tight":
      return "warning";
    case "conserve":
      return item.remainingPercent <= 10 ? "error" : "warning";
  }
}

function RecommendationLabel({
  recommendation,
}: {
  readonly recommendation: DashboardBurnRecommendation;
}) {
  switch (recommendation) {
    case "burn":
      return <T>Burn now</T>;
    case "headroom":
      return <T>Headroom</T>;
    case "on_pace":
      return <T>On pace</T>;
    case "session_tight":
      return <T>Session tight</T>;
    case "conserve":
      return <T>Conserve</T>;
  }
}

function formatResetCountdown(
  resetAtMs: number | null,
  nowMs: number,
  m: ReturnType<typeof useMessages>,
): string | null {
  if (resetAtMs === null || Number.isNaN(nowMs)) return null;
  const diff = resetAtMs - nowMs;
  if (diff <= 0) return null;
  return formatDuration(diff, m);
}

const URGENT_EXPIRY_MS = 48 * 60 * 60 * 1000;

export function BurnQuotaCard({
  item,
  nowMs,
  compact = false,
}: {
  readonly item: DashboardQuotaBurnItem;
  readonly nowMs: number;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const color = barColor(item.driver);
  const resetText = formatResetCountdown(item.nextResetAtMs, nowMs, m);
  const sessionResetText = formatResetCountdown(item.sessionResetAtMs, nowMs, m);
  const creditExpiresText = formatResetCountdown(
    item.resetCredits?.nextExpiresAtMs ?? null,
    nowMs,
    m,
  );
  const creditExpiringSoon =
    item.resetCredits?.nextExpiresAtMs != null &&
    item.resetCredits.nextExpiresAtMs > nowMs &&
    item.resetCredits.nextExpiresAtMs - nowMs <= URGENT_EXPIRY_MS;
  const sessionCreditExpiresText = formatResetCountdown(
    item.sessionResetCredits?.nextExpiresAtMs ?? null,
    nowMs,
    m,
  );
  const sessionCreditExpiringSoon =
    item.sessionResetCredits?.nextExpiresAtMs != null &&
    item.sessionResetCredits.nextExpiresAtMs > nowMs &&
    item.sessionResetCredits.nextExpiresAtMs - nowMs <= URGENT_EXPIRY_MS;
  const paceTick =
    item.paceRemainingPercent !== null
      ? Math.max(2, Math.min(98, item.paceRemainingPercent))
      : null;

  const tooltipText =
    item.paceRemainingPercent !== null
      ? resetText
        ? gt`${{ remaining: item.remainingPercent }}% left, ${{ timeLeft: item.paceRemainingPercent }}% of window left (tick = even pace). Resets in ${{ resetText }}.`
        : gt`${{ remaining: item.remainingPercent }}% left, ${{ timeLeft: item.paceRemainingPercent }}% of window left (tick = even pace).`
      : resetText
        ? gt`${{ remaining: item.remainingPercent }}% left. Resets in ${{ resetText }}.`
        : gt`${{ remaining: item.remainingPercent }}% left.`;

  return (
    <Link
      to="/usage"
      className={
        compact
          ? "group flex flex-col gap-2 border-t border-border/60 py-3.5 hover:bg-accent/20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          : item.recommendation === "burn"
            ? "group flex flex-col gap-2 rounded-lg border border-success/35 bg-card/80 px-3 py-2.5 outline-hidden transition-colors hover:border-success/60 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            : "group flex flex-col gap-2 rounded-lg border border-border/70 bg-card/50 px-3 py-2.5 outline-hidden transition-colors hover:border-border hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-semibold text-foreground">{item.title}</span>
          {item.accountCount > 1 ? (
            <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
              ×{item.accountCount}
            </span>
          ) : null}
        </div>
        {compact ? (
          <span className="text-lg font-semibold tabular-nums">{item.remainingPercent}%</span>
        ) : (
          <Badge size="sm" variant={recommendationVariant(item)}>
            <RecommendationLabel recommendation={item.recommendation} />
          </Badge>
        )}
      </div>

      <SharedTooltipTrigger
        render={
          <div
            role="img"
            aria-label={tooltipText}
            className={
              compact
                ? "relative h-2.5 w-full bg-muted"
                : "relative h-2 w-full rounded-full bg-muted"
            }
          />
        }
        label={tooltipText}
      >
        {item.remainingPercent > 0 ? (
          <div
            className={
              compact ? "absolute inset-y-0 left-0" : "absolute inset-y-0 left-0 rounded-full"
            }
            style={{
              width: `${item.remainingPercent}%`,
              backgroundColor: compact
                ? item.recommendation === "conserve" || item.recommendation === "session_tight"
                  ? "var(--color-warning)"
                  : "var(--color-success)"
                : color,
            }}
          />
        ) : null}
        {compact ? (
          <svg
            aria-hidden
            className="absolute inset-0 size-full text-background"
            viewBox="0 0 400 10"
            preserveAspectRatio="none"
          >
            <path d="M0 5H400" stroke="currentColor" strokeWidth="10" strokeDasharray="2 8" />
          </svg>
        ) : null}
        {paceTick !== null ? (
          <span
            aria-hidden
            className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={{ left: `${paceTick}%` }}
          />
        ) : null}
      </SharedTooltipTrigger>

      <div className="flex items-center justify-between gap-2 text-2xs tabular-nums text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-foreground">
            {compact ? (
              <RecommendationLabel recommendation={item.recommendation} />
            ) : (
              <T>
                <Var>{item.remainingPercent}</Var>% left
              </T>
            )}
          </span>
          {item.surplusPercent !== null && (compact || Math.abs(item.surplusPercent) >= 6) ? (
            <span
              className={
                item.surplusPercent > 0 ? "text-success-foreground" : "text-warning-foreground"
              }
            >
              {gt({ context: "percentage points" })`${{
                points: `${item.surplusPercent > 0 ? "+" : ""}${item.surplusPercent}`,
              }} pp`}
            </span>
          ) : null}
        </div>

        <span className="truncate">
          {item.recommendation === "session_tight" && item.sessionRemainingPercent !== null ? (
            sessionResetText ? (
              <T>
                5h <Var>{item.sessionRemainingPercent}</Var>% · <Var>{sessionResetText}</Var>
              </T>
            ) : (
              <T>
                5h <Var>{item.sessionRemainingPercent}</Var>% left
              </T>
            )
          ) : resetText ? (
            <T>
              Resets in <Var>{resetText}</Var>
            </T>
          ) : (
            item.windowLabel
          )}
        </span>
      </div>

      {item.resetCredits || item.sessionResetCredits ? (
        <div className="flex flex-col gap-1 border-t border-border/50 pt-1.5 text-2xs tabular-nums">
          {item.resetCredits ? (
            <div
              className={
                creditExpiringSoon
                  ? "flex items-center justify-between gap-2 text-warning-foreground"
                  : "flex items-center justify-between gap-2 text-muted-foreground"
              }
            >
              <span className="inline-flex min-w-0 items-center gap-1 font-medium">
                <RotateCcwIcon className="size-3 shrink-0" />
                <span className="truncate">
                  {gt`${plural(
                    { count: item.resetCredits.availableCount },
                    {
                      one: part`${{ count: item.resetCredits.availableCount }} reset available`,
                      other: part`${{ count: item.resetCredits.availableCount }} resets available`,
                    },
                  )}`}
                </span>
              </span>
              {creditExpiresText ? (
                <span className="shrink-0">
                  <T>
                    exp. <Var>{creditExpiresText}</Var>
                  </T>
                </span>
              ) : null}
            </div>
          ) : null}
          {item.sessionResetCredits ? (
            <div
              className={
                sessionCreditExpiringSoon
                  ? "flex items-center justify-between gap-2 text-warning-foreground"
                  : "flex items-center justify-between gap-2 text-muted-foreground"
              }
            >
              <span className="inline-flex min-w-0 items-center gap-1 font-medium">
                <RotateCcwIcon className="size-3 shrink-0" />
                <span className="truncate">
                  {gt`${plural(
                    { count: item.sessionResetCredits.availableCount },
                    {
                      one: part`${{ count: item.sessionResetCredits.availableCount }} 5h reset`,
                      other: part`${{ count: item.sessionResetCredits.availableCount }} 5h resets`,
                    },
                  )}`}
                </span>
              </span>
              {sessionCreditExpiresText ? (
                <span className="shrink-0">
                  <T>
                    exp. <Var>{sessionCreditExpiresText}</Var>
                  </T>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </Link>
  );
}

export function HomeDashboardBurnGuidance({
  guidance,
  nowMs,
}: {
  readonly guidance: DashboardQuotaBurnGuidance;
  readonly nowMs: number;
}) {
  const m = useMessages();
  if (guidance.items.length === 0) return null;

  const { topPick } = guidance;
  const topResetText = topPick ? formatResetCountdown(topPick.nextResetAtMs, nowMs, m) : null;
  const topCreditExpiresText = topPick
    ? formatResetCountdown(topPick.resetCredits?.nextExpiresAtMs ?? null, nowMs, m)
    : null;

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-border/70 bg-card/40 px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <FlameIcon className="size-3.5 shrink-0 text-success-foreground" />
            <T>Quota pacing</T>
          </span>
          {topPick ? (
            <span className="text-muted-foreground">
              {topPick.resetCredits && topCreditExpiresText ? (
                <T>
                  Best headroom:{" "}
                  <strong className="font-semibold text-foreground">
                    <Var>{topPick.title}</Var>
                  </strong>{" "}
                  (<Var>{topPick.remainingPercent}</Var>% left ·{" "}
                  <Plural
                    n={topPick.resetCredits.availableCount}
                    one={
                      <>
                        <Var>{topPick.resetCredits.availableCount}</Var> reset expires in{" "}
                        <Var>{topCreditExpiresText}</Var>
                      </>
                    }
                  >
                    <Var>{topPick.resetCredits.availableCount}</Var> resets, next expires in{" "}
                    <Var>{topCreditExpiresText}</Var>
                  </Plural>
                  )
                </T>
              ) : topResetText && topPick.surplusPercent !== null && topPick.surplusPercent > 0 ? (
                <T>
                  Best headroom:{" "}
                  <strong className="font-semibold text-foreground">
                    <Var>{topPick.title}</Var>
                  </strong>{" "}
                  (<Var>{topPick.remainingPercent}</Var>% left, resets in <Var>{topResetText}</Var>,
                  +<Var>{topPick.surplusPercent}</Var>% under pace)
                </T>
              ) : (
                <T>
                  Best headroom:{" "}
                  <strong className="font-semibold text-foreground">
                    <Var>{topPick.title}</Var>
                  </strong>{" "}
                  (<Var>{topPick.remainingPercent}</Var>% left)
                </T>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">
              <T>All provider windows are on pace or tight.</T>
            </span>
          )}
        </div>

        <Link
          to="/usage"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <span>
            <T>All limits</T>
          </span>
          <ArrowUpRightIcon className="size-3" />
        </Link>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {guidance.items.slice(0, MAX_VISIBLE_BURN_CARDS).map((item) => (
          <BurnQuotaCard key={item.id} item={item} nowMs={nowMs} />
        ))}
      </div>
    </section>
  );
}
