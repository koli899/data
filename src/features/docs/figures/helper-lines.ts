import { downloadCommand, nodeCommand, starterCommand, type Shell, type StarterId } from "@/features/connections/starters";

export type Place = Shell;
export type Choice = "node" | StarterId | "none";
type Package = { file: string; downloads: { system: string; file: string }[] };

/** What stands in for the code, which is private, and for the address until the page knows its own. */
export const EXAMPLE = { code: "YOUR-CODE", site: "https://usequery.example.com" };

const SYSTEM: Record<Place, string> = { powershell: "windows-x64", mac: "mac-arm64", linux: "linux-x64" };

/** Made by the same functions as the command in the app, so the two can't differ. */
export function commandFor(choice: Choice, place: Place, site: string, pack?: Package): string {
  const line = `${EXAMPLE.code} --site ${site}`;
  if (choice === "node") return nodeCommand(site, pack?.file ?? "usequery-connect.tgz", line);
  if (choice !== "none") return starterCommand(choice, place, site, line);
  if (place === "powershell") return line;
  return downloadCommand(pack?.downloads.find((d) => d.system === SYSTEM[place])?.file ?? `usequery-connect-${SYSTEM[place]}.sh`, line);
}

/** Where the line goes. */
export const WHERE: Record<"language" | "none", Record<Place, string>> = {
  language: {
    powershell: "Run it in PowerShell. If you work in WSL, choose Linux and run it there.",
    mac: "Run it in Terminal.",
    linux: "Run it in a terminal.",
  },
  none: {
    powershell: "Open the downloaded file first. Then paste this line into its window and press Enter.",
    mac: "Run it in Terminal after the download. On a Mac with an Intel chip the name of the file is different.",
    linux: "Run it in a terminal after the download.",
  },
};
