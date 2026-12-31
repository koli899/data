<?php
// Starts the UseQuery helper, which lets a page in your browser open databases on this computer. The page shows the
// whole command. This gets the helper from the page's own website, keeps it in your cache folder and runs it.
// For PHP 7.4 or later.
(function (array $args) {
    $stop = function (string $message) { fwrite(STDERR, $message . PHP_EOL); exit(1); };
    $windows = PHP_OS_FAMILY === 'Windows';
    $at = array_search('--site', $args, true);
    if ($at === false || !isset($args[$at + 1])) $stop('--site needs the address of the page. Copy the whole command from the page.');
    $site = rtrim($args[$at + 1], '/');

    if ($windows) {
        $system = 'windows-x64';
    } elseif (PHP_OS_FAMILY === 'Darwin') {
        // Asked this way, because a program made for Intel sees an Intel chip on every Mac.
        $system = trim((string) shell_exec('sysctl -n hw.optional.arm64 2>/dev/null')) === '1' ? 'mac-arm64' : 'mac-x64';
    } else {
        $system = 'linux-' . (['x86_64' => 'x64', 'aarch64' => 'arm64'][php_uname('m')] ?? php_uname('m'));
    }

    $folder = ($windows ? getenv('LOCALAPPDATA') : (getenv('XDG_CACHE_HOME') ?: getenv('HOME') . '/.cache')) . '/usequery-connect/files';
    $part = $folder . '/' . getmypid() . '.part';
    register_shutdown_function(function () use ($part) { if (file_exists($part)) unlink($part); });
    $save = function (string $address) use ($part, $site, $stop) {
        $context = stream_context_create(['http' => ['user_agent' => 'usequery-connect', 'timeout' => 30]]);
        if (!@copy($address, $part, $context)) $stop("Couldn't get the helper from $site: " . trim(error_get_last()['message'] ?? 'no answer'));
        clearstatcache();
    };

    if (!is_dir($folder) && !@mkdir($folder, 0777, true) && !is_dir($folder)) $stop("The helper needs to write to $folder, but can't.");
    $save("$site/vendor/starters/files.txt");
    $files = [];
    foreach (file($part, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
        [$id, $name, $size] = explode(' ', $line);
        $files[$id] = [$name, (int) $size];
    }
    if (!isset($files[$system])) $stop("This website has no helper for this computer ($system).");
    [$name, $size] = $files[$system];
    $path = "$folder/$name";
    if (!file_exists($path) || filesize($path) !== $size) {
        echo 'Getting the helper (', round($size / 1e6), ' MB). This happens only the first time.', PHP_EOL;
        $save("$site/vendor/downloads/$name");
        if (filesize($part) !== $size) $stop('The download was cut off. Run the command again.');
        rename($part, $path);
    }
    foreach (array_diff(scandir($folder), ['.', '..', $name]) as $old) {
        // Another start may still be writing to a .part file, and Windows doesn't delete a program that is running.
        if (substr($old, -5) !== '.part') @unlink("$folder/$old");
    }
    if (file_exists($part)) unlink($part);

    if (!$windows && function_exists('pcntl_exec')) pcntl_exec('/bin/sh', array_merge([$path], $args));
    // The helper gets Ctrl+C too, and closes its connections first.
    if (function_exists('sapi_windows_set_ctrl_handler')) sapi_windows_set_ctrl_handler(function () {});
    $helper = proc_open(array_merge($windows ? [$path] : ['/bin/sh', $path], $args), [STDIN, STDOUT, STDERR], $pipes);
    exit($helper ? proc_close($helper) : 1);
})(array_slice($argv, 1));
