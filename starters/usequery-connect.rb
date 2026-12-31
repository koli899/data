# Starts the UseQuery helper, which lets a page in your browser open databases on this computer. The page shows the
# whole command. This gets the helper from the page's own website, keeps it in your cache folder and runs it.
# For Ruby 2.6 or later.
require "fileutils"
require "open-uri"
require "rbconfig"

windows = /mswin|mingw|cygwin/.match?(RbConfig::CONFIG["host_os"])
at = ARGV.index("--site")
abort "--site needs the address of the page. Copy the whole command from the page." unless at && ARGV[at + 1]
site = ARGV[at + 1].sub(/\/+\z/, "")

system_id =
  if windows
    "windows-x64"
  elsif RbConfig::CONFIG["host_os"].include?("darwin")
    # Asked this way, because a program made for Intel sees an Intel chip on every Mac.
    `sysctl -n hw.optional.arm64 2>/dev/null`.strip == "1" ? "mac-arm64" : "mac-x64"
  else
    cpu = RbConfig::CONFIG["host_cpu"]
    "linux-#{{ "x86_64" => "x64", "aarch64" => "arm64" }.fetch(cpu, cpu)}"
  end

fetch = ->(address) { URI.open(address, "User-Agent" => "usequery-connect", :read_timeout => 30) }
cache = windows ? ENV["LOCALAPPDATA"] : (ENV["XDG_CACHE_HOME"].to_s.empty? ? File.join(Dir.home, ".cache") : ENV["XDG_CACHE_HOME"])
folder = File.join(cache, "usequery-connect", "files")
part = File.join(folder, "#{Process.pid}.part")
begin
  FileUtils.mkdir_p(folder)
  name, size = fetch.call("#{site}/vendor/starters/files.txt").read.lines.map(&:split).find { |id, *| id == system_id }&.drop(1)
  abort "This website has no helper for this computer (#{system_id})." unless name
  size = size.to_i
  path = File.join(folder, name)
  unless File.size?(path) == size
    puts "Getting the helper (#{(size / 1e6).round} MB). This happens only the first time."
    $stdout.flush
    IO.copy_stream(fetch.call("#{site}/vendor/downloads/#{name}"), part)
    abort "The download was cut off. Run the command again." if File.size(part) != size
    File.rename(part, path)
  end
  # Another start may still be writing to a .part file, and Windows doesn't delete a program that is running.
  (Dir.children(folder) - [name]).reject { |old| old.end_with?(".part") }.each { |old| File.delete(File.join(folder, old)) rescue nil }
rescue SystemCallError, SocketError, IOError, OpenURI::HTTPError, OpenSSL::SSL::SSLError, Timeout::Error => error
  abort "Couldn't get the helper from #{site}: #{error.message}"
ensure
  FileUtils.rm_f(part)
end

exec("sh", path, *ARGV) unless windows
trap("INT") {} # The helper gets it too, and closes its connections first.
system(path, *ARGV)
exit($?.exitstatus || 1)
