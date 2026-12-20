import { describe, it, expect } from "vite-plus/test";
import { createElement } from "react";
import { act, render, stubGlobal } from "../../../../test/render";
import { CoreStatus } from "./CoreStatus";
import { SummaryRow, ThreadSummaries } from "./ThreadSummary";
import { projectRuleKey, updateProjectSnoozes, currentProjectSnoozes } from "../projectSnooze";
import {
  connectCore,
  disconnectCore,
  importLocal,
  readCore,
  refreshCore,
  writeCore,
} from "./connection";
import { pulseChoice } from "./pulse";
import { activeRules } from "./rules";

const member = { environmentId: "one", projectId: "p1" };
const group = { key: "repo", memberProjectRefs: [member] };
const session = { port: 44321, session: "s".repeat(43) };
const now = Date.parse("2099-01-02T03:04:05Z");
const generatedAt = new Date(now).toISOString();
const projects = {
  revision: 3,
  generatedAt,
  projects: [{ projectKey: "test", members: [member] as const }],
  snoozes: [],
  sources: [],
};
const sources = ["local", "two"].map((environmentId) => ({
  environmentId,
  state: "online",
  coverage: "complete",
  lastReadAt: generatedAt,
}));
const priorities = sources.map(({ environmentId }, index) => ({
  rank: index + 1,
  thread: { environmentId, threadId: "same" },
  reason: { code: "future-code", summary: "Check this" },
}));
const overview = {
  revision: 80,
  generatedAt,
  sources,
  priorities,
  quota: { accounts: [] },
  laterField: true,
};
const serve = (url: string) => Response.json(url.endsWith("projects") ? projects : overview);

describe("Core v1", () => {
  it("expands only the current summary for the matching machine without selecting its thread", async () => {
    let selected = false;
    using _fetch = stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (!url.endsWith("thread-digests")) return serve(url);
      expect(init.method).toBe("POST");
      expect(JSON.parse(String(init.body))).toEqual({ threads: priorities.map((p) => p.thread) });
      return Response.json({
        sources,
        content: { stored: true, summaries: true },
        digests: priorities.map(({ thread }, i) => ({
          thread,
          updatedAt: generatedAt,
          cardPending: false,
          card: {
            goal: "Export",
            currentState: "Ready",
            progressOrBlockers: null,
            expectedAction: i ? "Wrong machine" : "Review export",
            summarizedUpdatedAt: i ? "2098-01-02T03:04:05Z" : generatedAt,
          },
        })),
      });
    });
    try {
      await connectCore(session, "one");
      const rows = ["one", "two"].map((environmentId) =>
        createElement(
          SummaryRow,
          {
            key: environmentId,
            thread: { environmentId, id: "same", updatedAt: generatedAt, title: environmentId },
          },
          createElement(
            "button",
            {
              onClick: () => {
                selected = true;
              },
            },
            environmentId,
          ),
        ),
      );
      await using screen = await render(
        createElement(ThreadSummaries, { overview: readCore().overview }, rows),
      );
      const toggle = screen.getByRole("button", { name: "Summary for one" });
      await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.click();
      await expect.element(screen.getByText("Review export")).toBeVisible();
      expect(screen.container.textContent).not.toContain("Wrong machine");
      await toggle.click();
      await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
      expect(selected).toBe(false);
      await screen.getByRole("button", { name: "one", exact: true }).click();
      expect(selected).toBe(true);
    } finally {
      disconnectCore();
    }
  });
  it("only warns for broken connections and clears the warning after recovery", async () => {
    let status = 200;
    using _fetch = stubGlobal("fetch", (url: string) =>
      status === 200 ? serve(url) : Response.json({}, { status }),
    );
    await using screen = await render(createElement(CoreStatus));
    try {
      expect(screen.container.textContent).toBe("Core");
      await act(() => connectCore(session));
      expect(readCore().status).toBe("online");
      expect(screen.container.textContent).toBe("Core");
      status = 503;
      await act(refreshCore);
      await expect.element(screen.getByRole("status")).toHaveTextContent("Offline");
      status = 401;
      await act(refreshCore);
      await expect.element(screen.getByRole("status")).toHaveTextContent("Reconnect");
      status = 200;
      await act(refreshCore);
      expect(screen.container.textContent).toBe("Core");
    } finally {
      await act(disconnectCore);
    }
  });
  it("selects Pulse by environment and thread, refuses a stale revision and drops advice when offline", async () => {
    let offline = false;
    let sent = 0;
    using _fetch = stubGlobal("fetch", (url: string, options: RequestInit) => {
      if (offline) return Response.json({}, { status: 503 });
      if (options.method === "POST") {
        sent++;
        return Response.json({}, { status: 409 });
      }
      return serve(url);
    });
    try {
      await connectCore(session, "one");
      const view = readCore().overview;
      if (!view) throw new Error("Missing overview");
      const threads = ["one", "two"].map((environmentId) => ({ environmentId, id: "same" }));
      expect(pulseChoice(view, threads, "one")?.thread).toEqual(threads[0]);
      expect(pulseChoice(view, threads, "two")?.thread).toEqual(threads[1]);
      expect(await writeCore([member], now + 60000, view.revision)).toBe("conflict");
      expect(sent).toBe(0);
      expect(await writeCore([member], now + 60000, projects.revision)).toBe("conflict");
      expect(sent).toBe(1);
      offline = true;
      await refreshCore();
      expect(readCore().overview).toBeNull();
      expect(readCore().status).toBe("offline");
    } finally {
      disconnectCore();
    }
  });
  it("keeps local deadlines until an applied receipt and reuses the exact request after a dropped reply", async () => {
    const end = now + 3600000;
    const keys = new Set([projectRuleKey(group)]);
    const writes: string[] = [];
    using _fetch = stubGlobal("fetch", (url: string, options: RequestInit) => {
      if (typeof options.body !== "string")
        return writes.length === 2 ? Response.json({}, { status: 503 }) : serve(url);
      writes.push(options.body);
      if (writes.length === 1) return Response.json({}, { status: 502 });
      const request: unknown = JSON.parse(options.body);
      if (!request || typeof request !== "object" || !("requestId" in request))
        throw new Error("Missing ID");
      return Response.json({
        requestId: request.requestId,
        status: "applied",
        revision: 4,
        snooze: null,
      });
    });
    try {
      updateProjectSnoozes(keys, end, currentProjectSnoozes());
      await connectCore(session);
      expect(await importLocal([group])).toBe("unavailable");
      expect(currentProjectSnoozes().size).toBe(1);
      expect(await importLocal([group])).toBe("saved");
      expect(writes).toHaveLength(2);
      expect(writes[1]).toBe(writes[0]);
      expect(currentProjectSnoozes().size).toBe(0);
      expect(readCore().status).toBe("offline");
      expect([...readCore().deadlines.values()]).toEqual([end]);
    } finally {
      disconnectCore();
      updateProjectSnoozes(keys, null, currentProjectSnoozes());
    }
  });
  it("respects scheduled starts and absolute expiry without a new poll", () => {
    const view = {
      ...projects,
      snoozes: [
        {
          snoozeId: "s",
          members: [member] as const,
          startsAt: generatedAt,
          endsAt: new Date(now + 100).toISOString(),
        },
      ],
    };
    expect(activeRules(view, now - 1).size).toBe(0);
    expect(activeRules(view, now).size).toBe(1);
    expect(activeRules(view, now + 100).size).toBe(0);
  });
});
