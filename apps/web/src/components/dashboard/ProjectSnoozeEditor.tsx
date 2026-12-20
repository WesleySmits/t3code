import { T, Var, useGT, useLocale, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ClockIcon,
  EyeIcon,
  MoonIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";
import { usePrimarySettings } from "../../hooks/useSettings";
import { Button } from "../ui/button";
import { DialogHeader, DialogTitle, DialogDescription } from "../ui/dialog";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { projectDeadline, projectEvening, type ProjectDuration } from "./projectSnooze";

interface ProjectChoice {
  id: string;
  title: string;
  count: number;
  running: number;
  blocked: number;
}

function ProjectSwitch({
  project,
  snooze,
  change,
}: {
  project: ProjectChoice;
  snooze: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <div className="min-w-0 flex-1 basis-24">
        <p className="font-medium wrap-anywhere">{project.title}</p>
        <p className="text-xs tabular-nums text-muted-foreground">
          {project.count === 1 ? (
            <T>1 thread</T>
          ) : (
            <T>
              <Var>{project.count}</Var> threads
            </T>
          )}
        </p>
      </div>
      <div
        role="group"
        aria-label={project.title}
        className="flex max-w-full items-center gap-0.5 rounded-lg bg-muted p-0.5"
      >
        <Button
          size="xs"
          variant={snooze ? "ghost-muted" : "outline"}
          aria-pressed={!snooze}
          onClick={() => change(false)}
        >
          <EyeIcon className="max-sm:hidden" />
          <T>Keep visible</T>
        </Button>
        <Button
          size="xs"
          variant={snooze ? "default" : "ghost-muted"}
          aria-pressed={snooze}
          onClick={() => change(true)}
        >
          <MoonIcon className="max-sm:hidden" />
          <T>Snooze</T>
        </Button>
      </div>
    </div>
  );
}

export function ProjectSnoozeEditor({
  projects,
  bulk,
  nowMs,
  save,
  pending,
  close,
}: {
  projects: ProjectChoice[];
  bulk: boolean;
  nowMs: number;
  pending: boolean;
  save: (keys: ReadonlySet<string>, end: number) => void;
  close: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const presets = usePrimarySettings((settings) => settings.snoozePresets);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set());
  const [search, setSearch] = useState("");
  const [duration, setDuration] = useState<ProjectDuration>("sixty");
  const [custom, setCustom] = useState("");
  const query = search.trim().toLocaleLowerCase(locale);
  const matches = projects.filter((p) => p.title.toLocaleLowerCase(locale).includes(query));
  const selected = bulk ? projects.filter((p) => chosen.has(p.id)) : projects;
  const count = selected.length;
  const hidden = selected.reduce((sum, p) => sum + p.count, 0);
  const visible = projects.reduce((sum, p) => sum + p.count, 0) - hidden;
  const running = selected.reduce((sum, p) => sum + p.running, 0);
  const blocked = selected.reduce((sum, p) => sum + p.blocked, 0);
  const choose = (rows: ProjectChoice[], value: boolean) => {
    const next = new Set(chosen);
    for (const row of rows) {
      if (value) next.add(row.id);
      else next.delete(row.id);
    }
    setChosen(next);
  };
  const labels = {
    hour: gt`This hour`,
    sixty: gt`One hour`,
    today: gt`Today`,
    custom: gt`Custom…`,
  };
  const label = (d: ProjectDuration) => (typeof d === "string" ? labels[d] : d.label);
  const evening = projectEvening(new Date(nowMs), presets, m);
  const options: ProjectDuration[] = ["hour", "sixty"];
  if (evening) options.push(evening);
  options.push("today", "custom");
  const format = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  const end = projectDeadline(duration, nowMs, custom);
  const until =
    end === null
      ? ""
      : new Intl.DateTimeFormat(locale, {
          ...(new Date(nowMs).toDateString() === new Date(end).toDateString()
            ? {}
            : { month: "short", day: "numeric" }),
          hour: "numeric",
          minute: "2-digit",
        }).format(end);
  const canAdd = matches.some((p) => !chosen.has(p.id));
  const apply = () => {
    const deadline = projectDeadline(duration, Date.now(), custom);
    if (deadline !== null && count) save(new Set(selected.map((p) => p.id)), deadline);
  };
  return (
    <div
      className={bulk ? "flex min-h-0 flex-col text-sm" : "space-y-3 text-xs"}
      onKeyDown={(event) => {
        if (!bulk && event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      {bulk && (
        <>
          <DialogHeader className="shrink-0">
            <DialogTitle>
              <T>Snooze projects</T>
            </DialogTitle>
            <DialogDescription>
              <T>Choose which projects to hide. Nothing changes until you confirm.</T>
            </DialogDescription>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-32">
                <InputGroup>
                  <InputGroupAddon>
                    <SearchIcon />
                  </InputGroupAddon>
                  <InputGroupInput
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.currentTarget.value)}
                    placeholder={gt`Find a project`}
                    aria-label={gt`Find a project`}
                  />
                </InputGroup>
              </div>
              {canAdd && (
                <Button size="xs" variant="ghost" onClick={() => choose(matches, true)}>
                  {query ? <T>Select matches</T> : <T>Select all</T>}
                </Button>
              )}
              {count > 0 && (
                <Button size="xs" variant="ghost" onClick={() => setChosen(new Set())}>
                  <T>Clear</T>
                </Button>
              )}
            </div>
          </DialogHeader>
          <div className="max-h-[21.5rem] min-h-24 divide-y divide-border/60 overflow-y-auto overscroll-contain border-y border-border/70 bg-background/70 px-6">
            {matches.map((project) => (
              <ProjectSwitch
                key={project.id}
                project={project}
                snooze={chosen.has(project.id)}
                change={(value) => choose([project], value)}
              />
            ))}
            {!matches.length && (
              <p className="py-5 text-muted-foreground">
                <T>No matching projects.</T>
              </p>
            )}
          </div>
        </>
      )}
      <div className={bulk ? "shrink-0 space-y-3 px-6 py-4" : "space-y-2"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium">
            <ClockIcon className="size-4" />
            <T>Snooze until</T>
          </span>
          <Menu>
            <MenuTrigger render={<Button size="sm" variant="outline" />}>
              {label(duration)}
              {end !== null && duration !== "custom" ? " · " + format.format(end) : null}
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {options.map((option) => {
                const wake = projectDeadline(option, nowMs, custom);
                return (
                  <MenuItem
                    key={typeof option === "string" ? option : option.id}
                    onClick={() => setDuration(option)}
                  >
                    {label(option)}
                    {wake !== null && option !== "custom" ? (
                      <span className="ms-auto ps-4 text-muted-foreground">
                        {format.format(wake)}
                      </span>
                    ) : null}
                  </MenuItem>
                );
              })}
            </MenuPopup>
          </Menu>
        </div>
        {duration === "custom" && (
          <Input
            type="datetime-local"
            value={custom}
            aria-label={gt`Wake time`}
            onChange={(event) => setCustom(event.currentTarget.value)}
          />
        )}
      </div>
      <div
        className={
          bulk ? "shrink-0 space-y-2 border-t border-border/70 px-6 py-4 sm:pb-5" : "space-y-2"
        }
      >
        <div role="status" className="space-y-1.5 tabular-nums">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {count ? (
              <strong className="flex items-center gap-1.5 font-medium text-foreground">
                <MoonIcon className="size-4" />
                {hidden === 1 ? (
                  <T>1 thread will be hidden</T>
                ) : (
                  <T>
                    <Var>{hidden}</Var> threads will be hidden
                  </T>
                )}
              </strong>
            ) : (
              <strong className="flex items-center gap-1.5 font-medium">
                <EyeIcon className="size-4" />
                <T>All projects stay visible</T>
              </strong>
            )}
            {bulk && (
              <span className="text-xs text-muted-foreground">
                {count ? (
                  visible === 1 ? (
                    <T>1 stays visible</T>
                  ) : (
                    <T>
                      <Var>{visible}</Var> stay visible
                    </T>
                  )
                ) : (
                  <T>0 selected</T>
                )}
              </span>
            )}
          </div>
          {blocked > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-warning-foreground">
              <TriangleAlertIcon className="size-4" />
              {blocked === 1 ? (
                <T>1 pending request will also be hidden.</T>
              ) : (
                <T>
                  <Var>{blocked}</Var> pending requests will also be hidden.
                </T>
              )}
            </p>
          )}
          {count > 0 && (
            <p className="text-xs text-muted-foreground">
              <T>Includes new threads.</T> {running > 0 ? <T>Runs continuing</T> : null}
              {running > 0 ? " · " + running : null}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button size="sm" variant="ghost" onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button
            size="sm"
            className="max-w-full whitespace-normal"
            disabled={pending || !count || end === null}
            onClick={apply}
          >
            <MoonIcon />
            {!count ? (
              <T>Snooze selected</T>
            ) : end === null ? (
              <T>Choose a future time</T>
            ) : !bulk ? (
              <T>
                Snooze until <Var>{until}</Var>
              </T>
            ) : count === 1 ? (
              <T>
                Snooze 1 project until <Var>{until}</Var>
              </T>
            ) : count === projects.length ? (
              <T>
                Snooze all <Var>{count}</Var> projects until <Var>{until}</Var>
              </T>
            ) : (
              <T>
                Snooze <Var>{count}</Var> projects until <Var>{until}</Var>
              </T>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
