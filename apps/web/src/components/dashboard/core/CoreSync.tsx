import { useAtomValue } from "@effect/atom-react";
import { useEffect } from "react";
import { environmentPresentations } from "../../../state/presentation";
import { useEnvironments } from "../../../state/environments";
import { observeCore, quotaPublisher, useCore } from "./connection";

const publish = quotaPublisher();
function QuotaPublisher() {
  const all = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { environments } = useEnvironments();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publish connected provider measurements outside the dashboard route
  useEffect(() => {
    const send = () => {
      const live = new Set(
        environments.filter((e) => e.connection.phase === "connected").map((e) => e.environmentId),
      );
      void publish(new Map([...all].filter(([id]) => live.has(id))));
    };
    send();
    const timer = setInterval(send, 120_000);
    return () => clearInterval(timer);
  }, [all, environments]);
  return null;
}
export function CoreSync() {
  const core = useCore();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow Core while the shell and its sidebar are mounted
  useEffect(observeCore, []);
  return core.status === "online" ? <QuotaPublisher /> : null;
}
