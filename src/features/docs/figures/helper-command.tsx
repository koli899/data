"use client";
import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { Segmented } from "@/components/ui/controls";
import { CopyButton } from "@/components/ui/feedback";
import { useHelperPackage } from "@/features/connections/helper-download";
import { commandFor, EXAMPLE, WHERE, type Choice, type Place } from "./helper-lines";

const PLACES: { value: Place; label: string }[] = [{ value: "powershell", label: "Windows" }, { value: "mac", label: "Mac" }, { value: "linux", label: "Linux" }];
/** One choice for the whole page: someone on Windows wants to see Windows everywhere. */
const usePlace = create<{ picked: Place | null }>(() => ({ picked: null }));

const never = () => () => {};
const guess = (): Place => (/windows/i.test(navigator.userAgent) ? "powershell" : /mac os/i.test(navigator.userAgent) ? "mac" : "linux");

/** Options stay in one piece, and the code stands out. */
const PARTS = new RegExp(`(${EXAMPLE.code}|--[a-z]+(?:-[a-z]+)*)`);

/** The command for one language, the same one that the app shows. Only the code is missing: that's private. */
export function HelperCommand({ choice }: { choice: Choice }) {
  const site = useSyncExternalStore(never, () => location.origin, () => EXAMPLE.site);
  const guessed = useSyncExternalStore(never, guess, () => "linux" as const);
  const picked = usePlace((s) => s.picked);
  const pack = useHelperPackage();
  const place = picked ?? guessed;
  const command = commandFor(choice, place, site, pack.data);
  return (
    <figure className="docs-code">
      <figcaption className="py-1.5">
        <Segmented aria-label="Your computer" value={place} onValueChange={(value) => usePlace.setState({ picked: value })} items={PLACES} />
        <CopyButton value={command} label="Copy the command" />
      </figcaption>
      <pre className="whitespace-pre-wrap! break-words"><code>{command.split(PARTS).map((part, i) => (part === EXAMPLE.code ? <mark key={i} className="docs-fill-in">{part}</mark> : part.startsWith("--") ? <span key={i} className="whitespace-nowrap">{part}</span> : part))}</code></pre>
      <p className="border-t border-line px-4 py-2.5 text-sm text-ink-2">{WHERE[choice === "none" ? "none" : "language"][place]}</p>
    </figure>
  );
}
