import { randomUUID } from "../../../lib/utils";
import { memberKey, projectRuleKey, groupDeadline } from "../projectSnooze";
import { decodeImport, RevisionConflict, type Change, type Member, type Projects } from "./api";

type Group = Parameters<typeof projectRuleKey>[0];

export function activeRules(snapshot: Projects, now: number) {
  const result = new Map<string, number>();
  for (const rule of snapshot.snoozes) {
    const end = Date.parse(rule.endsAt);
    if (end <= now || Date.parse(rule.startsAt) > now) continue;
    for (const member of rule.members) {
      const key = memberKey(member);
      result.set(key, Math.max(end, result.get(key) ?? 0));
    }
  }
  return result;
}

export function membersOf(groups: readonly Group[], keys: ReadonlySet<string>) {
  const members = new Map<string, Member>();
  for (const group of groups) {
    if (!keys.has(projectRuleKey(group))) continue;
    for (const { environmentId, projectId } of group.memberProjectRefs) {
      members.set(memberKey({ environmentId, projectId }), { environmentId, projectId });
    }
  }
  return [...members.values()];
}

export function setRule(
  members: readonly Member[],
  end: number,
  expectedRevision: number,
): Extract<Change, { action: "set" }> {
  return {
    action: "set",
    requestId: randomUUID(),
    expectedRevision,
    members,
    startsAt: new Date().toISOString(),
    endsAt: new Date(end).toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

export function matchingRules(snapshot: Projects, members: readonly Member[]) {
  const keys = new Set(members.map(memberKey));
  return snapshot.snoozes.flatMap((rule) => {
    const matching = rule.members.filter((m) => keys.has(memberKey(m)));
    return matching.length &&
      Date.parse(rule.startsAt) <= Date.now() &&
      Date.parse(rule.endsAt) > Date.now()
      ? [{ snoozeId: rule.snoozeId, members: rule.projectKey ? matching.slice(0, 1) : matching }]
      : [];
  });
}

export function migrationBatches(groups: readonly Group[], local: ReadonlyMap<string, number>) {
  const batches = new Map<number, Set<string>>();
  for (const group of groups) {
    const end = groupDeadline(group, local);
    if (!end || end <= Date.now()) continue;
    const keys = batches.get(end) ?? new Set<string>();
    keys.add(projectRuleKey(group));
    batches.set(end, keys);
  }
  return [...batches].map(([end, keys]) => {
    const members = membersOf(groups, keys).sort((a, b) =>
      memberKey(a).localeCompare(memberKey(b)),
    );
    const originals = [...keys, ...members.map(memberKey)].filter((k) => local.has(k));
    return { end, members, originals };
  });
}

// If a reply is lost, retry the same operation, including its original revision and start time.
const importKey = "t3code:core:pending-import:v1";
export function importRequest(
  snapshot: Projects,
  members: readonly Member[],
  end: number,
  revision: number,
) {
  const signature = JSON.stringify([members, end]);
  const raw = sessionStorage.getItem(importKey);
  if (raw) {
    const prior = decodeImport(JSON.parse(raw));
    if (prior.signature === signature) {
      return {
        action: "set" as const,
        requestId: prior.requestId,
        expectedRevision: prior.expectedRevision,
        members,
        startsAt: prior.startsAt,
        endsAt: new Date(end).toISOString(),
        timeZone: prior.timeZone,
      };
    }
  }
  if (matchingRules(snapshot, members).length) throw new RevisionConflict();
  const change = setRule(members, end, revision);
  const { requestId, startsAt, timeZone, expectedRevision } = change;
  sessionStorage.setItem(
    importKey,
    JSON.stringify({ signature, requestId, startsAt, timeZone, expectedRevision }),
  );
  return change;
}
export function clearImport() {
  sessionStorage.removeItem(importKey);
}
