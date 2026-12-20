import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import type { LimitAccount, LimitPresentations } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";
import type { Overview } from "./api";
import { applyQuota, prepareQuota } from "./quota";

const checkedAt = "2099-01-02T03:00:00.000Z";
const now = Date.parse("2099-01-02T03:05:00.000Z");
const resetsAt = "2099-01-02T08:00:00.000Z";
const sharedEmail = "person-a@example.test";
const soloEmail = "person-b@example.test";

function provider(instance: string, driver: string, email: string, used: number): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instance),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "Session",
          usedPercent: used,
          windowDurationMins: 300,
          resetsAt,
        },
      ],
    },
  };
}

const presentations: LimitPresentations = new Map([
  [
    EnvironmentId.make("env-a"),
    {
      entry: { target: { label: "Machine A" } },
      serverConfig: {
        providers: [
          provider("codex", "codex", sharedEmail, 40),
          provider("claude", "claudeAgent", soloEmail, 10),
        ],
      },
    },
  ],
  [
    EnvironmentId.make("env-b"),
    {
      entry: { target: { label: "Machine B" } },
      serverConfig: { providers: [provider("codex", "codex", sharedEmail, 40)] },
    },
  ],
]);

const newKey = () =>
  crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);

async function legacyId(group: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("t3-quota-v1:" + group),
  );
  return (
    "acct_" + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("")
  );
}

async function prepared(key: CryptoKey) {
  const result = await prepareQuota(presentations, key);
  if (!result) throw new Error("Expected a quota payload");
  return result;
}

function sharedAccount(): LimitAccount {
  return {
    key: "env-a:codex",
    driver: ProviderDriverKind.make("codex"),
    displayName: null,
    email: sharedEmail,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: null,
    redeem: null,
    limits: provider("codex", "codex", sharedEmail, 40).usageLimits!,
  };
}

function overviewWith(accountId: string, kind: string, usedFraction: number): Overview["quota"] {
  return {
    accounts: [
      {
        accountId,
        environmentIds: ["env-a"],
        measuredAt: "2099-01-02T03:04:00.000Z",
        windows: [{ kind, usedFraction, resetsAt, status: "fresh" }],
      },
    ],
  };
}

describe("quota pseudonyms", () => {
  it("keeps the same pseudonyms for the same key across restarts", async () => {
    const key = await newKey();
    const first = await prepared(key);
    const second = await prepared(key);
    expect(second.payload).toEqual(first.payload);
  });

  it("isolates installations: another key yields unrelated pseudonyms", async () => {
    const one = await prepared(await newKey());
    const two = await prepared(await newKey());
    const ids = (p: typeof one) => p.payload.accounts.map((a) => a.accountId);
    const kinds = (p: typeof one) =>
      p.payload.accounts.flatMap((a) => a.windows.map((w) => w.kind));
    expect(ids(one).filter((id) => ids(two).includes(id))).toEqual([]);
    expect(kinds(one).filter((kind) => kinds(two).includes(kind))).toEqual([]);
  });

  it("groups a shared account once and keeps different accounts apart", async () => {
    const { payload } = await prepared(await newKey());
    expect(payload.accounts).toHaveLength(2);
    expect(new Set(payload.accounts.map((a) => a.accountId)).size).toBe(2);
    expect(payload.accounts.map((a) => a.environmentIds).toSorted()).toEqual([
      ["env-a"],
      ["env-a", "env-b"],
    ]);
  });

  it("sends neither account data nor the predictable v1 hashes", async () => {
    const { payload } = await prepared(await newKey());
    const wire = JSON.stringify(payload);
    for (const secret of [sharedEmail, soloEmail, "codex:", "claudeAgent:", "five_hour"])
      expect(wire).not.toContain(secret);
    for (const group of ["codex:" + sharedEmail, "claudeAgent:" + soloEmail])
      expect(wire).not.toContain(await legacyId(group));
    for (const account of payload.accounts) {
      expect(account.accountId).toMatch(/^acct_[0-9a-f]{64}$/);
      for (const window of account.windows) expect(window.kind).toMatch(/^session-[0-9a-f]{16}$/);
    }
  });
});

describe("dashboard display with Core quota", () => {
  it("shows Core's fresher measurement for the matching v2 account", async () => {
    const { mappings } = await prepared(await newKey());
    const mapping = mappings.get("env-a:codex")!;
    const kind = mapping.kinds.get("five_hour")!;
    const shown = applyQuota(
      sharedAccount(),
      mappings,
      overviewWith(mapping.accountId, kind, 0.75),
      now,
    );
    expect(shown.limits.windows[0]?.usedPercent).toBe(75);
  });

  it("keeps local readings while Core still holds an old client's v1 snapshot", async () => {
    const { mappings } = await prepared(await newKey());
    const legacy = overviewWith(
      await legacyId("codex:" + sharedEmail),
      "session-0123456789abcdef",
      0.9,
    );
    const shown = applyQuota(sharedAccount(), mappings, legacy, now);
    expect(shown.limits.windows[0]?.usedPercent).toBe(40);
  });

  it("ignores pseudonyms from another installation", async () => {
    const own = await prepared(await newKey());
    const other = await prepared(await newKey());
    const mapping = other.mappings.get("env-a:codex")!;
    const quota = overviewWith(mapping.accountId, mapping.kinds.get("five_hour")!, 0.9);
    const shown = applyQuota(sharedAccount(), own.mappings, quota, now);
    expect(shown.limits.windows[0]?.usedPercent).toBe(40);
  });
});
