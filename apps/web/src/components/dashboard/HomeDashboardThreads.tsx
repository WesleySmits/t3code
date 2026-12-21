import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { Link } from "@tanstack/react-router";
import { T, Var, part, plural, useGT, useLocale, useMessages } from "gt-react";
import { ArrowRightIcon, CheckIcon, EllipsisIcon, PinIcon, LightbulbIcon } from "lucide-react";
import { useState } from "react";
import { useClientSettings } from "../../hooks/useSettings";
import type { EnvironmentPresentation } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { openThreadGroupDialog } from "../ThreadGroupDialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import type { DashboardAttentionItem } from "./homeDashboard.logic";
import { formatCompactDuration } from "./homeDashboard.logic";
import type { DashboardActions } from "./HomeDashboardInbox";
import { HomeDashboardSnooze } from "./HomeDashboardSnooze";
import { SummaryRow } from "./core/ThreadSummary";
import { snoozeWakeLabel } from "../Sidebar.snooze";
import {
  DASHBOARD_THREAD_FILTERS,
  dashboardScopeKey,
  dashboardThreadKey,
  dashboardThreadStatus,
  inDashboardScope,
  matchesDashboardFilter,
  type DashboardScope,
  type DashboardThreadFilter,
} from "./homeDashboardWorkspace.logic";

