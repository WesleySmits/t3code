import { buildProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { useMessages } from "gt-react";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useCoreDeadlines } from "./core/connection";
import { snoozedMembers, useProjectSnoozes } from "./projectSnooze";

// Project snoozes follow repository identity even if the sidebar displays separate checkouts.
export function useSnoozeGroups() {
  const projects = useProjects();
  const preferredEnvironmentId = usePrimaryEnvironmentId();
  const resolve = useMessages();
  return buildProjectGroups(
    {
      projects,
      preferredEnvironmentId,
      settings: { sidebarProjectGroupingMode: "repository", sidebarProjectGroupingOverrides: {} },
      groupScratchProjects: true,
    },
    resolve,
  );
}

export function useEffectiveRules() {
  const local = useProjectSnoozes();
  const remote = useCoreDeadlines();
  if (!remote.size) return local;
  const combined = new Map(local);
  for (const [key, end] of remote) combined.set(key, Math.max(end, local.get(key) ?? 0));
  return combined;
}
export function useSnoozedMembers() {
  return snoozedMembers(useSnoozeGroups(), useEffectiveRules());
}
