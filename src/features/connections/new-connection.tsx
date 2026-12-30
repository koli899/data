"use client";
import { FileUp, Laptop, Server, Waypoints, type LucideIcon } from "lucide-react";
import { useState, type ComponentProps } from "react";
import { useUrlState } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import type { ConnectionDto } from "@/shared/connection";
import { BackupPanel } from "./backup-panel";
import { ComputerPanel } from "./computer-panel";
import { ConnectionForm } from "./connection-form";
import { StructurePanel } from "./structure-panel";

const WAYS: { id: string; icon: LucideIcon; title: string; note: string }[] = [
  { id: "address", icon: Server, title: "By address", note: "A server on the internet or your network" },
  { id: "computer", icon: Laptop, title: "On this computer", note: "A live database, through a small helper" },
  { id: "structure", icon: Waypoints, title: "Paste the structure", note: "The diagram only, nothing to install" },
  { id: "backup", icon: FileUp, title: "Drop a backup", note: "A .sql file, opened in this browser" },
];

/** Four ways to a database. The first goes through the app's server, and the others never do. */
export function NewConnection({ onDone }: { onDone: (connection: ConnectionDto) => void }) {
  const [params, setParams] = useUrlState();
  const [preset, setPreset] = useState<ComponentProps<typeof ConnectionForm>["preset"]>();
  const way = WAYS.find((w) => w.id === params.get("how"))?.id ?? "address";
  const go = (id: string) => setParams({ how: id === "address" ? null : id });
  return (
    <div>
      <div role="radiogroup" aria-label="Where the database is" className="mb-7 grid grid-cols-2 gap-1.5 p-px lg:grid-cols-4">
        {WAYS.map((w) => (
          <button key={w.id} type="button" role="radio" aria-checked={way === w.id} onClick={() => { setPreset(undefined); go(w.id); }}
            className={cn("flex flex-col items-start gap-0.5 rounded-md border border-line bg-raised p-2.5 text-left transition-colors hover:border-line-strong", way === w.id && "border-ink ring-1 ring-ink hover:border-ink")}>
            <span className="flex items-center gap-2 text-sm font-medium"><w.icon className="size-4 shrink-0 text-ink-3" />{w.title}</span>
            <span className="text-xs text-ink-3">{w.note}</span>
          </button>
        ))}
      </div>
      {way === "address" && <ConnectionForm onDone={onDone} onLocal={(values) => { setPreset(values); go("computer"); }} />}
      {way === "computer" && <ComputerPanel preset={preset} onDone={onDone} />}
      {way === "structure" && <StructurePanel onDone={onDone} />}
      {way === "backup" && <BackupPanel onDone={onDone} />}
    </div>
  );
}