export function HomeDashboardThreads({
  threads,
  allThreads,
  projects,
  environments,
  attention,
  nowIso,
  actions,
  scope,
  onScope,
  onFocus,
  canGroup,
  onSuggestions,
  suggestionCount,
  onExclude,
}: {
  threads: readonly EnvironmentThreadShell[];
  allThreads: readonly EnvironmentThreadShell[];
  projects: ReadonlyMap<string, EnvironmentProject>;
  environments: readonly EnvironmentPresentation[];
  attention: ReadonlyMap<string, DashboardAttentionItem>;
  nowIso: string;
  actions: DashboardActions;
  scope: DashboardScope | null;
  onScope: (scope: DashboardScope | null) => void;
  onFocus: (scope: DashboardScope) => void;
  canGroup: (threads: readonly EnvironmentThreadShell[]) => boolean;
  onSuggestions: () => void;
  suggestionCount: number;
  onExclude: (keys: readonly string[]) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const filterLabels: Record<DashboardThreadFilter, string> = {
    all: gt`All`,
    needsYou: gt`Needs you`,
    running: gt`Running`,
    returned: gt`Returned`,
    snoozed: gt`Snoozed`,
    quiet: gt`Quiet 3d+`,
    pinned: gt`Pinned`,
  };
  const [dimension, setDimension] = useState<DashboardScope["dimension"]>(
    scope?.dimension ?? "group",
  );
  const [filter, setFilter] = useState<DashboardThreadFilter>("all");
  const [query, setQuery] = useState("");
  const [machine, setMachine] = useState<string | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const environmentNames = new Map(environments.map((entry) => [entry.environmentId, entry.label]));
  const rail = [
    ...new Map(
      threads.map((thread) => {
        const key = dashboardScopeKey(thread, dimension);
        const name =
          dimension === "group"
            ? (thread.group?.name ?? gt`Ungrouped`)
            : (projects.get(`${thread.environmentId}:${thread.projectId}`)?.title ??
              gt`No project`);
        return [key, { key, name, dimension }];
      }),
    ).values(),
  ].toSorted(
    (a, b) =>
      Number(a.key === "ungrouped") - Number(b.key === "ungrouped") ||
      a.name.localeCompare(b.name, locale),
  );
  const subset = threads.filter((thread) => inDashboardScope(thread, scope));
  const normalizedQuery = query.toLocaleLowerCase(locale);
  const visible = subset.filter(
    (thread) =>
      matchesDashboardFilter(thread, attention.get(dashboardThreadKey(thread)), filter, nowIso) &&
      (!machine || machine === thread.environmentId) &&
      [
        thread.title,
        thread.group?.name,
        projects.get(`${thread.environmentId}:${thread.projectId}`)?.title,
        environmentNames.get(thread.environmentId),
      ]
        .join(" ")
        .toLocaleLowerCase(locale)
        .includes(normalizedQuery),
  );
  const selected = visible.filter((thread) => selection.has(dashboardThreadKey(thread)));
  const projectCount = new Set(
    subset.map((thread) => `${thread.environmentId}:${thread.projectId}`),
  ).size;
  const quietCount = threads.filter((thread) =>
    matchesDashboardFilter(thread, attention.get(dashboardThreadKey(thread)), "quiet", nowIso),
  ).length;
  const ungroupedCount = threads.filter((thread) => !thread.group).length;
  const awakeCount = subset.filter((thread) => !effectiveSnoozed(thread, { now: nowIso })).length;
  const snoozedCount = subset.filter((thread) => effectiveSnoozed(thread, { now: nowIso })).length;
  const reset = () => {
    setFilter("all");
    setQuery("");
    setMachine(null);
    setSelection(new Set());
  };
  const groups = [
    ...new Map(
      allThreads.flatMap((thread) =>
        thread.group ? [[thread.group.id, thread.group] as const] : [],
      ),
    ).values(),
  ];
  return (
    <section className="grid overflow-hidden rounded-xl border border-border/70 bg-card/40 xl:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="flex flex-col gap-3 border-b border-border/60 p-3 xl:border-r xl:border-b-0">
        <div className="flex gap-1">
          {(["group", "project"] as const).map((value) => (
            <Button
              key={value}
              size="xs"
              variant={dimension === value ? "secondary" : "ghost-muted"}
              onClick={() => {
                setDimension(value);
                onScope(null);
                reset();
              }}
            >
              {value === "group" ? <T>Groups</T> : <T>Projects</T>}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          <Button size="xs" variant="ghost-muted" onClick={onSuggestions}>
            <LightbulbIcon />
            <T>Suggestions</T>
            <Badge size="sm" variant="info">
              {suggestionCount}
            </Badge>
          </Button>
          <Menu>
            <MenuTrigger
              render={
                <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Manage groups`} />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="start">
              {groups.length ? (
                groups.map((group) => {
                  const members = allThreads.filter((thread) => thread.group?.id === group.id);
                  return (
                    <MenuItem
                      key={group.id}
                      disabled={!canGroup(members)}
                      onClick={() =>
                        openThreadGroupDialog({ kind: "rename", group, threads: members })
                      }
                    >
                      {group.name}
                    </MenuItem>
                  );
                })
              ) : (
                <MenuItem disabled>
                  <T>No groups yet</T>
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
        </div>
        <nav
          aria-label={gt`Browse threads`}
          className="flex max-h-80 flex-col gap-1 overflow-y-auto xl:max-h-none"
        >
          {[null, ...rail].map((entry) => {
            const members = threads.filter((thread) => inDashboardScope(thread, entry));
            const needs = members.filter((thread) =>
              matchesDashboardFilter(
                thread,
                attention.get(dashboardThreadKey(thread)),
                "needsYou",
                nowIso,
              ),
            ).length;
            return (
              <button
                key={entry?.key ?? "all"}
                type="button"
                aria-pressed={scope?.key === entry?.key || (!scope && !entry)}
                onClick={() => {
                  onScope(entry);
                  reset();
                }}
                className="flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-accent/70"
              >
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium">
                    {entry?.name ?? gt`All threads`}
                  </span>
                  <span className="block truncate text-2xs text-muted-foreground">
                    {needs
                      ? gt`${plural(
                          { count: needs },
                          {
                            one: part`${{ count: needs }} needs you`,
                            other: part`${{ count: needs }} need you`,
                          },
                        )}`
                      : gt`No requests`}
                  </span>
                </span>
                <Badge size="sm" variant="secondary">
                  {members.length}
                </Badge>
              </button>
            );
          })}
        </nav>
        <div className="mt-auto border-t border-border/60 px-2 pt-3 text-xs text-muted-foreground">
          <p>
            {gt`${plural(
              { count: quietCount },
              {
                one: part`${{ count: quietCount }} quiet for 3+ days`,
                other: part`${{ count: quietCount }} quiet for 3+ days`,
              },
            )}`}
          </p>
          <p className="mt-1">
            {gt`${plural(
              { count: ungroupedCount },
              {
                one: part`${{ count: ungroupedCount }} ungrouped`,
                other: part`${{ count: ungroupedCount }} ungrouped`,
              },
            )}`}
          </p>
          <div className="mt-2">
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => {
                onScope(null);
                reset();
                setFilter("quiet");
              }}
            >
              <T>Review quiet threads</T>
              <ArrowRightIcon />
            </Button>
          </div>
        </div>
      </aside>
      <div className="min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-3 p-5">
          <div>
            <h2 className="text-base font-semibold">
              {scope?.name ?? gt`All open threads`}{" "}
              <span className="ml-1 text-muted-foreground">{subset.length}</span>
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {gt`${{ awake: awakeCount }} awake · ${{ snoozed: snoozedCount }} snoozed · ${plural(
                { count: projectCount },
                {
                  one: part`${{ count: projectCount }} project`,
                  other: part`${{ count: projectCount }} projects`,
                },
              )}`}
            </p>
          </div>
          <div className="flex gap-1">
            {scope ? (
              <Button size="xs" variant="outline" onClick={() => onFocus(scope)}>
                <T>Focus here</T>
                <ArrowRightIcon />
              </Button>
            ) : null}
            {scope?.dimension === "group" && scope.key !== "ungrouped" ? (
              <GroupControls
                groupId={scope.key}
                threads={allThreads}
                canGroup={canGroup}
                onExclude={onExclude}
              />
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-1 border-y border-border/60 px-4 py-3">
          {DASHBOARD_THREAD_FILTERS.map((value) => (
            <Button
              key={value}
              size="xs"
              variant={filter === value ? "secondary" : "ghost-muted"}
              onClick={() => {
                setFilter(value);
                setSelection(new Set());
              }}
            >
              {filterLabels[value]}
              <Badge size="sm" variant="secondary">
                {
                  subset.filter((thread) =>
                    matchesDashboardFilter(
                      thread,
                      attention.get(dashboardThreadKey(thread)),
                      value,
                      nowIso,
                    ),
                  ).length
                }
              </Badge>
            </Button>
          ))}
        </div>
        <div className="flex gap-2 p-4">
          <div className="min-w-0 flex-1">
            <Input
              type="search"
              aria-label={gt`Find threads`}
              placeholder={gt`Find threads…`}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSelection(new Set());
              }}
            />
          </div>
          <Menu>
            <MenuTrigger render={<Button size="sm" variant="outline" />}>
              {environments.find((entry) => entry.environmentId === machine)?.label ??
                gt`All machines`}{" "}
              ▾
            </MenuTrigger>
            <MenuPopup>
              <MenuItem
                onClick={() => {
                  setMachine(null);
                  setSelection(new Set());
                }}
              >
                <T>All machines</T>
              </MenuItem>
              {environments.map((entry) => (
                <MenuItem
                  key={entry.environmentId}
                  onClick={() => {
                    setMachine(entry.environmentId);
                    setSelection(new Set());
                  }}
                >
                  {entry.label}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </div>
        {selected.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-y border-primary/20 bg-primary/5 px-4 py-2">
            <span className="text-xs font-medium">
              {gt`${plural(
                { count: selected.length },
                {
                  one: part`${{ count: selected.length }} selected`,
                  other: part`${{ count: selected.length }} selected`,
                },
              )}`}
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={!canGroup(selected)}
                onClick={() => openThreadGroupDialog({ kind: "add", threads: selected })}
              >
                <T>Group…</T>
              </Button>
              <HomeDashboardSnooze
                threads={selected}
                disabled={!selected.every(actions.canSnooze)}
                onSnooze={async (targets, until) => {
                  await actions.snooze(targets, until);
                  setSelection(new Set());
                }}
              />
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={!selected.every(actions.canSettle)}
                onClick={() => {
                  void actions.settle(selected);
                  setSelection(new Set());
                }}
              >
                <CheckIcon />
                <T>Settle</T>
              </Button>
              <Button size="xs" variant="ghost-muted" onClick={() => setSelection(new Set())}>
                <T>Clear</T>
              </Button>
            </div>
          </div>
        ) : null}
        <div className="overflow-x-auto">
          <div className="min-w-[34rem]">
            <div className="flex items-center gap-3 border-b border-border/60 px-4 py-2 text-2xs text-muted-foreground">
              <Checkbox
                aria-label={gt`Select visible threads`}
                checked={visible.length > 0 && selected.length === visible.length}
                indeterminate={selected.length > 0 && selected.length < visible.length}
                onCheckedChange={(checked) =>
                  setSelection(new Set(checked ? visible.map(dashboardThreadKey) : []))
                }
              />
              <span className="flex-1">
                <T>Thread</T>
              </span>
              <span className="w-24">
                <T>Status</T>
              </span>
              <span className="w-16">
                <T>Age / wake</T>
              </span>
              <span className="w-20" />
            </div>
            {visible.map((thread) => (
              <SummaryRow thread={thread} key={dashboardThreadKey(thread)}>
                <DashboardThreadRow
                  thread={thread}
                  attention={attention.get(dashboardThreadKey(thread))}
                  project={projects.get(`${thread.environmentId}:${thread.projectId}`)?.title ?? ""}
                  machine={environmentNames.get(thread.environmentId) ?? ""}
                  checked={selection.has(dashboardThreadKey(thread))}
                  onChecked={(checked) =>
                    setSelection((current) => {
                      const next = new Set(current);
                      if (checked) next.add(dashboardThreadKey(thread));
                      else next.delete(dashboardThreadKey(thread));
                      return next;
                    })
                  }
                  nowIso={nowIso}
                  actions={actions}
                />
              </SummaryRow>
            ))}
            {!visible.length ? (
              <p className="p-8 text-sm text-muted-foreground">
                <T>No threads match this view.</T>
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
          <span>
            <T>
              <Var>{visible.length}</Var> / <Var>{threads.length}</Var> open · settled hidden
            </T>
          </span>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              onScope(null);
              reset();
            }}
          >
            <T>Clear filters</T>
          </Button>
        </div>
      </div>
    </section>
  );
}

function GroupControls({
  groupId,
  threads,
  canGroup,
  onExclude,
}: {
  groupId: string;
  threads: readonly EnvironmentThreadShell[];
  canGroup: (threads: readonly EnvironmentThreadShell[]) => boolean;
  onExclude: (keys: readonly string[]) => void;
}) {
  const gt = useGT();
  const members = threads.filter((thread) => thread.group?.id === groupId);
  const group = members[0]?.group;
  if (!group) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Manage group`}
            disabled={!canGroup(members)}
          />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem
          onClick={() => openThreadGroupDialog({ kind: "rename", group, threads: members })}
        >
          <T>Rename group</T>
        </MenuItem>
        <MenuItem
          onClick={() => {
            openThreadGroupDialog({
              kind: "dissolve",
              group,
              threads: members,
              onApplied: (targets) => onExclude(targets.map(dashboardThreadKey)),
            });
          }}
        >
          <T>Dissolve group…</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function DashboardThreadRow({
  thread,
  attention,
  project,
  machine,
  checked,
  onChecked,
  nowIso,
  actions,
}: {
  thread: EnvironmentThreadShell;
  attention: DashboardAttentionItem | undefined;
  project: string;
  machine: string;
  checked: boolean;
  onChecked: (checked: boolean) => void;
  nowIso: string;
  actions: DashboardActions;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const status = dashboardThreadStatus(thread, attention, nowIso);
  const statusLabels: Record<typeof status, string> = {
    approval: gt`Approval`,
    planReady: gt`Plan ready`,
    question: gt`Question`,
    failed: gt`Failed`,
    snoozed: gt`Snoozed`,
    running: gt`Running`,
    returned: gt`Returned`,
    ready: gt`Ready`,
    idle: gt`Idle`,
  };
  const snoozed = status === "snoozed";
  return (
    <div
      className="flex items-center gap-3 border-b border-border/40 px-4 py-3 last:border-b-0 hover:bg-accent/20 data-[selected=true]:bg-primary/5"
      data-selected={checked}
    >
      <Checkbox
        aria-label={gt`Select ${{ title: thread.title }}`}
        checked={checked}
        onCheckedChange={onChecked}
      />
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id))}
        className="min-w-0 flex-1 rounded-sm outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex items-center gap-1.5 truncate text-sm font-medium">
          {thread.pinnedAt ? <PinIcon className="size-3 shrink-0 text-muted-foreground" /> : null}
          <span className="truncate">{thread.title}</span>
        </span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">
          {project} · {machine} · {thread.group?.name ?? gt`Ungrouped`}
        </span>
      </Link>
      <div className="w-24">
        <Badge
          size="sm"
          variant={
            status === "failed"
              ? "error"
              : ["approval", "question", "planReady"].includes(status)
                ? "warning"
                : status === "running"
                  ? "info"
                  : "secondary"
          }
        >
          {statusLabels[status]}
        </Badge>
      </div>
      <SharedTooltipTrigger
        render={<span className="w-16 truncate text-2xs text-muted-foreground" />}
        label={
          snoozed
            ? thread.snoozedUntil
              ? formatDateTimeTimestamp(thread.snoozedUntil, timestampFormat)
              : ""
            : formatDateTimeTimestamp(thread.updatedAt, timestampFormat)
        }
      >
        {snoozed
          ? snoozeWakeLabel(thread.snoozedUntil!, { now: nowIso }, m)
          : formatCompactDuration(thread.updatedAt, Date.parse(nowIso), m)}
      </SharedTooltipTrigger>
      <div className="w-20">
        {snoozed ? (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!actions.canTriage(thread)}
            onClick={() => void actions.wake(thread)}
          >
            <T>Wake</T>
          </Button>
        ) : (
          <HomeDashboardSnooze
            threads={[thread]}
            disabled={!actions.canSnooze(thread)}
            onSnooze={actions.snooze}
          />
        )}
      </div>
    </div>
  );
}
