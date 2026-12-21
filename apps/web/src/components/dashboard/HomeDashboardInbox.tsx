import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Link } from "@tanstack/react-router";
import { T, Var, useGT, useMessages } from "gt-react";
import { ArrowRightIcon, CheckIcon, ClockIcon } from "lucide-react";
import { useState } from "react";
import type { EnvironmentPresentation } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { type DashboardAttentionItem, formatCompactDuration } from "./homeDashboard.logic";
import { PrStatusChip } from "./HomeDashboardRows";
import { HomeDashboardSnooze } from "./HomeDashboardSnooze";
import { SummaryRow } from "./core/ThreadSummary";
import {
  dashboardThreadKey,
  needsDashboardDecision,
  type DashboardScope,
} from "./homeDashboardWorkspace.logic";

export interface DashboardActions {
  canSettle: (thread: EnvironmentThreadShell) => boolean;
  canSnooze: (thread: EnvironmentThreadShell) => boolean;
  canTriage: (thread: EnvironmentThreadShell) => boolean;
  settle: (threads: readonly EnvironmentThreadShell[]) => Promise<void>;
  snooze: (threads: readonly EnvironmentThreadShell[], until: string) => Promise<void>;
  wake: (thread: EnvironmentThreadShell) => Promise<void>;
  keepOpen: (item: DashboardAttentionItem) => void;
}

function inboxSections(items: readonly DashboardAttentionItem[]) {
  return [
    { key: "decision", items: items.filter(needsDashboardDecision) },
    { key: "returned", items: items.filter((item) => item.kind === "woke") },
    {
      key: "failed",
      items: items.filter((item) => item.kind === "failed" || item.kind === "limited"),
    },
    { key: "finished", items: items.filter((item) => item.kind === "completed") },
  ];
}

