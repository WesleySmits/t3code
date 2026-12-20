import * as Schema from "effect/Schema";
import { randomUUID } from "../../../lib/utils";
import { readPrimaryEnvironmentId } from "../../../state/environments";
import { useSyncExternalStore } from "react";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import {
  currentProjectSnoozes,
  memberKey,
  updateProjectSnoozes,
  readDeadlines,
} from "../projectSnooze";
import {
  createCoreClient,
  Reconnect,
  RevisionConflict,
  type CoreClient,
  type Member,
  type Overview,
  type Projects,
} from "./api";
import { prepareQuota, type QuotaMapping } from "./quota";
import { loadQuotaKey } from "./quotaKey";
import {
  clearImport,
  importRequest,
  activeRules,
  matchingRules,
  migrationBatches,
  setRule,
} from "./rules";

const isRevisionConflict = Schema.is(RevisionConflict);
const isReconnect = Schema.is(Reconnect);

type Status = "local" | "connecting" | "online" | "offline" | "unauthorized";
type State = {
  status: Status;
  canRetry: boolean;
  busy: boolean;
  projects: Projects | null;
  overview: Overview | null;
  deadlines: ReadonlyMap<string, number>;
  mappings: QuotaMapping;
  quotaFailed: boolean;
};
const cacheKey = "t3code:core:session-deadlines:v1";
const initial: State = {
  status: "local",
  canRetry: false,
  projects: null,
  overview: null,
  busy: false,
  deadlines: new Map(),
  mappings: new Map(),
  quotaFailed: false,
};
function resume(): State {
  try {
    const raw = sessionStorage.getItem(cacheKey);
    if (raw !== null)
      return { ...initial, status: "offline", deadlines: readDeadlines(raw, Date.now()) };
  } catch {
    return initial;
  }
  return initial;
}
let state = resume();
let client: CoreClient | null = null;
let polling: AbortController | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
function update(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const notify of listeners) notify();
}
export const readCore = () => state;
export function readSummaries(overview: Overview) {
  if (!client || state.overview !== overview) return;
  return client.summaries(overview.priorities.map(({ thread }) => thread));
}
export function useCore() {
  return useSyncExternalStore(subscribe, readCore);
}
export function useCoreDeadlines() {
  return useSyncExternalStore(subscribe, () => state.deadlines);
}

function scheduleRules(projects: Projects | null, cached = state.deadlines) {
  clearTimeout(expiry);
  const now = Date.now();
  const deadlines = projects
    ? activeRules(projects, now)
    : new Map([...cached].filter(([, end]) => end > now));
  const boundaries = projects
    ? projects.snoozes.flatMap((rule) => [Date.parse(rule.startsAt), Date.parse(rule.endsAt)])
    : [...deadlines.values()];
  const next = boundaries.reduce((min, time) => (time > now ? Math.min(time, min) : min), Infinity);
  if (Number.isFinite(next))
    expiry = setTimeout(() => scheduleRules(projects), Math.min(next - now, 2_147_483_647));
  try {
    sessionStorage.setItem(cacheKey, JSON.stringify([...deadlines]));
  } catch {
    /* In-memory expiry still applies. */
  }
  const same =
    deadlines.size === state.deadlines.size &&
    [...deadlines].every(([key, end]) => state.deadlines.get(key) === end);
  update({ projects, deadlines: same ? state.deadlines : deadlines });
}
if (state.status === "offline") scheduleRules(null);

function failed(error: unknown) {
  update({ status: isReconnect(error) ? "unauthorized" : "offline", overview: null });
}
export async function refreshCore() {
  if (!state.busy) await refreshSnapshot();
}
async function refreshSnapshot() {
  const active = client;
  if (!active || polling) return;
  const guard = new AbortController();
  polling = guard;
  try {
    const [projects, overview] = await Promise.all([active.projects(), active.overview()]);
    if (guard.signal.aborted) return;
    scheduleRules(projects);
    update({ status: "online", overview });
  } catch (error) {
    if (!guard.signal.aborted) failed(error);
  } finally {
    if (polling === guard) polling = null;
  }
}

export function disconnectCore() {
  automatic = false;
  client?.close();
  client = null;
  polling?.abort();
  polling = null;
  clearTimeout(expiry);
  try {
    sessionStorage.removeItem(cacheKey);
  } catch {
    /* Cache is optional. */
  }
  update(initial);
}

export async function connectCore(input: unknown, primaryId?: string, managed = false) {
  const api = createCoreClient(input, primaryId);
  if (state.busy) throw new Error("Write in progress");
  automatic = managed;
  client?.close();
  polling?.abort();
  polling = null;
  client = api;
  update({
    status: "connecting",
    canRetry: true,
    overview: null,
    mappings: new Map(),
    quotaFailed: false,
  });
  await refreshCore();
}

let automatic = true;
let opening = false;

