"use client";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { EngineChip } from "@/components/db/glyphs";
import { Button } from "@/components/ui/button";
import { Checkbox, Segmented } from "@/components/ui/controls";
import { Skeleton } from "@/components/ui/feedback";
import { helperJson, helperStatus, type HelperStatus } from "@/lib/local/helper";
import { useLocal } from "@/lib/local/store";
import { cn } from "@/lib/utils";
import type { ConnectionDto } from "@/shared/connection";
import { engineInfo } from "@/shared/engines";
import type { FoundDatabase } from "@/shared/local";
import { ConnectionForm } from "./connection-form";
import { CommandBox, HelperDownload, StarterCommand, type HelperFile } from "./helper-download";
import { STARTERS, type StarterId } from "./starters";

type Preset = ComponentProps<typeof ConnectionForm>["preset"];

/** Safari has long refused calls from a secure page to a program on the same computer. */
const isSafari = () => location.protocol === "https:" && /^((?!chrome|chromium|android|crios|fxios).)*safari/i.test(navigator.userAgent);
const useSafari = () => useSyncExternalStore(() => () => {}, isSafari, () => false);

export function ComputerPanel({ editing, preset, onDone }: { editing?: ConnectionDto; preset?: Preset; onDone: (connection: ConnectionDto) => void }) {
  // The browser asks for permission the first time, and that should follow a click.
  const [asked, setAsked] = useState(false);
  const status = useQuery({
    queryKey: ["helper", "status", asked], queryFn: () => helperStatus(asked), staleTime: 0, gcTime: 0, retry: false,
    refetchInterval: ({ state: { data } }) => (data?.state === "ready" ? 10_000 : data?.state === "ask" ? false : 2_000),
  });
  const [chosen, setChosen] = useState<FoundDatabase | null>(null);
  const ready = status.data?.state === "ready" ? status.data.hello : null;
  const start: Preset = chosen ? { engine: chosen.engine, host: "localhost", port: chosen.port } : (preset ?? { host: "localhost" });

  if (!ready) return <StartHelper status={status.data} writes={Boolean(editing?.allowWrites)} onAsk={() => setAsked(true)} />;
  return (
    <div className="flex flex-col gap-6">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-ok-soft px-3 py-2.5 text-sm">
        <CircleCheck className="size-4 text-ok" /><span className="font-medium text-ok">The helper is running</span>
        <span className="text-xs text-ink-2">Rows and passwords stay on this computer. They never pass through this website&apos;s server.</span>
      </p>
      {!editing && <Found chosen={chosen} onChoose={setChosen} />}
      <ConnectionForm key={editing?.id ?? (chosen ? `${chosen.engine}${chosen.port}` : "typed")} editing={editing} helper={{ writes: ready.writes }} preset={start} onDone={onDone} />
    </div>
  );
}

