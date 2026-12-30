"use client";
import { Database, FileText, Laptop, LockKeyhole, Server } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { BRAND } from "@/shared/brand";
import { cn } from "@/lib/utils";

export type PathState = "idle" | "testing" | "ok" | "failed";

function Stop({ icon, title, note, active }: { icon: ReactNode; title: string; note: ReactNode; active?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg border border-line bg-raised text-ink-3 transition-colors duration-300 [&_svg]:size-4.5", active && "border-verdigris-line text-verdigris")}>{icon}</div>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-ink-3">{note}</p>
      </div>
    </div>
  );
}

/** The wire between two stops: flowing while dialling, solid when up, visibly cut when it failed. */
function Wire({ state }: { state: PathState }) {
  const color = state === "ok" ? "var(--verdigris)" : state === "failed" ? "var(--danger)" : "var(--line-strong)";
  return (
    <div className="ml-5 h-14 w-px">
      <svg width="24" height="56" className="-ml-3 overflow-visible" aria-hidden>
        <motion.path d="M12 4 V22" stroke={color} strokeWidth="1.5" strokeLinecap="round" fill="none"
          strokeDasharray={state === "testing" ? "4 4" : undefined} className={state === "testing" ? "animate-[edge-flow_0.7s_linear_infinite]" : undefined} />
        <motion.path d="M12 22 V34" stroke={color} strokeWidth="1.5" fill="none" initial={false} animate={{ opacity: state === "failed" ? 0 : 1, pathLength: state === "failed" ? 0 : 1 }}
          strokeDasharray={state === "testing" ? "4 4" : undefined} className={state === "testing" ? "animate-[edge-flow_0.7s_linear_infinite]" : undefined} />
        <path d="M12 34 V52" stroke={color} strokeWidth="1.5" strokeLinecap="round" fill="none"
          strokeDasharray={state === "testing" ? "4 4" : undefined} className={state === "testing" ? "animate-[edge-flow_0.7s_linear_infinite]" : undefined} />
        <AnimatePresence>
          {state === "failed" && (
            <motion.path key="x" d="M8 24 L16 32 M16 24 L8 32" stroke="var(--danger)" strokeWidth="1.75" strokeLinecap="round" initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} />
          )}
          {state === "ok" && <motion.circle key="dot" cx="12" r="3" fill="var(--verdigris)" initial={{ cy: 4, opacity: 0 }} animate={{ cy: [4, 52], opacity: [0, 1, 0] }} transition={{ duration: 0.8, ease: "easeInOut" }} />}
        </AnimatePresence>
      </svg>
    </div>
  );
}

export function ConnectionPath({ state, helper, file, host, database, encrypted }: { state: PathState; /** Through the helper on this computer, not through the server. */ helper: boolean; /** The database is a file on the server itself. */ file: boolean; host: string; database: string; encrypted: boolean | null }) {
  return (
    <div>
      <Stop icon={<Laptop />} title="This browser" note={helper ? "Talks to the helper directly" : "Never talks to the database"} />
      <div className="ml-5 h-7 w-px bg-line-strong" />
      <Stop icon={<LockKeyhole />} title={helper ? "Helper on this computer" : `${BRAND.name} server`} note={helper ? "Holds the password in memory" : file ? "Opens only its own folder" : "Holds the encrypted password"} active={state === "ok"} />
      <Wire state={state} />
      {file ? <Stop icon={state === "ok" ? <Database /> : <FileText />} title={database || "Your SQLite file"} note={database ? "On the same machine" : "Waiting for a file"} active={state === "ok"} /> :
      <Stop icon={state === "ok" ? <Database /> : <Server />} title={host || "Your database server"} note={state === "ok" ? `${database}${encrypted === null ? "" : encrypted ? ", encrypted" : ", not encrypted"}` : database || "Waiting for details"} active={state === "ok"} />}
    </div>
  );
}
