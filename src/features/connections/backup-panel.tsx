"use client";
import { useMutation } from "@tanstack/react-query";
import { FileUp, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api";
import { importBackup } from "@/lib/local/copies";
import { keepHere } from "@/lib/local/router";
import { cn } from "@/lib/utils";
import type { ConnectionDto } from "@/shared/connection";
import { formatBytes, plural } from "@/shared/format";
import { newLocalId, type SkippedStep } from "@/shared/local";

type Stage =
  | { is: "waiting"; problem?: string }
  | { is: "loading"; file: File; share: number }
  | { is: "partly"; open: () => Promise<void>; skipped: SkippedStep[]; more: number };

export function BackupPanel({ onDone }: { onDone: (connection: ConnectionDto) => void }) {
  const [stage, setStage] = useState<Stage>({ is: "waiting" });
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const job = useRef<AbortController>(null);
  useEffect(() => () => job.current?.abort(), []);

  const load = async (file: File | undefined) => {
    if (!file) return;
    job.current?.abort();
    const { signal } = (job.current = new AbortController());
    setStage({ is: "loading", file, share: 0 });
    const id = newLocalId();
    try {
      const { data, extensions, skipped, more } = await importBackup(id, file, (share) => { if (!signal.aborted) setStage({ is: "loading", file, share }); }, signal);
      if (signal.aborted) return;
      const name = file.name.replace(/(\.(sql|dump|txt|gz))+$/i, "") || file.name;
      // Once it's saved, the page can change to the list and take this panel away.
      const save = async () => onDone(await keepHere(id, "copy", { name, database: file.name, color: 5 }, { data, extensions }));
      if (skipped.length) setStage({ is: "partly", open: save, skipped, more });
      else await save();
    } catch (error) {
      if (!signal.aborted) setStage({ is: "waiting", problem: errorMessage(error) });
    }
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <div>
        <h3 className="text-base font-semibold">Open a backup without a database server</h3>
        <p className="mt-1 text-sm text-ink-2">A real PostgreSQL runs inside this browser and loads your file. You get a copy to browse and query, so nothing can happen to the original. The file isn&apos;t uploaded.</p>
      </div>
      {stage.is === "partly" ? <Partly {...stage} onAgain={() => setStage({ is: "waiting" })} /> : stage.is === "loading" ? (
        <div className="rounded-lg border border-line bg-canvas p-5" role="status">
          <p className="flex justify-between gap-4 text-sm"><span className="truncate font-medium">{stage.file.name}</span><span className="tnum text-ink-3">{stage.share ? `${Math.round(stage.share * 100)}%` : formatBytes(stage.file.size)}</span></p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-active"><div className="h-full rounded-full bg-verdigris transition-[width] duration-300" style={{ width: `${Math.max(2, stage.share * 100)}%` }} /></div>
          <div className="mt-3 flex items-center justify-between gap-4"><p className="text-xs text-ink-2">{stage.share === 0 ? "Starting PostgreSQL in this browser…" : stage.share < 1 ? "Loading tables and rows…" : "Saving the copy…"}</p>{stage.share < 1 && <Button size="sm" onClick={() => { job.current?.abort(); setStage({ is: "waiting" }); }}>Cancel</Button>}</div>
        </div>
      ) : (
        <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void load(e.dataTransfer.files[0]); }}
          className={cn("flex flex-col items-center gap-3 rounded-lg border border-dashed border-line-strong bg-canvas px-6 py-10 text-center transition-colors", over && "border-verdigris bg-verdigris-soft")}>
          <FileUp className="size-6 text-ink-3" strokeWidth={1.5} />
          <p className="text-sm font-medium">Drop a PostgreSQL backup here</p>
          <input ref={input} type="file" accept=".sql,.gz,.dump,.txt" className="hidden" aria-label="Backup file" onChange={(e) => { const [file] = e.target.files ?? []; e.target.value = ""; void load(file); }} />
          <Button onClick={() => input.current?.click()}>Choose a file</Button>
          <p className="text-xs text-ink-3">Plain SQL, also compressed as .sql.gz, up to 200 MB</p>
        </div>
      )}
      {stage.is === "waiting" && stage.problem && <p role="alert" className="flex gap-2 rounded-lg bg-danger-soft p-3 text-sm text-ink-2"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" />{stage.problem}</p>}
      {stage.is === "waiting" && <p className="text-xs text-ink-2">To make one, run <code className="select-all rounded bg-active px-1.5 py-0.5 font-mono text-ink">pg_dump your-database &gt; backup.sql</code> in a terminal. The copy stays in this browser until you delete it.</p>}
    </div>
  );
}

/** Most of it worked. What didn't is worth knowing before someone looks for it. */
function Partly({ open, skipped, more, onAgain }: Extract<Stage, { is: "partly" }> & { onAgain: () => void }) {
  const save = useMutation({ mutationFn: open, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg bg-warn-soft p-3">
        <p className="flex items-center gap-1.5 text-sm font-medium text-warn"><TriangleAlert className="size-4" /> Loaded, but {plural(skipped.length + more, "statement")} had to be left out</p>
        <ul className="mt-2 max-h-56 divide-y divide-line overflow-y-auto text-xs">
          {skipped.map((s, i) => <li key={i} className="py-2"><code className="block truncate font-mono text-ink" title={s.sql}>{s.sql}</code><span className="text-ink-2">{s.reason}</span></li>)}
          {more > 0 && <li className="py-2 text-ink-2">And {more} more.</li>}
        </ul>
      </div>
      <div className="flex gap-2"><Button variant="primary" size="lg" loading={save.isPending} onClick={() => save.mutate()}>Open the copy</Button><Button size="lg" onClick={onAgain}>Choose another file</Button></div>
    </div>
  );
}
