# Starts the UseQuery helper, which lets a page in your browser open databases on this computer. The page shows the
# whole command. This gets the helper from the page's own website, keeps it in your cache folder and runs it.
# For Python 3.7 or later.
import os, platform, shutil, ssl, subprocess, sys, urllib.error, urllib.request

windows = os.name == "nt"
args = sys.argv[1:]
if "--site" not in args[:-1]:
    sys.exit("--site needs the address of the page. Copy the whole command from the page.")
site = args[args.index("--site") + 1].rstrip("/")


def system():
    if windows:
        return "windows-x64"
    if platform.system() == "Darwin":
        # Asked this way, because a program made for Intel sees an Intel chip on every Mac.
        chip = subprocess.run(["sysctl", "-n", "hw.optional.arm64"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout
        return "mac-arm64" if chip.strip() == b"1" else "mac-x64"
    return "linux-" + {"x86_64": "x64", "aarch64": "arm64"}.get(platform.machine(), platform.machine())


def save(address, path):
    request = urllib.request.Request(address, headers={"User-Agent": "usequery-connect"})
    try:
        with urllib.request.urlopen(request, timeout=30) as answer, open(path, "wb") as file:
            shutil.copyfileobj(answer, file)
    except urllib.error.URLError as error:
        # On a Mac, Python from python.org has no certificates until someone installs them. curl uses the ones of the Mac.
        if not isinstance(error.reason, ssl.SSLCertVerificationError) or not shutil.which("curl"):
            raise
        subprocess.run(["curl", "-fsSL", "-o", path, address], check=True)


cache = os.environ.get("LOCALAPPDATA") if windows else os.environ.get("XDG_CACHE_HOME") or os.path.expanduser("~/.cache")
folder = os.path.join(cache, "usequery-connect", "files")
part = os.path.join(folder, "%d.part" % os.getpid())
try:
    os.makedirs(folder, exist_ok=True)
    save(site + "/vendor/starters/files.txt", part)
    with open(part) as file:
        files = {line.split()[0]: line.split()[1:] for line in file if line.strip()}
    if system() not in files:
        sys.exit("This website has no helper for this computer (%s)." % system())
    name, size = files[system()][0], int(files[system()][1])
    path = os.path.join(folder, name)
    if not os.path.exists(path) or os.path.getsize(path) != size:
        print("Getting the helper (%d MB). This happens only the first time." % round(size / 1e6), flush=True)
        save(site + "/vendor/downloads/" + name, part)
        if os.path.getsize(part) != size:
            sys.exit("The download was cut off. Run the command again.")
        os.replace(part, path)
    for old in os.listdir(folder):
        # Another start may still be writing to a .part file, and Windows doesn't delete a program that is running.
        if old != name and not old.endswith(".part"):
            try:
                os.remove(os.path.join(folder, old))
            except OSError:
                pass
except (OSError, subprocess.CalledProcessError) as error:
    sys.exit("Couldn't get the helper from %s: %s" % (site, error))
finally:
    if os.path.exists(part):
        os.remove(part)

if not windows:
    os.execvp("sh", ["sh", path] + args)
helper = subprocess.Popen([path] + args)
while True:
    try:
        sys.exit(helper.wait())
    except KeyboardInterrupt:
        pass  # The helper got it too, and closes its connections first.
