"use client";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/feedback";
import { ApiError, errorMessage } from "@/lib/api";
import { useActiveConnection } from "@/lib/hooks";
import { useReconnect, useSnapshot } from "@/lib/queries";
import { CONNECTION_STATES, hasSettings, type ConnectionDto } from "@/shared/connection";
import type { DatabaseSnapshot } from "@/shared/metadata";

/** Shows a page only once the schema is known, and one clear way out when it isn't. */
export function SnapshotGate({ skeleton, children }: { skeleton: ReactNode; children: (snapshot: DatabaseSnapshot, connection: ConnectionDto) => ReactNode }) {
  const { connection, connections, complete } = useActiveConnection();
  const snapshot = useSnapshot(connection?.id);
  const reconnect = useReconnect();
  if (!connection) {
    if (!connections.length || !complete) return skeleton;
    return <ErrorState title="Connection not found" className="h-full" action={<Button asChild variant="primary"><Link href="/connections">See your connections</Link></Button>}>It may have been deleted, or it belongs to another account.</ErrorState>;
  }
  if (snapshot.data) return children(snapshot.data, connection);
  if (snapshot.isError && !snapshot.isFetching) {
    const state = snapshot.error instanceof ApiError ? snapshot.error.detail.state : undefined;
    return (
      <ErrorState
        className="h-full"
        title={state ? CONNECTION_STATES[state].label : "The schema couldn't be read"}
        retrying={reconnect.isPending}
        onRetry={() => reconnect.mutate(connection.id, { onSettled: () => void snapshot.refetch() })}
        action={hasSettings(connection) && <Button asChild><Link href={`/connections?edit=${connection.id}`}>{state === "helper_missing" || state === "helper_blocked" ? "Start the helper" : state === "locked" ? "Enter the password" : "Edit connection"}</Link></Button>}
      >
        {errorMessage(snapshot.error)}
      </ErrorState>
    );
  }
  return <>{skeleton}<SlowNotice connection={connection} /></>;
}

/** Quiet for a moment, then says why the wait is long. */
function SlowNotice({ connection: { isSample, local } }: { connection: ConnectionDto }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 1600);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <p role="status" className="absolute bottom-6 left-1/2 z-20 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2.5 rounded-lg bg-raised px-3.5 py-2.5 text-sm shadow-pop duration-300 animate-in fade-in-0 slide-in-from-bottom-2">
      <Loader2 className="size-4 shrink-0 animate-spin text-ink-3" />
      {isSample ? "Preparing the sample database. The first time takes about 15 seconds." : local === "copy" ? "Starting PostgreSQL in this browser and opening your copy." : "Reading the schema. Large databases take a little longer."}
    </p>
  );
}