export function HomeDashboardInbox({
  items,
  syncing,
  projects,
  environments,
  nowMs,
  actions,
  onBrowseGroup,
}: {
  items: readonly DashboardAttentionItem[];
  syncing: boolean;
  projects: ReadonlyMap<string, EnvironmentProject>;
  environments: readonly EnvironmentPresentation[];
  nowMs: number;
  actions: DashboardActions;
  onBrowseGroup: (scope: DashboardScope) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const sections = inboxSections(items);
  const settleableUnread = items
    .filter((item) => item.kind === "completed" && actions.canSettle(item.thread))
    .map((item) => item.thread);
  const current =
    items.find((item) => dashboardThreadKey(item.thread) === selectedKey) ??
    sections.find((section) => section.items.length)?.items[0];
  const titles: Record<string, string> = {
    decision: gt`Needs decision`,
    returned: gt`Back from snooze`,
    failed: gt`Failed`,
    finished: gt`Unread`,
  };
  const environment = environments.find(
    (entry) => entry.environmentId === current?.thread.environmentId,
  );
  const project = current
    ? projects.get(`${current.thread.environmentId}:${current.thread.projectId}`)
    : null;
  return (
    <section
      aria-label={gt`Inbox`}
      className="grid min-h-80 overflow-hidden rounded-xl border border-border/70 bg-card/40 lg:grid-cols-[minmax(16rem,.85fr)_minmax(0,1.3fr)]"
    >
      <div className="border-b border-border/60 p-3 lg:border-r lg:border-b-0">
        <h2 className="px-2 pt-1 pb-3 text-sm font-semibold">
          <T>Inbox</T>
        </h2>
        {sections.map((section) =>
          section.items.length > 0 ? (
            <div key={section.key} className="mb-4">
              <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2">
                <h3 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  {titles[section.key]}
                  <Badge size="sm" variant="secondary">
                    {section.items.length}
                  </Badge>
                </h3>
                {section.key === "finished" && settleableUnread.length > 0 ? (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    onClick={() => void actions.settle(settleableUnread)}
                  >
                    {settleableUnread.length < section.items.length ? (
                      <T>
                        Settle <Var>{settleableUnread.length}</Var> of{" "}
                        <Var>{section.items.length}</Var>
                      </T>
                    ) : (
                      <T>Settle all</T>
                    )}
                  </Button>
                ) : null}
              </div>
              {section.items.map((item) => (
                <SummaryRow key={dashboardThreadKey(item.thread)} thread={item.thread}>
                  <button
                    type="button"
                    aria-pressed={item === current}
                    onClick={() => setSelectedKey(dashboardThreadKey(item.thread))}
                    className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-accent/70"
                  >
                    {item.kind === "woke" ? (
                      <ClockIcon className="size-4 shrink-0 text-info-foreground" />
                    ) : (
                      <span
                        className={
                          section.key === "failed"
                            ? "size-2 shrink-0 rounded-full bg-destructive"
                            : "size-2 shrink-0 rounded-full bg-primary"
                        }
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="min-w-0 truncate text-sm font-medium">
                          {item.thread.title}
                        </span>
                        {item.isNew ? (
                          <Badge size="sm" variant="default">
                            <T>New</T>
                          </Badge>
                        ) : null}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {
                          projects.get(`${item.thread.environmentId}:${item.thread.projectId}`)
                            ?.title
                        }{" "}
                        · {item.thread.group?.name ?? gt`Ungrouped`}
                        {environments.length > 1
                          ? ` · ${environments.find((entry) => entry.environmentId === item.thread.environmentId)?.label ?? item.thread.environmentId}`
                          : null}
                        {item.thread.branch ? ` · ${item.thread.branch}` : null}
                      </span>
                      {item.reasonText || item.prSummary ? (
                        <span className="mt-1 flex items-center gap-1.5 text-xs">
                          {item.prSummary ? <PrStatusChip pr={item.prSummary} /> : null}
                          {item.reasonText ? (
                            <span
                              className={
                                item.isErrorReason
                                  ? "truncate text-destructive-foreground"
                                  : "truncate text-muted-foreground"
                              }
                            >
                              {item.reasonText}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatCompactDuration(item.activityAt, nowMs, m)}
                    </span>
                  </button>
                </SummaryRow>
              ))}
            </div>
          ) : null,
        )}
        {items.length === 0 ? (
          <p className="px-2 py-8 text-sm text-muted-foreground">
            {syncing ? <T>Still syncing machines</T> : <T>All caught up</T>}
          </p>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col items-start gap-5 p-6 lg:p-8">
        {current ? (
          <>
            <Badge
              variant={
                needsDashboardDecision(current)
                  ? "warning"
                  : current.isErrorReason
                    ? "error"
                    : "info"
              }
            >
              {current.kind === "woke"
                ? gt`Reminder`
                : current.kind === "completed"
                  ? gt`Ready to review`
                  : current.kind === "limited"
                    ? gt`Rate limit`
                    : current.kind === "failed"
                      ? gt`Failed`
                      : current.kind === "approval"
                        ? gt`Approval`
                        : current.kind === "plan"
                          ? gt`Plan ready`
                          : current.kind === "guest"
                            ? gt`Guest`
                            : gt`Question`}
            </Badge>
            <div className="min-w-0">
              <h3 className="text-xl font-semibold tracking-tight text-balance">
                {current.thread.title}
              </h3>
              <p className="mt-2 text-xs text-muted-foreground">
                {project?.title} › {current.thread.title}
              </p>
            </div>
            <p className="max-w-prose whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
              {current.kind === "woke"
                ? gt`Your reminder ended. Keep this thread open, snooze it again, or settle it.`
                : (current.reasonText ??
                  (needsDashboardDecision(current)
                    ? gt`Open the thread to review and respond to the original request.`
                    : gt`The result is ready to review in the original thread.`))}
            </p>
            <dl className="grid w-full grid-cols-[auto_1fr] gap-x-6 gap-y-3 rounded-lg border border-border/60 p-4 text-xs">
              <dt className="text-muted-foreground">
                <T>Group</T>
              </dt>
              <dd>{current.thread.group?.name ?? gt`Ungrouped`}</dd>
              <dt className="text-muted-foreground">
                <T>Machine</T>
              </dt>
              <dd>{environment?.label ?? current.thread.environmentId}</dd>
              {current.thread.branch ? (
                <>
                  <dt className="text-muted-foreground">
                    <T>Branch</T>
                  </dt>
                  <dd className="break-all font-mono">{current.thread.branch}</dd>
                </>
              ) : null}
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              {current.kind === "woke" ? (
                <Button size="sm" onClick={() => actions.keepOpen(current)}>
                  <T>Keep open</T>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant={current.kind === "woke" ? "outline" : "default"}
                render={
                  <Link
                    to="/$environmentId/$threadId"
                    params={buildThreadRouteParams(
                      scopeThreadRef(current.thread.environmentId, current.thread.id),
                    )}
                  />
                }
              >
                {needsDashboardDecision(current) ? <T>Review request</T> : <T>Open thread</T>}
                <ArrowRightIcon />
              </Button>
              <HomeDashboardSnooze
                threads={[current.thread]}
                disabled={!actions.canSnooze(current.thread)}
                onSnooze={actions.snooze}
              />
              {actions.canSettle(current.thread) ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => void actions.settle([current.thread])}
                >
                  <CheckIcon />
                  <T>Settle</T>
                </Button>
              ) : null}
            </div>
            {current.prSummary ? (
              <a
                href={current.prSummary.url}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-primary underline underline-offset-4"
              >
                <PrStatusChip pr={current.prSummary} />
              </a>
            ) : null}
            <div className="mt-auto pt-3">
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() =>
                  onBrowseGroup({
                    dimension: "group",
                    key: current.thread.group?.id ?? "ungrouped",
                    name: current.thread.group?.name ?? gt`Ungrouped`,
                  })
                }
              >
                <T>View group</T>
                <ArrowRightIcon />
              </Button>
            </div>
          </>
        ) : (
          <p className="py-8 text-sm text-muted-foreground">
            {syncing ? <T>Syncing machines…</T> : <T>There are no requests or reminders here.</T>}
          </p>
        )}
      </div>
    </section>
  );
}
