import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { partitionThreadList } from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, Var, useGT, useLocale, useMessages } from "gt-react";
import { FolderIcon, MoonIcon, ArrowRightIcon } from "lucide-react";
import { useState } from "react";

import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { usePrimarySettings } from "../../hooks/useSettings";
import type { EnvironmentPresentation } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Dialog, DialogPopup, DialogTitle, DialogPanel } from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import type { DashboardSnapshot, DashboardQuotaBurnGuidance } from "./homeDashboard.logic";
import { AttentionBadgeLabel, PrStatusChip, RunningCard } from "./HomeDashboardRows";
import { BurnQuotaCard } from "./HomeDashboardBurnGuidance";
import {
  currentProjectSnoozes,
  memberKey,
  projectDeadline,
  projectEvening,
  updateProjectSnoozes,
  useProjectSnoozes,
  type ProjectDuration,
} from "./projectSnooze";

interface Member {
  key: string;
  name: string;
  machine: string;
  count: number;
  running: number;
  blocked: number;
  inScope: boolean;
  until: number | undefined;
}

function formatTime(ms: number, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(ms);
}

function focusEditor(node: HTMLDivElement | null) {
  if (!node) return;
  node.querySelector<HTMLElement>('[role="checkbox"], button')?.focus({ preventScroll: true });
  node.scrollIntoView({ block: "nearest" });
}

