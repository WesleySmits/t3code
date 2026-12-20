import { createContext, use, useEffect, useId, useState, type ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { Button } from "../../ui/button";
import { readSummaries } from "./connection";
import { summaryKey, type Overview, type SummaryCard } from "./api";

const Cards = createContext<ReadonlyMap<string, SummaryCard> | null>(null);

export function ThreadSummaries({
  overview,
  children,
}: {
  overview: Overview | null;
  children?: ReactNode;
}) {
  const [cards, setCards] = useState<ReadonlyMap<string, SummaryCard> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh the optional Core cards alongside the dashboard snapshot
  useEffect(() => {
    if (!overview) return;
    let active = true;
    void readSummaries(overview)?.then(
      (result) => {
        if (active) setCards(result);
      },
      () => {
        if (active) setCards(null);
      },
    );
    return () => {
      active = false;
    };
  }, [overview]);
  if (!overview && cards) setCards(null);
  return <Cards value={overview ? cards : null}>{children}</Cards>;
}

type RowThread = { environmentId: string; id: string; title: string; updatedAt: string };
export function SummaryRow({ thread, children }: { thread: RowThread; children?: ReactNode }) {
  const cards = use(Cards);
  if (!cards?.size) return children;
  const card = cards.get(summaryKey(thread.environmentId, thread.id));
  if (!card || card.summarizedUpdatedAt !== thread.updatedAt)
    return <div className="min-w-0 pl-9 sm:pl-8">{children}</div>;
  return (
    <Disclosure key={summaryKey(thread.environmentId, thread.id)} title={thread.title} card={card}>
      {children}
    </Disclosure>
  );
}

function Disclosure({
  title,
  card,
  children,
}: {
  title: string;
  card: SummaryCard;
  children: ReactNode;
}) {
  const gt = useGT();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-muted"
          aria-expanded={open}
          aria-controls={id}
          aria-label={gt`Summary for ${{ title }}`}
          onClick={() => setOpen(!open)}
        >
          <ChevronRightIcon className={open ? "rotate-90 text-primary" : ""} />
        </Button>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      <div id={id} hidden={!open}>
        <dl className="my-2 ml-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-l-2 border-primary/50 py-1 pr-3 pl-3 text-xs leading-5 wrap-anywhere">
          <dt className="text-muted-foreground">
            <T>Goal</T>
          </dt>
          <dd>{card.goal}</dd>
          <dt className="text-muted-foreground">
            <T>Progress</T>
          </dt>
          <dd>
            {card.currentState}
            {card.progressOrBlockers && card.progressOrBlockers !== card.currentState
              ? " " + card.progressOrBlockers
              : null}
          </dd>
          {card.expectedAction ? (
            <>
              <dt className="text-muted-foreground">
                <T>Your action</T>
              </dt>
              <dd className="font-medium text-warning-foreground">{card.expectedAction}</dd>
            </>
          ) : null}
        </dl>
      </div>
    </div>
  );
}
