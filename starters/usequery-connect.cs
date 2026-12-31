#:property PublishAot=false
// Starts the UseQuery helper, which lets a page in your browser open databases on this computer. The page shows the
// whole command. This gets the helper from the page's own website, keeps it in your cache folder and runs it.
// For .NET 10 or later.
using System.Diagnostics;
using System.Runtime.InteropServices;

string part = "";
int Stop(string message)
{
    if (part != "") File.Delete(part);
    Console.Error.WriteLine(message);
    return 1;
}

int at = Array.IndexOf(args, "--site");
if (at < 0 || at + 1 == args.Length) return Stop("--site needs the address of the page. Copy the whole command from the page.");
string site = args[at + 1].TrimEnd('/'), system;
bool windows = OperatingSystem.IsWindows();
if (windows) system = "windows-x64";
else if (OperatingSystem.IsMacOS())
{
    // Asked this way, because a program made for Intel sees an Intel chip on every Mac.
    using var chip = Process.Start(new ProcessStartInfo("sysctl", ["-n", "hw.optional.arm64"]) { RedirectStandardOutput = true, RedirectStandardError = true })!;
    system = chip.StandardOutput.ReadToEnd().Trim() == "1" ? "mac-arm64" : "mac-x64";
}
else system = "linux-" + RuntimeInformation.OSArchitecture.ToString().ToLowerInvariant();

string? chosen = Environment.GetEnvironmentVariable(windows ? "LOCALAPPDATA" : "XDG_CACHE_HOME");
string cache = string.IsNullOrEmpty(chosen) ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".cache") : chosen;
string folder = Path.Combine(cache, "usequery-connect", "files"), path;
try
{
    Directory.CreateDirectory(folder);
    part = Path.Combine(folder, $"{Environment.ProcessId}.part");
    using var client = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
    client.DefaultRequestHeaders.UserAgent.ParseAdd("usequery-connect");
    string list = await client.GetStringAsync($"{site}/vendor/starters/files.txt");
    string[]? file = list.Split('\n').Select(line => line.Split(' ')).FirstOrDefault(line => line[0] == system);
    if (file is null) return Stop($"This website has no helper for this computer ({system}).");
    long size = long.Parse(file[2]);
    path = Path.Combine(folder, file[1]);
    if (!File.Exists(path) || new FileInfo(path).Length != size)
    {
        Console.WriteLine($"Getting the helper ({Math.Round(size / 1e6)} MB). This happens only the first time.");
        using (var answer = await client.GetAsync($"{site}/vendor/downloads/{file[1]}", HttpCompletionOption.ResponseHeadersRead))
        using (var to = File.Create(part))
        {
            answer.EnsureSuccessStatusCode();
            try { await answer.Content.CopyToAsync(to); }
            catch (Exception error) when (error is HttpRequestException or IOException && to.Length > 0) { } // The size tells.
        }
        if (new FileInfo(part).Length != size) return Stop("The download was cut off. Run the command again.");
        File.Move(part, path, true);
    }
    foreach (string old in Directory.GetFiles(folder))
    {
        // Another start may still be writing to a .part file, and Windows doesn't delete a program that is running.
        if (old != path && !old.EndsWith(".part")) try { File.Delete(old); } catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }
}
catch (Exception error) when (error is HttpRequestException or IOException or UnauthorizedAccessException or InvalidOperationException or UriFormatException)
{
    return Stop($"Couldn't get the helper from {site}: {error.Message}");
}

// The helper gets Ctrl+C too, and closes its connections first.
Console.CancelKeyPress += (_, e) => e.Cancel = true;
using var helper = Process.Start(windows ? new ProcessStartInfo(path, args) : new ProcessStartInfo("sh", [path, .. args]))!;
AppDomain.CurrentDomain.ProcessExit += (_, _) => { if (!helper.HasExited) helper.Kill(true); };
await helper.WaitForExitAsync();
return helper.ExitCode;
