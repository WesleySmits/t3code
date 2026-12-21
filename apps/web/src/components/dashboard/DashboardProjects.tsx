import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { partitionThreadList } from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentId } from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { Link } from "@tanstack/react-router";
import { T, Var, useGT, useLocale } from "gt-react";
import { FolderIcon, MoonIcon, ArrowRightIcon } from "lucide-react";
import { useState } from "react";

import { readCore, useCore, writeCore } from "./core/connection";
import { membersOf, matchingRules } from "./core/rules";
import { pulseChoice } from "./core/pulse";
import { SummaryRow } from "./core/ThreadSummary";
import { useEffectiveRules, useSnoozeGroups } from "./useProjectRules";
import { ProjectSnoozeEditor } from "./ProjectSnoozeEditor";
import { useClientSettings } from "../../hooks/useSettings";
import type { EnvironmentPresentation } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Dialog, DialogPopup } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import type { DashboardSnapshot, DashboardQuotaBurnGuidance } from "./homeDashboard.logic";
import { AttentionBadgeLabel, PrStatusChip, RunningCard } from "./HomeDashboardRows";
import { BurnQuotaCard } from "./HomeDashboardBurnGuidance";
import {
  currentProjectSnoozes,
  memberKey,
  projectRuleKey,
  groupDeadline,
  updateProjectSnoozes,
} from "./projectSnooze";

interface Member {
  key: string;
  name: string;
  count: number;
  running: number;
  blocked: number;
  inScope: boolean;
  until: number | undefined;
}

function totals(members: readonly Member[]) {
  return {
    count: members.reduce((total, m) => total + m.count, 0),
    running: members.reduce((total, m) => total + m.running, 0),
    blocked: members.reduce((total, m) => total + m.blocked, 0),
  };
}

function formatTime(ms: number, locale: string, timestampFormat: TimestampFormat) {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(timestampFormat === "locale" ? {} : { hour12: timestampFormat === "12-hour" }),
  }).format(ms);
}

