import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { partitionThreadList } from "@t3tools/client-runtime/state/thread-list";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { canSnooze, threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { Plural, T, Var, part, plural, useGT } from "gt-react";
import { useState } from "react";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { readLocalApi } from "../../localApi";
import { useMarkThreadVisited, useThreadActions } from "../../hooks/useThreadActions";
import { readEnvironmentThreadGroupsEnabled, readThreadShell } from "../../state/entities";
import type { EnvironmentPresentation } from "../../state/environments";
import { readEnvironmentScope } from "../../state/session";
import { threadTriagePermitted } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { toastManager } from "../ui/toast";
import type { DashboardAttentionItem, DashboardSnapshot } from "./homeDashboard.logic";
import { HomeDashboardInbox, type DashboardActions } from "./HomeDashboardInbox";
import { RunningCard } from "./HomeDashboardRows";
import { memberKey } from "./projectSnooze";
import { useSnoozedMembers } from "./useProjectRules";
import { HomeDashboardSuggestions, useDashboardSuggestions } from "./HomeDashboardSuggestions";
import { HomeDashboardThreads } from "./HomeDashboardThreads";
import {
  dashboardThreadKey,
  inDashboardScope,
  needsDashboardDecision,
  type DashboardScope,
} from "./homeDashboardWorkspace.logic";

export function HomeDashboardWorkspace({
  threads,
  projects,
  environments,
  delegatedUnderParent,
  supportedEnvironments,
  environmentFilter,
  snapshot,
  syncing,
  nowIso,
  nowMs,
}: {
  threads: readonly EnvironmentThreadShell[];
  projects: ReadonlyMap<string, EnvironmentProject>;
  environments: readonly EnvironmentPresentation[];
  delegatedUnderParent: ReadonlySet<string>;
  supportedEnvironments: ReadonlyMap<EnvironmentId, unknown>;
  environmentFilter: EnvironmentId | null;
  snapshot: DashboardSnapshot;
  syncing: boolean;
  nowIso: string;
  nowMs: number;
}) {
  const gt = useGT();
  const [view, setView] = useState<"inbox" | "threads" | "suggestions">("threads");
  const [scope, setScope] = useState<DashboardScope | null>(null);
  const [focus, setFocus] = useState<DashboardScope | null>(null);
  const [busy, setBusy] = useState(false);
  const { settleThread, snoozeThread, unsnoozeThread } = useThreadActions();
  const acknowledge = useMarkThreadVisited();
  const partition = partitionThreadList({
    threads,
    now: nowIso,
    delegatedUnderParent,
  });
  const allOpen = [
    ...partition.pinnedThreads,
    ...partition.activeThreads,
    ...partition.workingThreads,
    ...partition.snoozedThreads,
  ];
  const machineOpen = allOpen.filter(
    (thread) => !environmentFilter || thread.environmentId === environmentFilter,
  );
  const focusedOpen = machineOpen.filter((thread) => inDashboardScope(thread, focus));
  const projectSnoozes = useSnoozedMembers();
  const allAttention = [...snapshot.decisions, ...snapshot.unread].filter(
    ({ thread }) => !projectSnoozes.has(memberKey(thread)),
  );
  const attention = new Map(allAttention.map((item) => [dashboardThreadKey(item.thread), item]));
  const focusedAttention = allAttention.filter((item) => inDashboardScope(item.thread, focus));
  const proposals = useDashboardSuggestions(
    machineOpen.filter((thread) => !projectSnoozes.has(memberKey(thread))),
  );
  const canTriage = (thread: EnvironmentThreadShell) =>
    !busy &&
    threadTriagePermitted(thread.environmentId) &&
    supportedEnvironments.has(thread.environmentId);
  const canSettleThread = (thread: EnvironmentThreadShell) =>
    canTriage(thread) &&
    !isThreadWorking(thread) &&
    !needsDashboardDecision(attention.get(dashboardThreadKey(thread))) &&
    !thread.hasPendingApprovals &&
    !thread.hasPendingUserInput &&
    !(thread.interactionMode === "plan" && thread.hasActionableProposedPlan) &&
    thread.pendingSubagentRequest == null &&
    (thread.pendingGuestMessageCount ?? 0) === 0;
  const canSnoozeThread = (thread: EnvironmentThreadShell) =>
    canTriage(thread) && canSnooze(thread, { now: nowIso });
  const canGroup = (targets: readonly EnvironmentThreadShell[]) =>
    !busy &&
    targets.length > 0 &&
    targets.every(
      (thread) =>
        readEnvironmentThreadGroupsEnabled(thread.environmentId) &&
        readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
    );
  const run = async (
    targets: readonly EnvironmentThreadShell[],
    action: "settle" | "snooze" | "wake",
    until?: string,
  ) => {
    if (busy || !targets.length) return;
    if (action === "settle" && targets.length > 1) {
      const api = readLocalApi();
      if (!api) return;
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(
          gt`${plural(
            { count: targets.length },
            {
              one: part`Settle ${{ count: targets.length }} selected thread? You can undo each settled thread using its notice.`,
              other: part`Settle ${{ count: targets.length }} selected threads? You can undo each settled thread using its notice.`,
            },
          )}`,
        ),
      );
      if (confirmed._tag !== "Success" || !confirmed.value) return;
    }
    const current = targets.flatMap((thread) => {
      const shell = readThreadShell(scopeThreadRef(thread.environmentId, thread.id));
      return shell && shell.archivedAt === null ? [shell] : [];
    });
    if (
      current.length !== targets.length ||
      !current.every(
        action === "settle" ? canSettleThread : action === "snooze" ? canSnoozeThread : canTriage,
      )
    ) {
      toastManager.add({
        type: "warning",
        title: gt`These threads changed. Review the selection and try again.`,
      });
      return;
    }
    setBusy(true);
    const results = await Promise.all(
      current.map((thread) => {
        const ref = scopeThreadRef(thread.environmentId, thread.id);
        return action === "settle"
          ? settleThread(ref)
          : action === "wake"
            ? unsnoozeThread(ref)
            : snoozeThread(ref, until!);
      }),
    );
    setBusy(false);
    if (results.some((result) => result._tag === "Failure"))
      toastManager.add({
        type: "error",
        title: gt`Some threads could not be updated`,
        description: gt`Check the connection and try again.`,
      });
  };
  const actions: DashboardActions = {
    canTriage,
    canSettle: canSettleThread,
    canSnooze: canSnoozeThread,
    settle: (targets) => run(targets, "settle"),
    snooze: (targets, until) => run(targets, "snooze", until),
    wake: (thread) => run([thread], "wake"),
    keepOpen: (item: DashboardAttentionItem) => {
      const wokeAt = threadWokeAt(item.thread, { now: nowIso });
      if (wokeAt && !needsDashboardDecision(item))
        acknowledge(scopeThreadRef(item.thread.environmentId, item.thread.id), wokeAt);
    },
  };
  const outsideRequests = allAttention.filter(
    (item) => needsDashboardDecision(item) && !inDashboardScope(item.thread, focus),
  ).length;
  const disabledGroupMachines = environments.filter(
    (environment) =>
      supportedEnvironments.has(environment.environmentId) &&
      !readEnvironmentThreadGroupsEnabled(environment.environmentId),
  );
  const renderRun = (item: DashboardSnapshot["running"][number]) => (
    <RunningCard
      key={dashboardThreadKey(item.thread)}
      item={item}
      projectName={
        projects.get(`${item.thread.environmentId}:${item.thread.projectId}`)?.title ?? ""
      }
      environment={environments.find(
        (environment) => environment.environmentId === item.thread.environmentId,
      )}
      showEnvironment={environments.length > 1 && environmentFilter === null}
      nowMs={nowMs}
    />
  );
  return (
    <div className="flex flex-col gap-4">
      {snapshot.running.length > 0 || snapshot.staleRunning.length > 0 ? (
        <details open className="rounded-xl border border-border/60 px-4 py-3">
          <summary className="cursor-pointer text-xs font-medium">
            <T>Running now</T> · {snapshot.running.length}
            {snapshot.running.length > 1 ? (
              <span className="text-muted-foreground">
                {" "}
                · <T>Oldest first</T>
              </span>
            ) : null}
            {snapshot.staleRunning.length ? (
              <span className="text-muted-foreground">
                {" "}
                · <T>Last seen</T> · {snapshot.staleRunning.length}
              </span>
            ) : null}
          </summary>
          <div className="mt-3 grid max-h-60 gap-2 overflow-y-auto md:grid-cols-2">
            {snapshot.running.map(renderRun)}
            {snapshot.staleRunning.length ? (
              <>
                <h3 className="col-span-full text-xs font-medium text-muted-foreground">
                  <T>Last seen</T>
                </h3>
                {snapshot.staleRunning.map(renderRun)}
              </>
            ) : null}
          </div>
        </details>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1">
          <Button
            size="sm"
            variant={view === "inbox" ? "secondary" : "ghost-muted"}
            onClick={() => setView("inbox")}
          >
            <T>Inbox</T>
            <Badge
              size="sm"
              variant={focusedAttention.some(needsDashboardDecision) ? "warning" : "secondary"}
            >
              {focusedAttention.length}
            </Badge>
          </Button>
          <Button
            size="sm"
            variant={view !== "inbox" ? "secondary" : "ghost-muted"}
            onClick={() => setView("threads")}
          >
            <T>Open threads</T>
            <Badge size="sm" variant="secondary">
              {focusedOpen.length}
            </Badge>
          </Button>
        </div>
        <span className="text-xs text-muted-foreground">
          {syncing ? <T>Syncing machines…</T> : <T>Across your connected machines</T>}
        </span>
      </div>
      {focus ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 px-4 py-2 text-xs">
          <span>
            <T>
              Focused on{" "}
              <strong>
                <Var>{focus.name}</Var>
              </strong>{" "}
              · <Var>{focusedOpen.length}</Var> / <Var>{machineOpen.length}</Var> open ·{" "}
              <Plural
                n={outsideRequests}
                one={
                  <>
                    <Var>{outsideRequests}</Var> request outside focus
                  </>
                }
              >
                <Var>{outsideRequests}</Var> requests outside focus
              </Plural>
            </T>
          </span>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              setFocus(null);
              setScope(null);
            }}
          >
            <T>Exit focus</T>
          </Button>
        </div>
      ) : null}
      {view !== "inbox" && disabledGroupMachines.length > 0 ? (
        <details className="rounded-lg border border-border/60 px-4 py-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            <T>Thread groups are off on some machines</T>
          </summary>
          <p className="mt-3 max-w-prose">
            <T>
              Enable Thread groups in Labs for each machine you want to organize. Its agents can
              also read and change groups. You choose whether to enable it.
            </T>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {disabledGroupMachines.map((environment) => (
              <Button
                key={environment.environmentId}
                size="xs"
                variant="outline"
                render={
                  <Link
                    to="/settings/labs"
                    search={{ machine: environment.environmentId }}
                    hash="thread-groups"
                  />
                }
              >
                {environment.label} · <T>Open Labs</T>
              </Button>
            ))}
          </div>
        </details>
      ) : null}
      {view === "inbox" ? (
        <HomeDashboardInbox
          items={focusedAttention}
          syncing={syncing}
          projects={projects}
          environments={environments}
          nowMs={nowMs}
          actions={actions}
          onBrowseGroup={(next) => {
            setScope(next);
            setView("threads");
          }}
        />
      ) : view === "suggestions" ? (
        <HomeDashboardSuggestions
          suggestions={proposals.suggestions}
          threads={allOpen}
          canGroup={canGroup}
          onDismiss={proposals.dismiss}
          onExclude={proposals.exclude}
          onBack={() => setView("threads")}
          environments={environments}
          onReset={proposals.reset}
        />
      ) : (
        <HomeDashboardThreads
          threads={focusedOpen}
          allThreads={threads}
          projects={projects}
          environments={environments}
          attention={attention}
          nowIso={nowIso}
          actions={actions}
          scope={scope}
          onScope={setScope}
          onFocus={(next) => {
            setFocus(next);
            setScope(null);
          }}
          canGroup={canGroup}
          onSuggestions={() => setView("suggestions")}
          suggestionCount={proposals.suggestions.length}
          onExclude={proposals.exclude}
        />
      )}
    </div>
  );
}
