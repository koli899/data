"use client";
import { useMutation } from "@tanstack/react-query";
import { CircleCheck, FileText } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { SqlCode } from "@/components/db/sql-code";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/field";
import { errorMessage } from "@/lib/api";
import { keepHere } from "@/lib/local/router";
import type { ConnectionDto } from "@/shared/connection";
import { plural } from "@/shared/format";
import { newLocalId } from "@/shared/local";
import { readStructure, STRUCTURE_SQL, type PastedStructure } from "@/shared/structure-paste";
import { Step } from "./computer-panel";

export function StructurePanel({ onDone }: { onDone: (connection: ConnectionDto) => void }) {
  const [found, setFound] = useState<PastedStructure | null>(null);
  const [problem, setProblem] = useState<string>();
  const [name, setName] = useState("");
  const file = useRef<HTMLInputElement>(null);

  const take = (text: string) => {
    setProblem(undefined);
    if (!text.trim()) return;
    try {
      const structure = readStructure(text);
      if (!structure.snapshot.tables.length) return setProblem("This database has no tables that your user can see.");
      setFound(structure);
      setName((before) => before || structure.snapshot.database.slice(0, 60));
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };
  const save = useMutation({
    mutationFn: (s: PastedStructure) => keepHere(newLocalId(), "structure", { name: name.trim() || s.snapshot.database, database: s.snapshot.database, color: 3 }, s),
    onSuccess: onDone,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (found) save.mutate(found); };

  return (
    <form onSubmit={submit} className="mx-auto flex max-w-2xl flex-col gap-5">
      <div>
        <h3 className="text-base font-semibold">See your tables and how they relate, without connecting</h3>
        <p className="mt-1 text-sm text-ink-2">Run one query in your PostgreSQL database and paste what it returns. It reads the names of tables, columns and keys. It doesn&apos;t read rows, and what you paste stays in this browser.</p>
      </div>
      <ol className="flex flex-col gap-5 text-sm">
        <Step n={1} title="Run this query in your database">
          <div className="relative overflow-hidden rounded-lg border border-line bg-canvas">
            <SqlCode sql={`${STRUCTURE_SQL.slice(0, 420)}…`} className="max-h-24 overflow-hidden p-3 pr-24" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-canvas" />
            <CopyButton variant="secondary" value={STRUCTURE_SQL} label="Copy query" showLabel className="absolute right-2 top-2" />
          </div>
          <p className="mt-2 text-xs text-ink-2">Use any tool, such as pgAdmin, DBeaver or psql. In psql, end the query with <code className="font-mono text-ink">\g structure.txt</code> instead of the semicolon to save the result to a file.</p>
        </Step>
        <Step n={2} title="Paste the result">
          {found ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-ok-soft p-3">
                <CircleCheck className="size-4 text-ok" />
                <span className="font-medium text-ok">{found.snapshot.database}</span>
                <span className="tnum text-xs text-ink-2">{plural(found.snapshot.tables.length, "table")}, {plural(found.snapshot.relations.length, "relationship")}, PostgreSQL {found.snapshot.version}</span>
                <button type="button" onClick={() => setFound(null)} className="ml-auto text-xs font-medium underline underline-offset-4">Paste another</button>
              </div>
              <Field label="Name">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />}</Field>
              <Button type="submit" variant="primary" size="lg" loading={save.isPending} className="self-start">Open the diagram</Button>
            </div>
          ) : (<>
            <Field label="Result of the query" error={problem}>
              {(p) => <Textarea {...p} spellCheck={false} className="min-h-28 font-mono text-xs" placeholder='{"usequery": 1, "info": [ … ]}' onChange={(e) => take(e.target.value)} />}
            </Field>
            <input ref={file} type="file" className="hidden" aria-label="File with the result" onChange={(e) => { const [chosen] = e.target.files ?? []; e.target.value = ""; if (chosen) void chosen.text().then(take); }} />
            <Button size="sm" className="mt-2.5" onClick={() => file.current?.click()}><FileText /> Choose a file instead</Button>
          </>)}
        </Step>
      </ol>
    </form>
  );
}
