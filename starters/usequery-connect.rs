// Starts the UseQuery helper, which lets a page in your browser open databases on this computer. The page shows the
// whole command. This gets the helper from the page's own website, keeps it in your cache folder and runs it.
// For Rust 1.58 or later. Rust can't open https:// addresses without other packages, so curl does that.
use std::path::{Path, PathBuf};
use std::process::{exit, Command, Stdio};
use std::{env, fs, process};

const WINDOWS: bool = cfg!(windows);

fn system() -> String {
    if WINDOWS {
        return "windows-x64".to_string();
    }
    if cfg!(target_os = "macos") {
        // Asked this way, because a program made for Intel sees an Intel chip on every Mac.
        let chip = Command::new("sysctl").args(["-n", "hw.optional.arm64"]).output();
        let apple = chip.map(|c| c.stdout.starts_with(b"1")).unwrap_or(false);
        return if apple { "mac-arm64" } else { "mac-x64" }.to_string();
    }
    let chip = match env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    format!("{}-{}", env::consts::OS, chip)
}

/// Saves what is at an address and returns its size. curl has said what went wrong if that didn't work.
fn save(address: &str, part: &Path) -> Result<u64, String> {
    let curl = Command::new(if WINDOWS { "curl.exe" } else { "curl" })
        .args(["-fsSL", "-A", "usequery-connect", "-o"]).arg(part).arg(address).stdin(Stdio::null()).status()
        .map_err(|e| format!("This needs curl, which didn't start: {e}"))?;
    // 18 is a download that was cut off. The size tells.
    if !curl.success() && curl.code() != Some(18) {
        return Err(format!("Couldn't get the helper from {address}"));
    }
    fs::metadata(part).map(|m| m.len()).map_err(|e| e.to_string())
}

/// Returns where the helper is, after getting it if it isn't there yet.
fn helper(site: &str, folder: &Path, part: &Path) -> Result<PathBuf, String> {
    let blocked = |_| format!("The helper needs to write to {}, but can't.", folder.display());
    fs::create_dir_all(folder).map_err(blocked)?;
    save(&format!("{site}/vendor/starters/files.txt"), part)?;
    let (list, system) = (fs::read_to_string(part).map_err(|e| e.to_string())?, system());
    let line = list.lines().map(|l| l.split(' ').collect::<Vec<_>>()).find(|l| l[0] == system && l.len() == 3);
    let line = line.ok_or(format!("This website has no helper for this computer ({system})."))?;
    let (name, size) = (line[1], line[2].parse::<u64>().map_err(|e| e.to_string())?);
    let path = folder.join(name);
    if fs::metadata(&path).map(|m| m.len()).ok() != Some(size) {
        println!("Getting the helper ({:.0} MB). This happens only the first time.", size as f64 / 1e6);
        if save(&format!("{site}/vendor/downloads/{name}"), part)? != size {
            return Err("The download was cut off. Run the command again.".to_string());
        }
        fs::rename(part, &path).map_err(blocked)?;
    }
    for old in fs::read_dir(folder).map_err(blocked)?.flatten() {
        // Another start may still be writing to a .part file, and Windows doesn't delete a program that is running.
        if old.path() != path && !old.file_name().to_string_lossy().ends_with(".part") {
            let _ = fs::remove_file(old.path());
        }
    }
    Ok(path)
}

#[cfg(unix)]
fn run(mut command: Command) -> std::io::Error {
    std::os::unix::process::CommandExt::exec(&mut command)
}
#[cfg(not(unix))]
fn run(mut command: Command) -> std::io::Error {
    match command.status() {
        Ok(status) => exit(status.code().unwrap_or(1)),
        Err(error) => error,
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let site = match args.iter().position(|a| a == "--site").and_then(|at| args.get(at + 1)) {
        Some(site) => site.trim_end_matches('/'),
        None => {
            eprintln!("--site needs the address of the page. Copy the whole command from the page.");
            exit(1);
        }
    };
    let set = |name: &str| env::var(name).ok().filter(|v| !v.is_empty());
    let cache = if WINDOWS { set("LOCALAPPDATA") } else { set("XDG_CACHE_HOME").or_else(|| set("HOME").map(|h| h + "/.cache")) };
    let folder = PathBuf::from(cache.unwrap_or_default()).join("usequery-connect").join("files");
    let part = folder.join(format!("{}.part", process::id()));
    let found = helper(site, &folder, &part);
    let _ = fs::remove_file(&part);
    match found {
        Ok(path) => {
            let mut command = if WINDOWS { Command::new(&path) } else { Command::new("sh") };
            if !WINDOWS {
                command.arg(&path);
            }
            command.args(&args);
            eprintln!("The helper didn't start: {}", run(command));
        }
        Err(message) => eprintln!("{message}"),
    }
    exit(1);
}
