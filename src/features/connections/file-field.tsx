"use client";
import { useQuery } from "@tanstack/react-query";
import { Check, FileText, RefreshCw } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/field";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { SqliteFiles } from "@/shared/connection";
import { formatBytes, plural } from "@/shared/format";

const Note = ({ children }: { children: ReactNode }) => <p className="rounded-md border border-dashed border-line-strong px-3 py-3 text-xs leading-5 text-ink-2">{children}</p>;

/** SQLite has no server to dial. The file is on the machine the app runs on, so it's chosen from what's there. */
export function FileField({ value, error, onPick, onType, input }: { value: string; error?: string; onPick: (name: string) => void; onType: (name: string) => void; input: ComponentProps<"input"> }) {
  const { data, error: failed, isPending, isFetching, refetch } = useQuery({ queryKey: ["sqlite-files"], queryFn: ({ signal }) => api<SqliteFiles>("/connections/files", { signal }), retry: false, staleTime: 0 });
  const files = data?.files ?? [];
  return (
    <div className="flex flex-col gap-2.5">
      <Field label="File" error={error} hint="A file in this server's folder for SQLite databases.">
        {(p) => <Input {...p} {...input} onChange={(e) => { input.onChange?.(e); onType(e.target.value); }} placeholder="shop.db" spellCheck={false} autoCapitalize="off" autoComplete="off" className="font-mono text-xs" />}
      </Field>
      <section aria-label="Files on the server">
        <div className="mb-1.5 flex h-7 items-center justify-between gap-3">
          <h3 className="text-xs font-medium text-ink-2">{files.length ? `${plural(files.length, "file")}${data?.more ? " shown, more are there" : " on the server"}` : "On the server"}</h3>
          <Button variant="ghost" size="icon-sm" aria-label="Look again" title="Look again" onClick={() => void refetch()}><RefreshCw className={cn(isFetching && "motion-safe:animate-spin")} /></Button>
        </div>
        {isPending ? <Skeleton className="h-20" /> : failed ? <Note>{errorMessage(failed)}</Note> : files.length ? (
          <ul className="max-h-48 divide-y divide-line overflow-y-auto rounded-md border border-line">
            {files.map((f) => {
              const chosen = f.name === value.trim();
              return (
                <li key={f.name}>
                  <button type="button" aria-pressed={chosen} onClick={() => onPick(f.name)} className={cn("focus-inset flex h-9 w-full items-center gap-2.5 px-2.5 text-left hover:bg-hover pointer-coarse:h-11", chosen && "bg-active")}>
                    {chosen ? <Check className="size-4 shrink-0 text-verdigris" /> : <FileText className="size-4 shrink-0 text-ink-3" />}
                    <span className="truncate font-mono text-xs" title={f.name}>{f.name}</span>
                    <span className="tnum ml-auto shrink-0 text-xs text-ink-3">{formatBytes(f.sizeBytes)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : data?.folder ? (
          <Note>No SQLite files yet. Copy one into <code className="break-all font-mono text-ink">{data.folder}</code>, then look again. <code className="font-mono text-ink">USEQUERY_SQLITE_DIR</code> can name another folder.</Note>
        ) : <Note>No SQLite files yet. Someone who runs this server has to copy the file into its folder, which <code className="font-mono text-ink">USEQUERY_SQLITE_DIR</code> names.</Note>}
      </section>
    </div>
  );
}
