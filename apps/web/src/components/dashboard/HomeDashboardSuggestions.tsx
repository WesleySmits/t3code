import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadGroup } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, Var, useGT, useLocale } from "gt-react";
import { useState } from "react";
import { ArrowLeftIcon, LightbulbIcon } from "lucide-react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import * as Schema from "effect/Schema";
import { randomUUID } from "../../lib/utils";
import { readThreadShell } from "../../state/entities";
import type { EnvironmentPresentation } from "../../state/environments";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useSetThreadGroups } from "../ThreadGroupDialog";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { dashboardThreadKey } from "./homeDashboardWorkspace.logic";
import {
  suggestDashboardGroups,
  type DashboardGroupSuggestion,
} from "./homeDashboardSuggestions.logic";

const StoredStrings = Schema.Array(Schema.String);
const EMPTY_STRINGS: readonly string[] = [];
const UNCHECKED_KEY = "t3code:dashboard:suggestions:unchecked";
const DASHBOARD_SUGGESTION_EXCLUSIONS_KEY = "t3code:dashboard:suggestions:excluded";

export function useDashboardSuggestions(threads: readonly EnvironmentThreadShell[]) {
  const [dismissed, setDismissed] = useLocalStorage(
    "t3code:dashboard:suggestions:dismissed",
    EMPTY_STRINGS,
    StoredStrings,
  );
  const [excluded, setExcluded] = useLocalStorage(
    DASHBOARD_SUGGESTION_EXCLUSIONS_KEY,
    EMPTY_STRINGS,
    StoredStrings,
  );
  const [, setUnchecked] = useLocalStorage(UNCHECKED_KEY, EMPTY_STRINGS, StoredStrings);
  const documents = threads
    .map((thread) => ({
      key: dashboardThreadKey(thread),
      title: thread.title,
      group: thread.group ?? null,
    }))
    .toSorted((left, right) => left.key.localeCompare(right.key));
  const signature = JSON.stringify([documents, excluded]);
  const [cache, setCache] = useState(() => ({
    signature,
    ideas: suggestDashboardGroups(documents, new Set(excluded)),
  }));
  let currentCache = cache;
  if (cache.signature !== signature) {
    currentCache = { signature, ideas: suggestDashboardGroups(documents, new Set(excluded)) };
    setCache(currentCache);
  }
  const suggestions = currentCache.ideas
    .filter((idea) => !dismissed.includes(idea.id))
    .slice(0, 12);
  return {
    suggestions,
    dismiss: (id: string) => setDismissed((current) => [...new Set([...current, id])].slice(-1000)),
    exclude: (keys: readonly string[]) =>
      setExcluded((current) => [...new Set([...current, ...keys])].slice(-3000)),
    reset: () => {
      setDismissed([]);
      setExcluded([]);
      setUnchecked([]);
    },
  };
}

export function HomeDashboardSuggestions({
  suggestions,
  threads,
  canGroup,
  onDismiss,
  onExclude,
  onBack,
  environments,
  onReset,
}: {
  suggestions: readonly DashboardGroupSuggestion[];
  threads: readonly EnvironmentThreadShell[];
  canGroup: (threads: readonly EnvironmentThreadShell[]) => boolean;
  onDismiss: (id: string) => void;
  onExclude: (keys: readonly string[]) => void;
  onBack: () => void;
  environments: readonly EnvironmentPresentation[];
  onReset: () => void;
}) {
  const gt = useGT();
  const [chosen, setChosen] = useState<string | null>(null);
  const current = suggestions.find((idea) => idea.id === chosen) ?? suggestions[0];
  return (
    <section className="overflow-hidden rounded-xl border border-border/70 bg-card/40">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 p-5">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <LightbulbIcon className="size-4 text-primary" />
            <T>Group suggestions</T>
            <span className="text-muted-foreground">{suggestions.length}</span>
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            <T>
              Local machine learning compares title terms and learns from your existing groups.
              Nothing is sent outside this app.
            </T>
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="xs" variant="ghost-muted" onClick={onReset}>
            <T>Reset dismissed suggestions</T>
          </Button>
          <Button size="sm" variant="ghost-muted" onClick={onBack}>
            <ArrowLeftIcon />
            <T>Back to threads</T>
          </Button>
        </div>
      </div>
      <div className="grid lg:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-1 border-b border-border/60 p-3 lg:border-r lg:border-b-0">
          {suggestions.map((idea) => (
            <button
              key={idea.id}
              type="button"
              aria-pressed={idea === current}
              onClick={() => setChosen(idea.id)}
              className="rounded-lg px-3 py-3 text-left outline-hidden hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-accent/70"
            >
              <span className="block text-sm font-medium">{idea.name}</span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {idea.threadKeys.length} · {idea.targetGroupId ? gt`Existing group` : gt`New group`}
              </span>
            </button>
          ))}
        </div>
        {current ? (
          <SuggestionReview
            key={current.id}
            idea={current}
            threads={threads}
            canGroup={canGroup}
            onDismiss={onDismiss}
            onExclude={onExclude}
            environments={environments}
          />
        ) : (
          <p className="p-8 text-sm text-muted-foreground">
            <T>
              No confident suggestions right now. You can group threads manually or return after
              more related work appears.
            </T>
          </p>
        )}
      </div>
    </section>
  );
}

