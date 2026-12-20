import {
  collectLimitAccountGroups,
  paceOf,
  type LimitAccount,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import type { Overview } from "./api";

async function digest(key: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function prepareQuota(input: LimitPresentations) {
  const machines = new Map<string, Set<string>>();
  const groups = collectLimitAccountGroups(input, (key, id) => {
    const ids = machines.get(key) ?? new Set<string>();
    ids.add(id);
    machines.set(key, ids);
  });
  const mappings = new Map<string, { accountId: string; kinds: ReadonlyMap<string, string> }>();
  const measured: number[] = [];
  const accounts = await Promise.all(
    [...groups].map(async ([key, account]) => {
      const accountId = "acct_" + (await digest("t3-quota-v1:" + key));
      const at = Date.parse(account.limits.checkedAt);
      measured.push(at);
      const kinds = new Map<string, string>();
      const windows = await Promise.all(
        account.limits.windows.map(async (window) => {
          const kind = window.kind + "-" + (await digest(window.id)).slice(0, 16);
          kinds.set(window.id, kind);
          return {
            kind,
            usedFraction: window.usedPercent / 100,
            resetsAt: window.resetsAt ?? null,
            warnings: paceOf(window, at) === "ahead" ? ["ahead-of-pace"] : [],
          };
        }),
      );
      mappings.set(account.key, { accountId, kinds });
      return {
        accountId,
        environmentIds: [...(machines.get(key) ?? [])].sort(),
        windows: windows.sort((a, b) => a.kind.localeCompare(b.kind)),
      };
    }),
  );
  if (!accounts.length) return null;
  if (
    accounts.length > 32 ||
    accounts.some((a) => a.windows.length > 16 || !a.environmentIds.length)
  )
    throw new Error("Quota payload exceeds v1 limits");
  // v1 supplies one measurement time per submission. Never make an older account look newer.
  const measuredAt = new Date(Math.min(...measured)).toISOString();
  const payload = {
    measuredAt,
    coverage: "partial",
    accounts: accounts.sort((a, b) => a.accountId.localeCompare(b.accountId)),
  };
  return { payload, mappings };
}

export type QuotaMapping = NonNullable<Awaited<ReturnType<typeof prepareQuota>>>["mappings"];

export function applyQuota(
  account: LimitAccount,
  mappings: QuotaMapping,
  quota: Overview["quota"],
  now: number,
): LimitAccount {
  const mapping = mappings.get(account.key);
  if (!mapping) return account;
  const remote = quota.accounts.find(
    (a) => a.accountId === mapping.accountId && a.workspaceId === undefined,
  );
  if (!remote?.measuredAt || Date.parse(remote.measuredAt) < Date.parse(account.limits.checkedAt))
    return account;
  const windows = account.limits.windows.map((window) => {
    const newer = remote.windows.find((w) => w.kind === mapping.kinds.get(window.id));
    if (
      !newer ||
      newer.status !== "fresh" ||
      newer.usedFraction === null ||
      !newer.resetsAt ||
      Date.parse(newer.resetsAt) <= now
    )
      return window;
    return { ...window, usedPercent: newer.usedFraction * 100, resetsAt: newer.resetsAt };
  });
  return { ...account, limits: { ...account.limits, windows } };
}
