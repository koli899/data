/**
 * Programs in the folder "starters", for people who don't have Node.js but do have one of these. They all do the same:
 * get the download for this computer from this website, keep it, and run it with the line that they are given.
 */
export const STARTERS = [
  { id: "python", label: "Python", needs: "Python 3.7 or later" },
  { id: "java", label: "Java", needs: "Java 11 or later, as a JDK" },
  { id: "csharp", label: "C#", needs: "the .NET 10 SDK or later" },
  { id: "go", label: "Go", needs: "Go 1.18 or later" },
  { id: "rust", label: "Rust", needs: "Rust 1.58 or later" },
  { id: "php", label: "PHP", needs: "PHP 7.4 or later with openssl" },
  { id: "ruby", label: "Ruby", needs: "Ruby 2.6 or later" },
] as const;
export type StarterId = (typeof STARTERS)[number]["id"];
export type Shell = "linux" | "mac" | "powershell";

/** For people who do have Node.js. `file` is the helper's package on this website. */
export const nodeCommand = (site: string, file: string, line: string) => `npx -y ${site}/vendor/local/${file} ${line}`;
/** For the download with Node.js inside, on a Mac or Linux. On Windows it's opened with a double click. */
export const downloadCommand = (file: string, line: string) => `sh ~/Downloads/${file} ${line}`;

/** What to run in a terminal. `line` is what the helper needs to know: the code and the address of this page. */
export function starterCommand(id: StarterId, shell: Shell, site: string, line: string): string {
  const address = (ending: string) => `${site}/vendor/starters/usequery-connect.${ending}`;
  const windows = shell === "powershell";
  // Kept out of the folder that someone happens to be in: a project there can change how a file is run.
  const saved = (ending: string) => (windows ? `"$env:TEMP\\usequery-connect${ending}"` : `~/.cache/usequery-connect/usequery-connect${ending}`);
  // Windows PowerShell has no &&, and calls something else curl.
  const get = (ending: string, run: string) => `${windows ? "curl.exe" : "curl --create-dirs"} -fsSL ${address(ending)} -o ${saved(`.${ending}`)}${windows ? ";" : " &&"} ${run} ${line}`;
  switch (id) {
    // On a Mac, Python from python.org can't open https:// addresses until someone installs its certificates.
    case "python": return shell === "mac" ? `curl -fsSL ${address("py")} | python3 - ${line}`
      // Some hosts turn away the name that Python gives itself.
      : `${windows ? "python" : "python3"} -c "import urllib.request as r; exec(r.urlopen(r.Request('${address("py")}', headers={'User-Agent': 'usequery-connect'})).read())" ${line}`;
    case "php": return `php -d user_agent=usequery-connect -r "eval('?>' . file_get_contents('${address("php")}'));" -- ${line}`;
    case "ruby": return `ruby -ropen-uri -e "eval(URI.open('${address("rb")}').read)" ${line}`;
    case "java": return get("java", `java ${saved(".java")}`);
    case "go": return get("go", `go run ${saved(".go")}`);
    // Without --file, a project in the current folder would be run instead.
    case "csharp": return get("cs", `dotnet run --file ${saved(".cs")} --`);
    case "rust": return windows ? get("rs", `rustc -o ${saved(".exe")} ${saved(".rs")}; & ${saved(".exe")}`) : get("rs", `rustc -o ${saved("")} ${saved(".rs")} && ${saved("")}`);
  }
}