function Found({ chosen, onChoose }: { chosen: FoundDatabase | null; onChoose: (found: FoundDatabase) => void }) {
  const { data, isPending, isFetching, refetch } = useQuery({ queryKey: ["helper", "found"], queryFn: ({ signal }) => helperJson<FoundDatabase[]>("/found", { signal }), staleTime: Infinity, gcTime: 0, retry: false });
  return (
    <section aria-label="Databases on this computer">
      <div className="mb-1.5 flex h-7 items-center justify-between">
        <h3 className="text-xs font-medium text-ink-2">{data?.length ? "Found on this computer. Choose one, then enter its username and password." : "Found on this computer"}</h3>
        <Button variant="ghost" size="icon-sm" aria-label="Look again" title="Look again" onClick={() => void refetch()}><RefreshCw className={cn(isFetching && "motion-safe:animate-spin")} /></Button>
      </div>
      {isPending ? <Skeleton className="h-11" /> : data?.length ? (
        <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((f) => {
            const active = chosen?.port === f.port, { label } = engineInfo(f.engine);
            return (
              <li key={f.port}>
                <button type="button" aria-pressed={active} onClick={() => onChoose(f)} className={cn("flex w-full items-center gap-2.5 rounded-md border border-line bg-raised px-2.5 py-2 text-left transition-colors hover:border-line-strong", active && "border-ink ring-1 ring-ink hover:border-ink")}>
                  <EngineChip engine={f.engine} color={1} />
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{label}{f.version && ` ${f.version}`}</span><span className="tnum block text-xs text-ink-3">Port {f.port}</span></span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="rounded-md border border-dashed border-line-strong px-3 py-3 text-xs text-ink-2">Nothing answered on the usual ports. If your database uses another one, enter it below.</p>}
    </section>
  );
}

function StartHelper({ status, writes: wanted, onAsk }: { status: HelperStatus | undefined; writes: boolean; onAsk: () => void }) {
  const code = useLocal((s) => (s.owner ? s.codes[s.owner] : undefined));
  const [writes, setWrites] = useState(wanted);
  const [picked, setPicked] = useState<"node" | "none" | StarterId>("node");
  const safari = useSafari();
  const pack = useQuery({ queryKey: ["helper", "package"], queryFn: async () => (await (await fetch("/vendor/local/helper.json")).json()) as { file: string; downloads: HelperFile[] }, staleTime: Infinity });
  const line = code && pack.data ? `${code} --site ${location.origin}${writes ? " --allow-writes" : ""}` : null;
  const files = pack.data?.downloads ?? [];
  // Everything else runs one of the downloads.
  const have = files.length ? picked : "node";
  const state = status?.state;
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <div>
        <h3 className="text-base font-semibold">See your local database in seconds. Its data never leaves your computer.</h3>
        <p className="mt-1 text-sm text-ink-2">A website can&apos;t open a database on your computer by itself, so a small helper does it. This page talks to the helper directly, and rows and passwords never pass through this website&apos;s server.</p>
      </div>
      <p className="hidden rounded-lg bg-warn-soft p-3 text-sm text-ink-2 pointer-coarse:block">This doesn&apos;t work from a phone or a tablet. Open this page on the computer that has the database.</p>
      <ol className="flex flex-col gap-5 text-sm">
        <Step n={1} title={files.length ? "Start the helper on this computer" : "Run this in a terminal on this computer"}>
          {files.length > 0 && (
            <div className="mb-3">
              <p className="mb-1.5 text-xs text-ink-2">Choose one that this computer has. It doesn&apos;t have to be what your project uses.</p>
              <Segmented aria-label="What this computer has" value={have} onValueChange={setPicked} items={[{ value: "node", label: "Node.js" }, ...STARTERS.map((s) => ({ value: s.id, label: s.label })), { value: "none", label: "None of these" }]} className="flex-wrap" />
            </div>
          )}
          {line && have === "none" ? <HelperDownload files={files} line={line} />
          : line && have !== "node" ? <StarterCommand key={have} id={have} line={line} />
          : line ? <CommandBox text={`npx -y ${location.origin}/vendor/local/${pack.data!.file} ${line}`} />
          : pack.isError ? <Note>The helper isn&apos;t part of this copy of the app. Whoever runs it has to build it with <code className="font-mono">pnpm build</code>.</Note> : <Skeleton className="h-16" />}
          {have === "node" ? <p className="mt-2 text-xs text-ink-2">Run it in a terminal. It needs <a href="https://nodejs.org" target="_blank" rel="noreferrer" className="underline underline-offset-2">Node.js</a> 20.19 or later. Keep the terminal open while you use the database.</p>
          : have === "none" && <p className="mt-2 text-xs text-ink-2">Keep that window open while you use the database.</p>}
          <label className="mt-2.5 flex w-fit items-center gap-2 text-xs text-ink-2"><Checkbox checked={writes} onCheckedChange={setWrites} label="Let it change data too" /> Let it change data too. Without this it only reads.</label>
        </Step>
        <Step n={2} title="Come back to this page">
          <div aria-live="polite">
            {state === "ask" ? (
              <div className="flex flex-wrap items-center gap-3"><Button variant="primary" onClick={onAsk}>Connect to the helper</Button><span className="text-xs text-ink-2">Your browser asks if this page may reach apps on this device. Choose Allow.</span></div>
            ) : state === "blocked" ? <Note warn>Your browser doesn&apos;t let this page reach programs on this computer. Open the site settings next to the address, allow access to apps on this device or to the local network, then reload the page.</Note>
            : state === "other" ? <Note warn>A helper is running, but for another page or with another code. Stop it with Ctrl+C, then start it again as shown above.</Note>
            : state === "outdated" ? <Note warn>The helper that&apos;s running is a different version. Stop it with Ctrl+C, then start it again as shown above.</Note>
            : <p className="flex items-center gap-2 text-ink-2"><Loader2 className="size-4 animate-spin text-ink-3" /> Waiting for the helper to start…</p>}
          </div>
          {safari && <p className="mt-2 text-xs text-ink-2">Safari can block this. If nothing happens after you start the helper, use Chrome, Edge or Firefox.</p>}
        </Step>
      </ol>
    </div>
  );
}

export function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="tnum flex size-6 shrink-0 items-center justify-center rounded-full bg-active text-xs font-semibold text-ink-2" aria-hidden>{n}</span>
      <div className="min-w-0 flex-1"><p className="mb-2 mt-0.5 font-medium">{title}</p>{children}</div>
    </li>
  );
}
const Note = ({ warn, children }: { warn?: boolean; children: ReactNode }) => (
  <p className={cn("flex gap-2 rounded-lg p-3 text-xs leading-5 text-ink-2", warn ? "bg-warn-soft" : "border border-dashed border-line-strong")}>{warn && <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" />}<span>{children}</span></p>
);
