export interface GroupSuggestionThread {
  readonly key: string;
  readonly title: string;
  readonly group: { readonly id: string; readonly name: string } | null;
}

export interface DashboardGroupSuggestion {
  readonly id: string;
  readonly name: string;
  readonly targetGroupId: string | null;
  readonly threadKeys: readonly string[];
  readonly terms: readonly string[];
}

const STOP_WORDS = new Set(
  "a an and are as at be by can code de den der deze die dit do een en for from het in is it je met new of on op or the this to van voor we with you your add build change check create fix implement improve investigate local make review run setup support test update use verify t3 thread project task work implementation research plan please status next".split(
    " ",
  ),
);
const MAX_CORPUS = 600;
const MAX_CANDIDATES = 250;
type Vector = ReadonlyMap<string, number>;

function words(title: string) {
  return [
    ...new Set(
      (
        title
          .toLowerCase()
          .normalize("NFKC")
          .match(/[\p{L}\p{N}]{3,}/gu) ?? []
      ).filter((word) => word.length <= 40 && !STOP_WORDS.has(word) && !/^\d+$/.test(word)),
    ),
  ].slice(0, 40);
}

function normalize(vector: Map<string, number>) {
  const norm = Math.sqrt([...vector.values()].reduce((sum, weight) => sum + weight * weight, 0));
  return new Map([...vector].map(([term, weight]) => [term, norm ? weight / norm : 0]));
}

function centroid(vectors: readonly Vector[]) {
  const result = new Map<string, number>();
  for (const vector of vectors)
    for (const [term, weight] of vector) result.set(term, (result.get(term) ?? 0) + weight);
  return normalize(result);
}

function similarity(left: Vector, right: Vector) {
  let score = 0;
  for (const [term, weight] of left) score += weight * (right.get(term) ?? 0);
  return score;
}

function sharedTerms(left: Vector, right: Vector) {
  return [...left.keys()]
    .filter((term) => right.has(term))
    .toSorted((a, b) => left.get(b)! * right.get(b)! - left.get(a)! * right.get(a)!);
}

/** Local TF-IDF learns existing groups from title examples; unassigned titles form cohesive clusters. */
export function suggestDashboardGroups(
  threads: readonly GroupSuggestionThread[],
  excluded: ReadonlySet<string> = new Set(),
): DashboardGroupSuggestion[] {
  const corpus = threads.slice(0, MAX_CORPUS);
  const tokens = corpus.map((thread) => words(thread.title));
  const frequency = new Map<string, number>();
  for (const document of tokens)
    for (const term of document) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  const documents = corpus.map((thread, index) => ({
    thread,
    vector: normalize(
      new Map(
        tokens[index]!.map((term) => [
          term,
          Math.log(1 + corpus.length / (1 + frequency.get(term)!)),
        ]),
      ),
    ),
  }));
  const examples = new Map<string, typeof documents>();
  for (const document of documents) {
    if (!document.thread.group) continue;
    const members = examples.get(document.thread.group.id) ?? [];
    members.push(document);
    examples.set(document.thread.group.id, members);
  }
  const models = [...examples].slice(0, 80).map(([id, members]) => ({
    id,
    name: members[0]!.thread.group!.name,
    vector: centroid([
      ...members.map((member) => member.vector),
      normalize(
        new Map(
          words(members[0]!.thread.group!.name).map((term) => [
            term,
            Math.log(1 + corpus.length / (1 + (frequency.get(term) ?? 0))),
          ]),
        ),
      ),
    ]),
  }));
  const candidates = documents
    .filter(({ thread }) => !thread.group && !excluded.has(thread.key))
    .slice(0, MAX_CANDIDATES);
  const proposals = new Map<string, DashboardGroupSuggestion>();
  const remaining: typeof documents = [];
  for (const document of candidates) {
    const ranked = models
      .map((model) => ({
        model,
        score: similarity(document.vector, model.vector),
        terms: sharedTerms(document.vector, model.vector),
      }))
      .toSorted((a, b) => b.score - a.score);
    const best = ranked[0];
    if (
      !best ||
      best.score < 0.3 ||
      best.score - (ranked[1]?.score ?? 0) < 0.08 ||
      best.terms.length < 2
    ) {
      remaining.push(document);
      continue;
    }
    const id = `existing:${best.model.id}`;
    const previous = proposals.get(id);
    proposals.set(id, {
      id,
      name: best.model.name,
      targetGroupId: best.model.id,
      threadKeys: [...(previous?.threadKeys ?? []), document.thread.key],
      terms: [...new Set([...(previous?.terms ?? []), ...best.terms])].slice(0, 5),
    });
  }
  const clusters: Array<{ members: typeof documents; vector: Vector }> = [];
  for (const document of remaining) {
    const closest = clusters
      .map((cluster) => ({ cluster, score: similarity(document.vector, cluster.vector) }))
      .toSorted((a, b) => b.score - a.score)[0];
    if (
      closest &&
      closest.score >= 0.32 &&
      closest.cluster.members.every(
        (member) => sharedTerms(member.vector, document.vector).length >= 2,
      )
    ) {
      closest.cluster.members.push(document);
      closest.cluster.vector = centroid(closest.cluster.members.map((member) => member.vector));
    } else clusters.push({ members: [document], vector: document.vector });
  }
  for (const cluster of clusters) {
    if (cluster.members.length < 2) continue;
    const terms = [...cluster.vector.keys()]
      .filter((term) => cluster.members.every((member) => member.vector.has(term)))
      .toSorted((a, b) => cluster.vector.get(b)! - cluster.vector.get(a)!)
      .slice(0, 3);
    if (terms.length < 2) continue;
    const name = terms
      .join(" ")
      .replace(/^./, (letter) => letter.toUpperCase())
      .slice(0, 80);
    const threadKeys = cluster.members.map((member) => member.thread.key).sort();
    const id = `new:${threadKeys.join("|")}`;
    proposals.set(id, { id, name, targetGroupId: null, threadKeys, terms });
  }
  return [...proposals.values()].map((idea) => ({
    ...idea,
    id: `${idea.id}:${[...idea.threadKeys].sort().join("|")}`,
  }));
}