async function refreshDesktop() {
  if (!automatic || state.status === "online") return refreshCore();
  const primary = readPrimaryEnvironmentId();
  if (!primary || opening || state.busy || polling) return;
  opening = true;
  try {
    const response = await fetch("/.core-session.json", {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
    if (!response.ok) throw new Error("Core adapter unavailable");
    const input: unknown = await response.json();
    if (automatic && !state.busy && primary === readPrimaryEnvironmentId())
      await connectCore(input, primary, true);
  } catch {
    if (automatic) update({ status: "offline", overview: null });
  } finally {
    opening = false;
  }
}

export function observeCore() {
  const refresh = () => {
    if (!document.hidden) void refreshDesktop();
  };
  const timer = setInterval(refresh, 30_000);
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
  refresh();
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("online", refresh);
  };
}

type WriteResult = "saved" | "unavailable" | "conflict" | "limit";
async function transact(
  revision: number | undefined,
  work: (api: CoreClient, snapshot: Projects) => Promise<void>,
): Promise<WriteResult> {
  const active = client;
  if (!active || !state.projects || state.status !== "online" || state.busy) return "unavailable";
  if (revision !== state.projects.revision) return "conflict";
  polling?.abort();
  polling = null;
  update({ busy: true, overview: null });
  let result: WriteResult = "saved";
  try {
    await work(active, state.projects);
  } catch (error) {
    if (isReconnect(error)) failed(error);
    result = isRevisionConflict(error)
      ? "conflict"
      : error instanceof RangeError
        ? "limit"
        : "unavailable";
  } finally {
    if (client === active) {
      await refreshSnapshot();
      if (client === active) update({ busy: false });
    }
  }
  return result;
}

// A successful write can be followed by a failed read. Retain the acknowledged
// change until the full project snapshot (including any peers) is available.
function acknowledged(api: CoreClient, members: readonly Member[], end: number | null) {
  if (client !== api) return;
  const deadlines = new Map(state.deadlines);
  for (const member of members) {
    if (end === null) deadlines.delete(memberKey(member));
    else deadlines.set(memberKey(member), end);
  }
  scheduleRules(null, deadlines);
}

export function writeCore(
  members: readonly Member[],
  end: number | null,
  revision: number | undefined,
) {
  return transact(revision, async (api, snapshot) => {
    if (end !== null) {
      if (
        !members.length ||
        !members.every((m) =>
          snapshot.projects.some((p) => p.members.some((row) => memberKey(m) === memberKey(row))),
        )
      )
        throw new RevisionConflict();
      await api.write(setRule(members, end, snapshot.revision));
      acknowledged(api, members, end);
      return;
    }
    const matches = matchingRules(snapshot, members);
    if (!matches.length) throw new RevisionConflict();
    let expectedRevision = snapshot.revision;
    for (const rule of matches) {
      const result = await api.write({
        ...rule,
        action: "remove",
        requestId: randomUUID(),
        expectedRevision,
      });
      const restored = snapshot.snoozes.find((r) => r.snoozeId === rule.snoozeId);
      acknowledged(api, restored?.projectKey ? restored.members : rule.members, null);
      expectedRevision = result.revision;
    }
  });
}

export function importLocal(groups: Parameters<typeof migrationBatches>[0]) {
  const local = currentProjectSnoozes();
  return transact(state.projects?.revision, async (api, snapshot) => {
    let revision = snapshot.revision;
    const batches = migrationBatches(groups, local);
    if (!batches.length) throw new RevisionConflict();
    const indexed = new Set(snapshot.projects.flatMap((project) => project.members.map(memberKey)));
    for (const { members, end, originals } of batches) {
      if (members.some((m) => !indexed.has(memberKey(m)))) throw new RevisionConflict();
      const request = importRequest(snapshot, members, end, revision);
      const result = await api.write(request).catch((error: unknown) => {
        if (isRevisionConflict(error)) clearImport();
        throw error;
      });
      if (result.revision > snapshot.revision) acknowledged(api, members, end);
      revision = Math.max(revision, result.revision);
      if (updateProjectSnoozes(new Set(originals), null, local) !== "saved")
        throw new RevisionConflict();
      clearImport();
    }
  });
}

let quotaKey: Promise<CryptoKey> | null = null;
// Without this profile's key nothing is published: never a predictable fallback id.
function readQuotaKey() {
  quotaKey ??= loadQuotaKey().catch((error: unknown) => {
    quotaKey = null;
    throw error;
  });
  return quotaKey;
}

export function quotaPublisher(key: () => Promise<CryptoKey> = readQuotaKey) {
  let last = "";
  let lastSent = 0;
  let sentTo: CoreClient | null = null;
  let queued: LimitPresentations | null = null;
  let running = false;
  const publish = async (input: LimitPresentations) => {
    const active = client;
    if (!active || state.status !== "online") return;
    if (running) {
      queued = input;
      return;
    }
    running = true;
    try {
      const prepared = await prepareQuota(input, await key());
      if (!prepared || active !== client) return;
      const signature = JSON.stringify(prepared.payload);
      if (active === sentTo && signature === last && Date.now() - lastSent < 120_000) return;
      const sourceRevision = Math.max(Date.now(), lastSent + 1);
      await active.publish({ ...prepared.payload, sourceRevision });
      if (active !== client) return;
      last = signature;
      lastSent = sourceRevision;
      sentTo = active;
      update({ mappings: prepared.mappings, quotaFailed: false });
      await refreshCore();
    } catch {
      if (active === client) update({ quotaFailed: true });
    } finally {
      running = false;
      const next = queued;
      queued = null;
      if (next) void publish(next);
    }
  };
  return publish;
}
