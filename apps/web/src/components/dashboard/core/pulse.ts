import type { Overview } from "./api";

export function pulseChoice<T extends { environmentId: string; id: string }>(
  overview: Overview,
  visible: readonly T[],
  filter: string | null,
) {
  const live = new Set(
    overview.sources
      .filter((s) => s.state === "online" && s.coverage === "complete" && s.lastReadAt !== null)
      .map((s) => s.environmentId),
  );
  const threads = new Map(visible.map((t) => [JSON.stringify([t.environmentId, t.id]), t]));
  for (const item of overview.priorities) {
    const { environmentId, threadId } = item.thread;
    if (
      (filter !== null && filter !== environmentId) ||
      !live.has(environmentId) ||
      item.reason.code === "done-no-action"
    )
      continue;
    const thread = threads.get(JSON.stringify([environmentId, threadId]));
    if (thread) return { thread, reasonText: item.reason.summary };
  }
  return undefined;
}
