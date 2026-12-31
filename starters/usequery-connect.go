// Starts the UseQuery helper, which lets a page in your browser open databases on this computer. The page shows the
// whole command. This gets the helper from the page's own website, keeps it in your cache folder and runs it.
// For Go 1.18 or later.
package main

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
)

var part string

func stop(message string, values ...any) {
	os.Remove(part)
	fmt.Fprintf(os.Stderr, message+"\n", values...)
	os.Exit(1)
}

func system() string {
	switch runtime.GOOS {
	case "windows":
		return "windows-x64"
	case "darwin":
		// Asked this way, because a program made for Intel sees an Intel chip on every Mac.
		if chip, _ := exec.Command("sysctl", "-n", "hw.optional.arm64").Output(); strings.TrimSpace(string(chip)) == "1" {
			return "mac-arm64"
		}
		return "mac-x64"
	}
	return runtime.GOOS + "-" + strings.Replace(runtime.GOARCH, "amd64", "x64", 1)
}

// Saves what is at an address and returns its size.
func save(address string) (int64, error) {
	request, err := http.NewRequest("GET", address, nil)
	if err != nil {
		return 0, err
	}
	request.Header.Set("User-Agent", "usequery-connect")
	answer, err := http.DefaultClient.Do(request)
	if err != nil {
		return 0, err
	}
	defer answer.Body.Close()
	if answer.StatusCode != http.StatusOK {
		return 0, errors.New(answer.Status)
	}
	file, err := os.Create(part)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	size, err := io.Copy(file, answer.Body)
	if errors.Is(err, io.ErrUnexpectedEOF) {
		err = nil // The size tells.
	}
	return size, err
}

func main() {
	args, site := os.Args[1:], ""
	for i, arg := range args {
		if arg == "--site" && i+1 < len(args) {
			site = strings.TrimRight(args[i+1], "/")
		}
	}
	if site == "" {
		stop("--site needs the address of the page. Copy the whole command from the page.")
	}
	cache := os.Getenv("XDG_CACHE_HOME")
	if runtime.GOOS == "windows" {
		cache = os.Getenv("LOCALAPPDATA")
	} else if cache == "" {
		home, _ := os.UserHomeDir()
		cache = filepath.Join(home, ".cache")
	}
	folder := filepath.Join(cache, "usequery-connect", "files")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		stop("The helper needs to write to %s, but can't.", folder)
	}
	part = filepath.Join(folder, fmt.Sprintf("%d.part", os.Getpid()))
	if _, err := save(site + "/vendor/starters/files.txt"); err != nil {
		stop("Couldn't get the helper from %s: %v", site, err)
	}
	list, _ := os.ReadFile(part)
	var name string
	var size int64
	for _, line := range strings.Split(string(list), "\n") {
		if strings.HasPrefix(line, system()+" ") {
			fmt.Sscan(strings.TrimPrefix(line, system()), &name, &size)
		}
	}
	if name == "" {
		stop("This website has no helper for this computer (%s).", system())
	}
	path := filepath.Join(folder, name)
	if info, err := os.Stat(path); err != nil || info.Size() != size {
		fmt.Printf("Getting the helper (%.0f MB). This happens only the first time.\n", float64(size)/1e6)
		got, err := save(site + "/vendor/downloads/" + name)
		if err != nil {
			stop("Couldn't get the helper from %s: %v", site, err)
		}
		if got != size {
			stop("The download was cut off. Run the command again.")
		}
		if err := os.Rename(part, path); err != nil {
			stop("The helper needs to write to %s, but can't.", folder)
		}
	}
	os.Remove(part)
	others, _ := os.ReadDir(folder)
	for _, old := range others {
		// Another start may still be writing to a .part file, and Windows doesn't delete a program that is running.
		if old.Name() != name && !strings.HasSuffix(old.Name(), ".part") {
			os.Remove(filepath.Join(folder, old.Name()))
		}
	}

	if runtime.GOOS != "windows" {
		err := syscall.Exec("/bin/sh", append([]string{"sh", path}, args...), os.Environ())
		stop("The helper didn't start: %v", err)
	}
	// The helper gets Ctrl+C too, and closes its connections first.
	signal.Notify(make(chan os.Signal, 1), os.Interrupt)
	helper := exec.Command(path, args...)
	helper.Stdin, helper.Stdout, helper.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := helper.Run(); helper.ProcessState == nil {
		stop("The helper didn't start: %v", err)
	}
	os.Exit(helper.ProcessState.ExitCode())
}
