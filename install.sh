#!/bin/sh
# Downloads Form into ~/Form and runs its setup. It doesn't need admin rights.
# Everything after "sh -s --" goes to setup, such as: --agent claude
set -eu

fail() { echo "✗ $1" >&2; exit 1; }

# The oldest Node that Form runs on. Keep this in step with src/install/check.js.
new_enough() {
  major=$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)
  case "$major" in ''|*[!0-9]*) return 1 ;; esac
  [ "$major" -ge 20 ]
}

# Prints the folder of a Node that Form can use. npm has to be beside it or on PATH.
find_node() {
  if [ "$platform" = mac ]; then others="/opt/homebrew/bin/node /usr/local/bin/node"; else others=""; fi
  for node in "$folder/.node/bin/node" "$(command -v node || true)" $others; do
    if [ -n "$node" ] && [ -x "$node" ] && new_enough "$node"; then
      bin=$(dirname "$node")
      if [ -x "$bin/npm" ] || command -v npm >/dev/null 2>&1; then echo "$bin"; return; fi
    fi
  done
}

check_sum() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum -c -; else shasum -a 256 -c -; fi
}

# Puts a copy of Node inside Form's folder, for a computer that doesn't have one.
download_node() {
  # Tests point this at a local folder.
  site="${FORM_NODE_SITE:-https://nodejs.org/dist/latest-v24.x}"
  if [ "$platform" = mac ]; then system=darwin; else system=linux; fi
  case "$(uname -m)" in
    arm64|aarch64) chip=arm64 ;;
    x86_64|amd64) chip=x64 ;;
    *) fail "Node couldn't be found for this computer. Install Node 20 or later, then try again." ;;
  esac
  curl -fsSL "$site/SHASUMS256.txt" -o "$temp/sums" || fail "Node couldn't be downloaded. Check your internet connection, then try again."
  file=$(sed -n "s/^[0-9a-f]*  \(node-v[0-9.]*-$system-$chip\.tar\.gz\)\$/\1/p" "$temp/sums")
  [ -n "$file" ] || fail "Node couldn't be found for this computer. Install it from https://nodejs.org, then try again."
  curl -fsSL "$site/$file" -o "$temp/$file" || fail "Node couldn't be downloaded. Check your internet connection, then try again."
  (cd "$temp" && grep " $file\$" sums | check_sum >/dev/null) || fail "The Node download was damaged. Try again."
  rm -rf "$folder/.node"
  mkdir -p "$folder/.node"
  tar -xzf "$temp/$file" -C "$folder/.node" --strip-components 1
  new_enough "$folder/.node/bin/node" || fail "The Node that Form downloaded doesn't run on this computer. Install Node 20 or later, then try again."
}

require_linux_chrome() {
  for name in google-chrome google-chrome-stable; do
    chrome=$(command -v "$name" || true)
    if [ -n "$chrome" ] && [ -x "$chrome" ]; then return 0; fi
  done
  for chrome in /opt/google/chrome/google-chrome /usr/bin/google-chrome /usr/bin/google-chrome-stable /snap/bin/google-chrome; do
    if [ -x "$chrome" ]; then return 0; fi
  done
  fail "Form needs Google Chrome. Install it from https://www.google.com/chrome, then try again."
}

# secret-tool saves passwords in the system keyring. With no arguments it only prints how to use it.
secret_tool_runs() {
  "$1" >/dev/null 2>&1 && return 0
  [ $? -eq 2 ]
}

# Puts secret-tool inside Form's folder. Unpacking the system's own package there needs no admin rights.
get_secret_tool() {
  if command -v secret-tool >/dev/null 2>&1; then return 0; fi
  tool="$folder/.tools/usr/bin/secret-tool"
  if [ -x "$tool" ] && secret_tool_runs "$tool"; then return 0; fi
  if command -v apt-get >/dev/null 2>&1 && command -v dpkg-deb >/dev/null 2>&1; then
    mkdir -p "$temp/tools"
    if (cd "$temp/tools" && apt-get download libsecret-tools >/dev/null 2>&1); then
      mkdir -p "$folder/.tools"
      for package in "$temp/tools"/libsecret-tools_*.deb; do dpkg-deb -x "$package" "$folder/.tools" 2>/dev/null || true; done
    fi
    if [ -x "$tool" ] && secret_tool_runs "$tool"; then
      echo "✓ Downloaded secret-tool, which saves passwords in your keyring"
      return 0
    fi
    rm -rf "$folder/.tools"
  fi
  echo "! Form couldn't get secret-tool, so it can't save passwords yet. Everything else works. To add it, install libsecret-tools (libsecret on Fedora and Arch) with your package manager." >&2
}

