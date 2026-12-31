"use client";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CopyButton, Skeleton } from "@/components/ui/feedback";
import { Select } from "@/components/ui/select";
import { formatBytes } from "@/shared/format";
import { downloadCommand, STARTERS, starterCommand, type StarterId } from "./starters";

/** One file for each system, with Node.js inside. Made by "pnpm build:downloads". */
export type HelperFile = { system: string; file: string; bytes: number };
/** What this website has to offer: the package for Node.js, and the downloads if they were built. */
export const useHelperPackage = () => useQuery({ queryKey: ["helper", "package"], queryFn: async () => (await (await fetch("/vendor/local/helper.json")).json()) as { file: string; downloads: HelperFile[] }, staleTime: Infinity });

const LABELS: Record<string, string> = {
  "windows-x64": "Windows", "mac-arm64": "Mac with an Apple chip", "mac-x64": "Mac with an Intel chip", "linux-x64": "Linux", "linux-arm64": "Linux on ARM",
};

/** Only Chrome and Edge tell which chip a Mac has. Everyone can still choose, and the wrong file says so when it starts. */
async function guessSystem(): Promise<string> {
  const { userAgent, userAgentData } = navigator as Navigator & { userAgentData?: { getHighEntropyValues: (hints: string[]) => Promise<{ architecture?: string }> } };
  const chip = (await userAgentData?.getHighEntropyValues(["architecture"]).catch(() => null))?.architecture;
  if (/windows/i.test(userAgent)) return "windows-x64";
  if (/mac os/i.test(userAgent)) return chip === "x86" ? "mac-x64" : "mac-arm64";
  return chip === "arm" || /aarch64|arm64/i.test(userAgent) ? "linux-arm64" : "linux-x64";
}

const useSystem = () => useQuery({ queryKey: ["system"], queryFn: guessSystem, staleTime: Infinity }).data;

/** What to copy, in a box that breaks long lines. */
export function CommandBox({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-line bg-canvas p-3">
      <code className="min-w-0 flex-1 select-all break-all font-mono text-xs leading-5">{text}</code>
      <CopyButton value={text} label="Copy" showLabel />
    </div>
  );
}

/** For people without Node.js who have another language. */
export function StarterCommand({ id, line }: { id: StarterId; line: string }) {
  const system = useSystem();
  const [wsl, setWsl] = useState(false);
  if (!system) return <Skeleton className="h-16" />;
  const windows = system.startsWith("windows"), shell = windows && !wsl ? "powershell" : system.startsWith("mac") ? "mac" : "linux";
  const command = starterCommand(id, shell, location.origin, line);
  // Macs and Windows come with it.
  const curl = shell === "linux" && command.startsWith("curl") ? " and curl" : "";
  return (
    <>
      <CommandBox text={command} />
      <p className="mt-2 text-xs text-ink-2">Run it in {shell === "powershell" ? "PowerShell" : "a terminal"}. It needs {STARTERS.find((s) => s.id === id)!.needs}{curl}. Keep that window open while you use the database.</p>
      {windows && <button type="button" onClick={() => setWsl(!wsl)} className="mt-1 text-xs text-ink-2 underline underline-offset-2 hover:text-ink">{wsl ? "Show it for PowerShell" : "Show it for WSL"}</button>}
    </>
  );
}

/** For people who have none of those. `line` is what the helper needs to know: the code and the address of this page. */
export function HelperDownload({ files, line }: { files: HelperFile[]; line: string }) {
  const guess = useSystem();
  const [picked, setPicked] = useState<string>();
  const chosen = files.find((f) => f.system === (picked ?? guess)) ?? files[0];
  const windows = chosen.system.startsWith("windows");
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex flex-wrap gap-2">
          <Select value={chosen.system} onValueChange={setPicked} options={files.map((f) => ({ value: f.system, label: LABELS[f.system] ?? f.system }))} aria-label="Your computer" className="w-56" />
          <Button asChild variant="primary"><a href={`/vendor/downloads/${chosen.file}`} download><Download /> Download</a></Button>
        </div>
        <p className="mt-2 text-xs text-ink-2">One file, {formatBytes(chosen.bytes)}. Nothing else to install. If you downloaded it before, use that one.</p>
      </div>
      {windows ? (
        <div>
          <p className="mb-2">Open the file, paste this line into its window, and press Enter:</p>
          <CommandBox text={line} />
          <p className="mt-2 text-xs text-ink-2">Windows doesn&apos;t know who made this file and may stop it. To open it anyway, choose More info, then Run anyway.</p>
        </div>
      ) : (
        <div>
          <p className="mb-2">Then run this in a terminal:</p>
          <CommandBox text={downloadCommand(chosen.file, line)} />
          <p className="mt-2 text-xs text-ink-2">If your browser saved it somewhere else, change the first part to where it is.</p>
        </div>
      )}
    </div>
  );
}