function SuggestionReview({
  idea,
  threads,
  canGroup,
  onDismiss,
  onExclude,
  environments,
}: {
  idea: DashboardGroupSuggestion;
  threads: readonly EnvironmentThreadShell[];
  canGroup: (threads: readonly EnvironmentThreadShell[]) => boolean;
  onDismiss: (id: string) => void;
  onExclude: (keys: readonly string[]) => void;
  environments: readonly EnvironmentPresentation[];
}) {
  const gt = useGT();
  const locale = useLocale();
  const [name, setName] = useState(idea.name);
  const [targetId, setTargetId] = useState(idea.targetGroupId);
  const [unchecked, setUnchecked] = useLocalStorage(UNCHECKED_KEY, EMPTY_STRINGS, StoredStrings);
  const [busy, setBusy] = useState(false);
  const setGroups = useSetThreadGroups();
  const groups = [
    ...new Map(
      threads.flatMap((thread) => (thread.group ? [[thread.group.id, thread.group] as const] : [])),
    ).values(),
  ];
  const candidates = threads.filter(
    (thread) => !thread.group && idea.threadKeys.includes(dashboardThreadKey(thread)),
  );
  const selected = candidates.filter((thread) => !unchecked.includes(dashboardThreadKey(thread)));
  const target =
    targetId !== null
      ? groups.find((group) => group.id === targetId)
      : groups.find((group) => group.name.toLowerCase() === name.trim().toLowerCase());
  const uncheckedCandidateKeys = candidates
    .map(dashboardThreadKey)
    .filter((key) => unchecked.includes(key));
  const apply = async () => {
    if (
      busy ||
      !selected.length ||
      !canGroup(selected) ||
      (!target && (!name.trim() || name.trim().length > 80))
    )
      return;
    const current = selected.flatMap((thread) => {
      const shell = readThreadShell(scopeThreadRef(thread.environmentId, thread.id));
      return shell &&
        !shell.group &&
        shell.archivedAt === null &&
        shell.settledOverride !== "settled"
        ? [shell]
        : [];
    });
    if (!current.length || !canGroup(current)) return;
    const group: ThreadGroup = target ?? {
      id: randomUUID(),
      name: name.trim(),
    };
    setBusy(true);
    const failed = await setGroups(current.map((thread) => ({ thread, group })));
    setBusy(false);
    if (failed.length === 0) {
      onExclude(uncheckedCandidateKeys);
      onDismiss(idea.id);
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-5 p-6">
      <p className="text-xs font-medium text-primary">
        {target ? gt`Add to existing group` : gt`New group`}
      </p>
      <h3 className="text-xl font-semibold">{target?.name ?? name}</h3>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {target ? (
          <T>
            These titles have words in common with this group:{" "}
            <strong className="text-foreground">
              <Var>
                {new Intl.ListFormat(locale, { style: "narrow", type: "unit" }).format(idea.terms)}
              </Var>
            </strong>
            .
          </T>
        ) : (
          <T>
            These titles have words in common:{" "}
            <strong className="text-foreground">
              <Var>
                {new Intl.ListFormat(locale, { style: "narrow", type: "unit" }).format(idea.terms)}
              </Var>
            </strong>
            .
          </T>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-40 flex-1">
          <Input
            aria-label={gt`Group name`}
            maxLength={80}
            value={name}
            disabled={targetId !== null || busy}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Menu>
          <MenuTrigger render={<Button size="sm" variant="outline" disabled={busy} />}>
            {target?.name ?? gt`New group`} ▾
          </MenuTrigger>
          <MenuPopup>
            <MenuItem onClick={() => setTargetId(null)}>
              <T>New group</T>
            </MenuItem>
            {groups.map((group) => (
              <MenuItem key={group.id} onClick={() => setTargetId(group.id)}>
                {group.name}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      </div>
      <div className="divide-y divide-border/60 rounded-lg border border-border/60">
        {candidates.map((thread) => (
          <label
            key={dashboardThreadKey(thread)}
            className="flex cursor-pointer items-start gap-3 p-3"
          >
            <Checkbox
              checked={!unchecked.includes(dashboardThreadKey(thread))}
              disabled={busy}
              onCheckedChange={(checked) => {
                const key = dashboardThreadKey(thread);
                setUnchecked((current) =>
                  checked ? current.filter((entry) => entry !== key) : [...current, key],
                );
              }}
            />
            <span className="min-w-0">
              <span className="block text-sm">{thread.title}</span>
              <span className="text-xs text-muted-foreground">
                {environments.find(
                  (environment) => environment.environmentId === thread.environmentId,
                )?.label ?? gt`Unknown machine`}
              </span>
            </span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={
            busy ||
            !selected.length ||
            !canGroup(selected) ||
            (!target && (!name.trim() || name.trim().length > 80))
          }
          onClick={() => void apply()}
        >
          {target ? <T>Add to group</T> : <T>Create group</T>}
        </Button>
        <Button
          size="sm"
          variant="ghost-muted"
          disabled={busy}
          onClick={() => {
            onExclude(uncheckedCandidateKeys);
            onDismiss(idea.id);
          }}
        >
          <T>Dismiss</T>
        </Button>
        <span className="text-xs text-muted-foreground">
          <T>Only checked threads move</T>
        </span>
      </div>
      {!canGroup(selected) && selected.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>
            Enable Thread groups in Labs for the selected machines and reconnect with permission to
            organize threads.
          </T>{" "}
          <Link to="/settings/labs" hash="thread-groups" className="text-primary underline">
            <T>Open Labs</T>
          </Link>
        </p>
      ) : null}
    </div>
  );
}