function SnoozeEditor({
  members,
  nowMs,
  save,
  close,
}: {
  members: readonly Member[];
  nowMs: number;
  save: (keys: ReadonlySet<string>, end: number) => void;
  close: () => void;
}) {
  const locale = useLocale();
  const gt = useGT();
  const [chosen, setChosen] = useState(
    () => new Set(members.filter((m) => m.inScope).map((m) => m.key)),
  );
  const [duration, setDuration] = useState<ProjectDuration>("sixty");
  // A local project snooze has one deadline across all selected machines.
  const presets = usePrimarySettings((settings) => settings.snoozePresets);
  const m = useMessages();
  const evening = projectEvening(new Date(nowMs), presets, m);
  const [custom, setCustom] = useState("");
  const selected = members.filter((m) => chosen.has(m.key));
  const end = projectDeadline(duration, nowMs, custom);
  const blocked = selected.reduce((sum, m) => sum + m.blocked, 0);
  const labels = {
    hour: gt`This hour`,
    sixty: gt`One hour`,
    today: gt`Today`,
    custom: gt`Custom…`,
  };
  const options: ProjectDuration[] = ["hour", "sixty"];
  if (evening) options.push(evening);
  options.push("today", "custom");
  const selectedOption = typeof duration === "string" ? duration : duration.snoozedUntil;
  return (
    <div
      className="space-y-3 text-xs"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className="max-h-56 space-y-1 overflow-y-auto">
        {members.map((m) => (
          <label key={m.key} className="flex items-center gap-2 py-1">
            <Checkbox
              checked={chosen.has(m.key)}
              onCheckedChange={(checked) => {
                const next = new Set(chosen);
                if (checked) next.add(m.key);
                else next.delete(m.key);
                setChosen(next);
              }}
            />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {m.name} · {m.machine}
            </span>
            <span className="text-muted-foreground">{m.count}</span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {options.map((option) => {
          const value = typeof option === "string" ? option : option.snoozedUntil;
          return (
            <Button
              key={value}
              size="xs"
              variant={selectedOption === value ? "secondary" : "ghost-muted"}
              aria-pressed={selectedOption === value}
              onClick={() => setDuration(option)}
            >
              {typeof option === "string" ? labels[option] : option.label}
            </Button>
          );
        })}
      </div>
      {duration === "custom" ? (
        <Input
          type="datetime-local"
          value={custom}
          aria-label={gt`Wake time`}
          onChange={(event) => setCustom(event.currentTarget.value)}
        />
      ) : null}
      <p>
        <T>Threads hidden</T> · {selected.reduce((sum, m) => sum + m.count, 0)} ·{" "}
        <T>Runs continuing</T> · {selected.reduce((sum, m) => sum + m.running, 0)}
      </p>
      {blocked > 0 ? (
        <p className="text-warning-foreground">
          <T>Hidden requests</T> · {blocked}
        </p>
      ) : null}
      <p className="text-muted-foreground">
        <T>Includes new threads on this device. Voice and other devices are unchanged.</T>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={selected.length === 0 || end === null}
          onClick={() => {
            const deadline = projectDeadline(duration, Date.now(), custom);
            if (deadline !== null && selected.length)
              save(new Set(selected.map((m) => m.key)), deadline);
          }}
        >
          {end === null ? (
            <T>Choose a future time</T>
          ) : (
            <T>
              Snooze until <Var>{formatTime(end, locale)}</Var>
            </T>
          )}
        </Button>
        <Button size="sm" variant="ghost" onClick={close}>
          <T>Cancel</T>
        </Button>
      </div>
    </div>
  );
}

export function DashboardProjects({
  threads,
  delegatedUnderParent,
  snapshot,
  allSnapshot,
  filter,
  live,
  environments,
  nowMs,
  nowIso,
  guidance,
}: {
  threads: readonly EnvironmentThreadShell[];
  delegatedUnderParent: ReadonlySet<string>;
  snapshot: DashboardSnapshot;
  allSnapshot: DashboardSnapshot;
  filter: EnvironmentId | null;
  live: ReadonlySet<EnvironmentId>;
  environments: readonly EnvironmentPresentation[];
  nowMs: number;
  nowIso: string;
  guidance: DashboardQuotaBurnGuidance;
}) {
  const groups = useSidebarProjectGroups();
  const locale = useLocale();
  const gt = useGT();
  const snoozes = useProjectSnoozes();
  const [edit, setEdit] = useState<{ group: string | null; before: typeof snoozes } | null>(null);
  const [undo, setUndo] = useState<{ keys: ReadonlySet<string>; end: number } | null>(null);
  const partition = partitionThreadList({ threads, delegatedUnderParent, now: nowIso });
  const machineLabels = new Map(environments.map((env) => [env.environmentId, env.label]));
  const index = new Map<string, Member>();
  const rows = groups.map((group) => {
    const members = group.memberProjectRefs.map((ref) => {
      const key = memberKey(ref);
      const m: Member = {
        key,
        name: group.displayName,
        machine: machineLabels.get(ref.environmentId) ?? ref.environmentId,
        count: 0,
        running: 0,
        blocked: 0,
        inScope: filter === null || filter === ref.environmentId,
        until: snoozes.get(key),
      };
      index.set(key, m);
      return m;
    });
    return { id: group.projectKey, title: group.displayName, members };
  });
  for (const thread of [
    ...partition.pinnedThreads,
    ...partition.activeThreads,
    ...partition.workingThreads,
  ]) {
    const member = index.get(memberKey(thread));
    if (member) member.count++;
  }
  for (const item of allSnapshot.running) {
    const member = index.get(memberKey(item.thread));
    if (member && item.countsAsLocalExecution) member.running++;
  }
  for (const item of allSnapshot.decisions) {
    const member = index.get(memberKey(item.thread));
    if (
      member &&
      (item.kind === "approval" ||
        item.kind === "input" ||
        item.kind === "guest" ||
        item.kind === "plan")
    )
      member.blocked++;
  }
  const active = rows
    .map((row) => {
      const available = row.members.filter((m) => !m.until);
      const scoped = available.filter((m) => m.inScope);
      return {
        ...row,
        available,
        scoped,
        count: scoped.reduce((total, m) => total + m.count, 0),
        running: scoped.reduce((total, m) => total + m.running, 0),
        blocked: scoped.reduce((total, m) => total + m.blocked, 0),
      };
    })
    .filter((row) => row.count || row.running || row.blocked);
  const hidden = [...index.values()].filter((m) => m.inScope && m.until);
  const localRuns = snapshot.running.filter((item) => item.countsAsLocalExecution);
  const next = [...snapshot.decisions, ...snapshot.unread].find(
    ({ thread }) => live.has(thread.environmentId) && !snoozes.has(memberKey(thread)),
  );
  const selected = next
    ? active.find((row) => row.scoped.some((m) => m.key === memberKey(next.thread)))
    : undefined;
  const close = () => setEdit(null);
  const change = (keys: ReadonlySet<string>, end: number | null, expected: typeof snoozes) => {
    const result = updateProjectSnoozes(keys, end, expected);
    if (result !== "saved") {
      toastManager.add({
        type: "error",
        title:
          result === "conflict"
            ? gt`Project settings changed. Review your selection.`
            : gt`Could not save project settings on this device.`,
      });
      if (result === "conflict" && edit) setEdit({ ...edit, before: currentProjectSnoozes() });
      return;
    }
    setUndo(end ? { keys, end } : null);
    close();
  };
  const editor = (members: Member[]) => (
    <SnoozeEditor
      members={members}
      nowMs={nowMs}
      close={close}
      save={(keys, end) => change(keys, end, edit?.before ?? snoozes)}
    />
  );
  return (
    <div className="@container space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <details className="min-w-0 grow text-xs">
          <summary className="cursor-pointer py-2 font-medium">
            <T>Active runs</T> · {localRuns.length}
            {snapshot.staleRunning.length > 0 ? (
              <span className="text-muted-foreground">
                {" "}
                · <T>Last seen</T> · {snapshot.staleRunning.length}
              </span>
            ) : null}
          </summary>
          <div className="grid gap-2 @3xl:grid-cols-2">
            {[...localRuns, ...snapshot.staleRunning].map((item) => (
              <RunningCard
                key={JSON.stringify([item.thread.environmentId, item.thread.id])}
                item={item}
                projectName={index.get(memberKey(item.thread))?.name ?? ""}
                environment={environments.find(
                  (env) => env.environmentId === item.thread.environmentId,
                )}
                showEnvironment
                nowMs={nowMs}
              />
            ))}
          </div>
        </details>
        <Button
          variant="outline"
          size="sm"
          disabled={!active.length}
          onClick={() => setEdit({ group: null, before: snoozes })}
        >
          <MoonIcon />
          <T>Snooze projects</T>
        </Button>
      </div>
      {undo && [...undo.keys].every((key) => snoozes.get(key) === undo.end) ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            <T>
              Snoozed until <Var>{formatTime(undo.end, locale)}</Var>
            </T>
          </span>
          <Button variant="ghost" size="xs" onClick={() => change(undo.keys, null, snoozes)}>
            <T>Undo</T>
          </Button>
        </div>
      ) : null}
      <div className="grid gap-7 @2xl:grid-cols-[minmax(0,1.14fr)_minmax(0,1fr)] @2xl:gap-10">
        <section className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 pb-3">
            <h2 className="text-base font-semibold">
              <T>Projects</T>
            </h2>
            <span className="text-xs text-muted-foreground">
              <T>Open threads</T> · {active.reduce((total, row) => total + row.count, 0)}
            </span>
          </div>
          {active.length === 0 ? (
            <p className="py-5 text-sm text-muted-foreground">
              <T>No visible projects in this selection.</T>
            </p>
          ) : null}
          {active.map((row) => (
            <div key={row.id} className="border-t border-border/60">
              <div className="flex items-center gap-3 py-3">
                <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 grow">
                  <h3 className="text-sm font-medium wrap-anywhere">{row.title}</h3>
                  <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                    <span>
                      <T>Threads</T> · {row.count}
                    </span>
                    <span>
                      {" "}
                      · <T>Active</T> · {row.running}
                    </span>
                    {row.blocked ? (
                      <span className="text-warning-foreground">
                        {" "}
                        · <T>Requests</T> · {row.blocked}
                      </span>
                    ) : null}
                  </div>
                </div>
                <Button
                  size="xs"
                  variant="ghost"
                  aria-expanded={edit?.group === row.id}
                  aria-label={gt`Snooze ${row.title}`}
                  onClick={() =>
                    setEdit(edit?.group === row.id ? null : { group: row.id, before: snoozes })
                  }
                >
                  <MoonIcon />
                  <T>Snooze</T>
                </Button>
              </div>
              {edit?.group === row.id ? (
                <div
                  ref={focusEditor}
                  className="mb-3 rounded-md border border-border bg-muted/30 p-3"
                >
                  {editor(row.available)}
                </div>
              ) : null}
            </div>
          ))}
          {hidden.length ? (
            <details open className="mt-3 text-xs">
              <summary className="cursor-pointer py-2 text-muted-foreground">
                <T>Snoozed projects</T> · {hidden.length}
              </summary>
              {hidden.map((m) => (
                <div
                  key={m.key}
                  className="flex items-center justify-between gap-2 border-t border-border/60 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate">
                      {m.name} · {m.machine}
                    </p>
                    <p className="text-muted-foreground">
                      {m.until ? formatTime(m.until, locale) : null}
                    </p>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => change(new Set([m.key]), null, snoozes)}
                  >
                    <T>Restore now</T>
                  </Button>
                </div>
              ))}
            </details>
          ) : null}
        </section>
        <section className="min-w-0">
          <h2 className="pb-3 text-base font-semibold">
            <T>Quota pacing</T>
          </h2>
          {guidance.items.length ? (
            guidance.items.map((item) => (
              <BurnQuotaCard key={item.id} item={item} nowMs={nowMs} compact />
            ))
          ) : (
            <p className="text-sm text-muted-foreground">
              <T>No current quota data for this selection.</T>
            </p>
          )}
        </section>
      </div>
      {next ? (
        <section className="space-y-3 border-t border-border/60 pt-5">
          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <span className="font-medium text-warning-foreground">
              <AttentionBadgeLabel kind={next.kind} />
            </span>
            <span className="text-muted-foreground">
              {selected?.title} · {machineLabels.get(next.thread.environmentId)}
            </span>
          </div>
          <h2 className="text-2xl font-semibold tracking-tight wrap-anywhere @3xl:text-3xl">
            {next.thread.title}
          </h2>
          {next.reasonText ? (
            <p className="line-clamp-3 text-sm wrap-anywhere text-muted-foreground">
              {next.reasonText}
            </p>
          ) : null}
          {next.prSummary ? <PrStatusChip pr={next.prSummary} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(
                    scopeThreadRef(next.thread.environmentId, next.thread.id),
                  )}
                />
              }
            >
              <T>Open thread</T>
              <ArrowRightIcon />
            </Button>
            {selected ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEdit({ group: selected.id, before: snoozes })}
              >
                <T>
                  Snooze <Var>{selected.title}</Var>
                </T>
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}
      <Dialog
        open={edit?.group === null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogPopup>
          <DialogTitle>
            <T>Snooze projects</T>
          </DialogTitle>
          <DialogPanel>
            {edit?.group === null ? editor(active.flatMap((row) => row.available)) : null}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
