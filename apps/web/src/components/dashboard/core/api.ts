import * as S from "effect/Schema";
import { map } from "effect/Array";

const id = S.String.check(S.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/));
const time = S.String.check(
  S.isPattern(/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/),
  S.makeFilter((s) => Number.isFinite(Date.parse(s))),
);
const revision = S.Int.check(S.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const member = S.Struct({ environmentId: id, projectId: id });
const snooze = S.Struct({
  snoozeId: id,
  members: S.NonEmptyArray(member),
  startsAt: time,
  endsAt: time,
  projectKey: S.optionalKey(id),
});
const source = S.Struct({
  environmentId: id,
  state: S.Literals(["online", "stale", "offline"]),
  coverage: S.Literals(["complete", "partial", "none"]),
  lastReadAt: S.NullOr(time),
});
const projects = S.Struct({
  revision,
  generatedAt: time,
  sources: S.Array(source),
  projects: S.Array(S.Struct({ projectKey: id, members: S.NonEmptyArray(member) })),
  snoozes: S.Array(snooze),
});
const overview = S.Struct({
  revision,
  generatedAt: time,
  sources: S.Array(source),
  priorities: S.Array(
    S.Struct({
      rank: S.Int.check(S.isGreaterThan(0)),
      thread: S.Struct({ environmentId: id, threadId: id }),
      reason: S.Struct({ code: id, summary: S.String.check(S.isMinLength(1), S.isMaxLength(280)) }),
    }),
  ),
  quota: S.Struct({
    accounts: S.Array(
      S.Struct({
        accountId: id,
        workspaceId: S.optionalKey(id),
        environmentIds: S.NonEmptyArray(id),
        measuredAt: S.NullOr(time),
        windows: S.Array(
          S.Struct({
            kind: id,
            usedFraction: S.NullOr(S.Number.check(S.isBetween({ minimum: 0, maximum: 1 }))),
            resetsAt: S.NullOr(time),
            status: S.optionalKey(
              S.Literals(["fresh", "stale", "unknown", "awaiting-measurement"]),
            ),
          }),
        ),
      }),
    ),
  }),
});
const summaryText = S.String.check(S.isMaxLength(280));
const digestReply = S.Struct({
  sources: S.Array(source),
  content: S.Struct({ stored: S.Boolean, summaries: S.Boolean }),
  digests: S.Array(
    S.Struct({
      thread: S.Struct({ environmentId: id, threadId: id }),
      updatedAt: S.NullOr(time),
      cardPending: S.Boolean,
      card: S.NullOr(
        S.Struct({
          summarizedUpdatedAt: time,
          goal: summaryText,
          currentState: summaryText,
          progressOrBlockers: S.NullOr(summaryText),
          expectedAction: S.NullOr(summaryText),
        }),
      ),
    }),
  ),
});
export type SummaryCard = NonNullable<(typeof digestReply.Type)["digests"][number]["card"]>;
export const summaryKey = (environmentId: string, threadId: string) =>
  JSON.stringify([environmentId, threadId]);
const session = S.Struct({
  port: S.Int.check(S.isBetween({ minimum: 1024, maximum: 65535 })),
  session: S.String.check(S.isPattern(/^[\w-]{43}$/)),
});
const importAttempt = S.Struct({
  requestId: S.String.check(S.isUUID()),
  expectedRevision: revision,
  startsAt: time,
  timeZone: S.String.check(S.isMinLength(1), S.isMaxLength(100)),
  signature: S.String,
});
export const decodeImport = S.decodeUnknownSync(importAttempt);
const receipt = S.Struct({
  requestId: id,
  status: S.Literal("applied"),
  revision,
  snooze: S.NullOr(snooze),
});
const quotaReceipt = S.Struct({ status: S.Literal("applied"), sourceRevision: revision, revision });
export type Projects = typeof projects.Type;
export type Overview = typeof overview.Type;
export type Member = typeof member.Type;
export type Change = { requestId: string; expectedRevision: number; members: readonly Member[] } & (
  | { action: "set"; startsAt: string; endsAt: string; timeZone: string }
  | { action: "remove"; snoozeId: string }
);
export class RevisionConflict extends S.TaggedError<RevisionConflict>()("RevisionConflict", {}) {}
export class Reconnect extends S.TaggedError<Reconnect>()("Reconnect", {}) {}

export function createCoreClient(input: unknown, primaryId = "local") {
  const config = S.decodeUnknownSync(session)(input);
  const stop = new AbortController();
  // Core names its own machine "local". Desktop uses the server's environment ID.
  const toDesktop = (value: string) => (value === "local" ? primaryId : value);
  const toCore = (value: string) => (value === primaryId ? "local" : value);
  const desktopRef = <T extends { environmentId: string }>({ environmentId, ...ref }: T) => ({
    ...ref,
    environmentId: toDesktop(environmentId),
  });
  const desktopMembers = <T extends { members: readonly [Member, ...Member[]] }>({
    members,
    ...item
  }: T) => ({
    ...item,
    members: map(members, desktopRef),
  });
  async function request(
    path: string,
    method: "GET" | "POST" | "PUT",
    body?: unknown,
  ): Promise<unknown> {
    const response = await fetch("http://127.0.0.1:" + config.port + "/v1/" + path, {
      method,
      headers: {
        Authorization: "Bearer " + config.session,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(6000)]),
    });
    if (response.status === 409) throw new RevisionConflict();
    if (response.status === 401 || response.status === 403) throw new Reconnect();
    if (!response.ok) throw new Error("Core request failed");
    return response.json();
  }
  return {
    close: () => stop.abort(),
    projects: async (): Promise<Projects> => {
      const result = S.decodeUnknownSync(projects)(await request("projects", "GET"));
      return {
        ...result,
        sources: result.sources.map(desktopRef),
        projects: result.projects.map(desktopMembers),
        snoozes: result.snoozes.map(desktopMembers),
      };
    },
    overview: async (): Promise<Overview> => {
      const result = S.decodeUnknownSync(overview)(await request("overview", "GET"));
      return {
        ...result,
        sources: result.sources.map(desktopRef),
        priorities: result.priorities.map((item) => ({ ...item, thread: desktopRef(item.thread) })),
        quota: {
          accounts: result.quota.accounts.map((account) => ({
            ...account,
            environmentIds: map(account.environmentIds, toDesktop),
          })),
        },
      };
    },
    summaries: async (threads: readonly { environmentId: string; threadId: string }[]) => {
      const cards = new Map<string, SummaryCard>();
      for (let offset = 0; offset < threads.length; offset += 50) {
        const batch = threads.slice(offset, offset + 50).map(({ environmentId, threadId }) => ({
          environmentId: toCore(environmentId),
          threadId,
        }));
        const requested = new Set(batch.map((t) => summaryKey(t.environmentId, t.threadId)));
        const result = S.decodeUnknownSync(digestReply)(
          await request("thread-digests", "POST", { threads: batch }),
        );
        if (!result.content.stored || !result.content.summaries) continue;
        const online = new Set(
          result.sources
            .filter((s) => s.state === "online" && s.coverage === "complete" && s.lastReadAt)
            .map((s) => s.environmentId),
        );
        for (const { thread, updatedAt, cardPending, card } of result.digests) {
          if (!requested.delete(summaryKey(thread.environmentId, thread.threadId)))
            throw new Error("Unexpected Core thread");
          if (
            card &&
            !cardPending &&
            online.has(thread.environmentId) &&
            card.summarizedUpdatedAt === updatedAt
          ) {
            cards.set(summaryKey(toDesktop(thread.environmentId), thread.threadId), card);
          }
        }
      }
      return cards;
    },
    write: async (change: Change) => {
      if (change.members.length < 1 || change.members.length > 32)
        throw new RangeError("Core member count");
      const members = change.members.map((member) => ({
        ...member,
        environmentId: toCore(member.environmentId),
      }));
      const result = S.decodeUnknownSync(receipt)(
        await request("project-snoozes", "POST", { ...change, members }),
      );
      if (result.requestId !== change.requestId) throw new Error("Core request mismatch");
      return { ...result, snooze: result.snooze && desktopMembers(result.snooze) };
    },
    publish: async (snapshot: {
      sourceRevision: number;
      accounts: readonly { environmentIds: readonly string[] }[];
    }) => {
      const accounts = snapshot.accounts.map((account) => ({
        ...account,
        environmentIds: account.environmentIds.map(toCore),
      }));
      const result = S.decodeUnknownSync(quotaReceipt)(
        await request("quota-snapshots/dashboard", "PUT", { ...snapshot, accounts }),
      );
      if (result.sourceRevision !== snapshot.sourceRevision)
        throw new Error("Core source revision mismatch");
    },
  };
}
export type CoreClient = ReturnType<typeof createCoreClient>;