function focusEditor(node: HTMLDivElement | null) {
  if (!node) return;
  node.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  node.scrollIntoView({ block: "nearest" });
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
  const groups = useSnoozeGroups();
  const locale = useLocale();
  const gt = useGT();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const snoozes = useEffectiveRules();
  const core = useCore();
  const revision = core.projects?.revision;
  const locked = core.busy || (core.status !== "local" && core.status !== "online");
  const [edit, setEdit] = useState<{
    group: string | null;
    before: typeof snoozes;
    revision: number | undefined;
  } | null>(null);
  const [undo, setUndo] = useState<{
    keys: ReadonlySet<string>;
    end: number;
    revision: number | undefined;
  } | null>(null);
  const partition = partitionThreadList({ threads, delegatedUnderParent, now: nowIso });
  const machineLabels = new Map(environments.map((env) => [env.environmentId, env.label]));
  const index = new Map<string, Member>();
  const rows = groups.map((group) => {
    const until = groupDeadline(group, snoozes);
    const members = group.memberProjectRefs.map((ref) => {
      const key = memberKey(ref);
      const m: Member = {
        key,
        name: group.label,
        count: 0,
        running: 0,
        blocked: 0,
        inScope: filter === null || filter === ref.environmentId,
        until,
      };
      index.set(key, m);
      return m;
    });
    return {
      id: projectRuleKey(group),
      title: group.label,
      members,
      until,
    };
  });
  const open = [
    ...partition.pinnedThreads,
    ...partition.activeThreads,
    ...partition.workingThreads,
  ];
  for (const thread of open) {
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
  const available = rows
    .filter((row) => !row.until)
    .map((row) => {
      const scoped = row.members.filter((m) => m.inScope);
      return {
        ...row,
        ...totals(scoped),
        project: { id: row.id, title: row.title, ...totals(row.members) },
      };
    })
    .filter(({ project }) => project.count || project.running || project.blocked);
  const active = available.filter((row) => row.count || row.running || row.blocked);
  const hidden = rows.filter((row) => row.until);
  const localRuns = snapshot.running.filter((item) => item.countsAsLocalExecution);
  const visible = (thread: EnvironmentThreadShell) =>
    live.has(thread.environmentId) && !index.get(memberKey(thread))?.until;
  const attention = [...snapshot.decisions, ...snapshot.unread];
  const pulse = core.overview
    ? pulseChoice(core.overview, open.filter(visible), filter)
    : undefined;
  const next = pulse
    ? {
        ...attention.find(
          (item) =>
            item.thread.environmentId === pulse.thread.environmentId &&
            item.thread.id === pulse.thread.id,
        ),
        ...pulse,
      }
    : core.status === "local"
      ? attention.find(({ thread }) => visible(thread))
      : undefined;
  const selected = next
    ? active.find((row) => row.members.some((m) => m.key === memberKey(next.thread)))
    : undefined;
  const close = () => setEdit(null);
  const change = async (
    keys: ReadonlySet<string>,
    end: number | null,
    expected: typeof snoozes,
  ) => {
    const members = membersOf(groups, keys);
    const remote =
      end !== null || !!(core.projects && matchingRules(core.projects, members).length);
    let result = locked
      ? "unavailable"
      : core.status !== "local" && remote
        ? await writeCore(members, end, edit ? edit.revision : revision)
        : updateProjectSnoozes(keys, end, expected);
    if (result === "saved" && end === null && core.status === "online" && remote) {
      const local = currentProjectSnoozes();
      const remaining = new Set([...keys].filter((k) => local.has(k)));
      if (remaining.size) result = updateProjectSnoozes(remaining, null, expected);
    }
    if (result !== "saved") {
      toastManager.add({
        type: "error",
        title:
          result === "limit"
            ? gt`Select up to 32 project members.`
            : result === "conflict"
              ? gt`Project settings changed. Review your selection.`
              : gt`Could not save project settings.`,
      });
      if (result === "conflict" && edit)
        setEdit({
          ...edit,
          before: currentProjectSnoozes(),
          revision: readCore().projects?.revision,
        });
      return;
    }
    setUndo(end ? { keys, end, revision: readCore().projects?.revision } : null);
    close();
  };
  const editor = (projects: typeof active) => (
    <ProjectSnoozeEditor
      projects={projects.map((row) => row.project)}
      bulk={edit?.group === null}
      nowMs={nowMs}
      close={close}
      pending={locked}
      save={(keys, end) => void change(keys, end, edit?.before ?? snoozes)}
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
          disabled={locked || !available.length}
          onClick={() => setEdit({ group: null, before: snoozes, revision })}
        >
          <MoonIcon />
          <T>Snooze projects</T>
        </Button>
      </div>
      {undo &&
      undo.revision === revision &&
      [...undo.keys].every((key) =>
        rows.some((row) => row.id === key && row.until === undo.end),
      ) ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            <T>
              Snoozed until <Var>{formatTime(undo.end, locale, timestampFormat)}</Var>
            </T>
          </span>
          <Button
            variant="ghost"
            size="xs"
            disabled={locked}
            onClick={() => void change(undo.keys, null, snoozes)}
          >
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
                  disabled={locked}
                  aria-expanded={edit?.group === row.id}
                  aria-label={gt`Snooze ${{ title: row.title }}`}
                  onClick={() =>
                    setEdit(
                      edit?.group === row.id ? null : { group: row.id, before: snoozes, revision },
                    )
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
                  {editor([row])}
                </div>
              ) : null}
            </div>
          ))}
          {hidden.length ? (
            <details open className="mt-3 text-xs">
              <summary className="cursor-pointer py-2 text-muted-foreground">
                <T>Snoozed projects</T> · {hidden.length}
              </summary>
              {hidden.map((row) => (
                <div
                  key={row.id}
                  className="flex items-center justify-between gap-2 border-t border-border/60 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate">{row.title}</p>
                    <p className="text-muted-foreground">
                      {row.until ? formatTime(row.until, locale, timestampFormat) : null}
                    </p>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={locked}
                    onClick={() =>
                      void change(
                        new Set([row.id, ...row.members.map((m) => m.key)]),
                        null,
                        snoozes,
                      )
                    }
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
              {pulse ? <T>Pulse</T> : next.kind ? <AttentionBadgeLabel kind={next.kind} /> : null}
            </span>
            <span className="text-muted-foreground">
              {selected?.title} · {machineLabels.get(next.thread.environmentId)}
            </span>
          </div>
          <SummaryRow thread={next.thread}>
            <h2 className="text-2xl font-semibold tracking-tight wrap-anywhere @3xl:text-3xl">
              {next.thread.title}
            </h2>
          </SummaryRow>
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
                disabled={locked}
                onClick={() => setEdit({ group: selected.id, before: snoozes, revision })}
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
        <DialogPopup className="max-w-[40rem] overflow-y-auto">
          {edit?.group === null ? editor(available) : null}
        </DialogPopup>
      </Dialog>
    </div>
  );
}
