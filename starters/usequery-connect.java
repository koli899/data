// Starts the UseQuery helper, which lets a page in your browser open databases on this computer. The page shows the
// whole command. This gets the helper from the page's own website, keeps it in your cache folder and runs it.
// For Java 11 or later.
import java.io.File;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

class UseQueryConnect {
    static final boolean WINDOWS = System.getProperty("os.name").startsWith("Windows");
    // By itself it asks for HTTP/2, and some servers hang up on that when the address starts with http://.
    static final HttpClient CLIENT = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).followRedirects(HttpClient.Redirect.NORMAL).build();
    static Path part;

    static void stop(String message) throws IOException {
        if (part != null) Files.deleteIfExists(part);
        System.err.println(message);
        System.exit(1);
    }

    static String system() throws Exception {
        if (WINDOWS) return "windows-x64";
        if (System.getProperty("os.name").startsWith("Mac")) {
            // Asked this way, because a program made for Intel sees an Intel chip on every Mac.
            Process chip = new ProcessBuilder("sysctl", "-n", "hw.optional.arm64").start();
            return new String(chip.getInputStream().readAllBytes()).trim().equals("1") ? "mac-arm64" : "mac-x64";
        }
        String chip = System.getProperty("os.arch");
        return "linux-" + Map.of("amd64", "x64", "aarch64", "arm64").getOrDefault(chip, chip);
    }

    static void save(String address) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create(address)).header("User-Agent", "usequery-connect").build();
        // It would write over what is there without emptying it first.
        Files.deleteIfExists(part);
        int status = CLIENT.send(request, answer -> answer.statusCode() == 200 ? HttpResponse.BodySubscribers.ofFile(part) : HttpResponse.BodySubscribers.replacing(part)).statusCode();
        if (status != 200) throw new IOException("the website answered " + status);
    }

    public static void main(String[] args) throws Exception {
        int at = List.of(args).indexOf("--site");
        if (at < 0 || at + 1 == args.length) stop("--site needs the address of the page. Copy the whole command from the page.");
        String site = args[at + 1].replaceAll("/+$", "");
        String system = system(), chosen = System.getenv("XDG_CACHE_HOME");
        Path cache = WINDOWS ? Path.of(System.getenv("LOCALAPPDATA")) : chosen == null || chosen.isEmpty() ? Path.of(System.getProperty("user.home"), ".cache") : Path.of(chosen);
        Path folder = cache.resolve("usequery-connect").resolve("files"), path = null;
        try {
            Files.createDirectories(folder);
            part = folder.resolve(ProcessHandle.current().pid() + ".part");
            save(site + "/vendor/starters/files.txt");
            String[] file = Files.readAllLines(part).stream().map(line -> line.split(" ")).filter(line -> line[0].equals(system)).findFirst().orElse(null);
            if (file == null) stop("This website has no helper for this computer (" + system + ").");
            long size = Long.parseLong(file[2]);
            path = folder.resolve(file[1]);
            if (!Files.exists(path) || Files.size(path) != size) {
                System.out.println("Getting the helper (" + Math.round(size / 1e6) + " MB). This happens only the first time.");
                try {
                    save(site + "/vendor/downloads/" + file[1]);
                } catch (IOException error) {
                    // It says so in many ways when the other side hangs up. The size tells.
                    if (!Files.exists(part)) throw error;
                }
                if (Files.size(part) != size) stop("The download was cut off. Run the command again.");
                Files.move(part, path, StandardCopyOption.REPLACE_EXISTING);
            }
            Files.deleteIfExists(part);
            for (File old : folder.toFile().listFiles()) {
                // Another start may still be writing to a .part file, and Windows doesn't delete a program that is running.
                if (!old.toPath().equals(path) && !old.getName().endsWith(".part")) old.delete();
            }
        } catch (IOException | IllegalArgumentException error) {
            stop("Couldn't get the helper from " + site + ": " + (error.getMessage() == null ? error : error.getMessage()));
        }

        List<String> command = new ArrayList<>(WINDOWS ? List.of(path.toString()) : List.of("sh", path.toString()));
        command.addAll(List.of(args));
        Process helper = new ProcessBuilder(command).inheritIO().start();
        // On Ctrl+C the helper closes its connections first.
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            helper.destroy();
            try { helper.waitFor(5, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        }));
        System.exit(helper.waitFor());
    }
}
