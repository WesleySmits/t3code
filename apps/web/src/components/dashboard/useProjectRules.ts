import { buildProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { useMessages } from "gt-react";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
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

export function useSnoozedMembers() {
  return snoozedMembers(useSnoozeGroups(), useProjectSnoozes());
}