guard_folder() {
  if [ -e "$folder" ] || [ -L "$folder" ]; then
    [ ! -L "$folder" ] || fail "There's already something else at $folder. Move or rename it, then try again."
    [ -d "$folder" ] || fail "There's already something else at $folder. Move or rename it, then try again."
    if [ -n "$(ls -A "$folder" 2>/dev/null || echo file)" ]; then
      grep -Eq '"name"[[:space:]]*:[[:space:]]*"form"' "$folder/package.json" 2>/dev/null || fail "There's already something else at $folder. Move or rename it, then try again."
      [ ! -e "$folder/.git" ] || fail "$folder is a Git copy of Form. Update it with git pull, then run $folder/form setup."
    fi
  fi
}

download_form() {
  temp=$(mktemp -d) || fail "Form couldn't create a temporary folder. Try again."
  trap 'rm -rf "$temp"' EXIT
  if [ -f "$archive" ]; then
    cp "$archive" "$temp/form.tar.gz" || fail "Form couldn't be downloaded. Check the archive, then try again."
  else
    curl -fsSL "$archive" -o "$temp/form.tar.gz" || fail "Form couldn't be downloaded. Check your internet connection, then try again."
  fi
  tar -tzf "$temp/form.tar.gz" > "$temp/files" 2>/dev/null || fail "The Form download was damaged. Try again."
  [ -s "$temp/files" ] || fail "The Form download was damaged. Try again."
  if grep -Eq '(^|/)\.\.(/|$)|^/' "$temp/files"; then
    fail "The Form download was damaged. Try again."
  fi
  root_name=$(sed -n '1s#/.*##p' "$temp/files")
  case "$root_name" in
    ''|.*|*[!A-Za-z0-9._-]*) fail "The Form download was damaged. Try again." ;;
  esac
  if grep -Ev "^$root_name(/|$)" "$temp/files" >/dev/null 2>&1; then
    fail "The Form download was damaged. Try again."
  fi
  mkdir -p "$temp/unpacked"
  tar -xzf "$temp/form.tar.gz" -C "$temp/unpacked" --strip-components 1 || fail "The Form download was damaged. Try again."
  grep -Eq '"name"[[:space:]]*:[[:space:]]*"form"' "$temp/unpacked/package.json" 2>/dev/null || fail "The Form download was damaged. Try again."
  mkdir -p "$folder" || fail "Form couldn't create $folder. Check permissions and free space, then try again."
  (cd "$temp/unpacked" && cp -R . "$folder") || fail "Form couldn't be copied to $folder. Check permissions and free space, then try again."
  echo "✓ Downloaded Form to $folder"
}

main() {
  case "$(uname -s)" in
    Darwin) platform=mac ;;
    Linux) platform=linux ;;
    MINGW*|MSYS*|CYGWIN*) fail "On Windows, run install.ps1 with PowerShell instead." ;;
    *) fail "Form works on macOS, Linux, and Windows." ;;
  esac
  [ "$(id -u)" != 0 ] || fail "Run this again without sudo."
  folder="$HOME/Form"
  # Tests point this at a local file.
  archive="${FORM_ARCHIVE:-https://github.com/liammmcauliffe/form/archive/refs/heads/main.tar.gz}"

  if [ "$platform" = linux ]; then require_linux_chrome; fi

  guard_folder
  download_form

  bin=$(find_node || true)
  if [ -z "$bin" ]; then
    download_node
    bin="$folder/.node/bin"
    echo "✓ Downloaded Node, which Form runs on"
  fi
  if [ "$platform" = linux ]; then get_secret_tool; fi
  PATH="$bin:$PATH" node "$folder/bin/form.js" setup "$@" </dev/null
}

# Last, so a download that stops halfway never runs half the script.
main "$@"
