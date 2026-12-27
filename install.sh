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

find_node() {
  for node in "$folder/.node/bin/node" "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node; do
    if [ -n "$node" ] && [ -x "$node" ] && new_enough "$node"; then dirname "$node"; return; fi
  done
}

# Puts a copy of Node inside Form's folder, for a Mac that doesn't have one.
download_node() {
  site="https://nodejs.org/dist/latest-v24.x"
  case "$(uname -m)" in arm64) chip=arm64 ;; *) chip=x64 ;; esac
  curl -fsSL "$site/SHASUMS256.txt" -o "$temp/sums" || fail "Node couldn't be downloaded. Check your internet connection, then try again."
  file=$(awk -v end="-darwin-$chip.tar.gz" 'substr($2, length($2) - length(end) + 1) == end { print $2 }' "$temp/sums")
  [ -n "$file" ] || fail "Node couldn't be found for this Mac. Install it from https://nodejs.org, then try again."
  curl -fsSL "$site/$file" -o "$temp/$file" || fail "Node couldn't be downloaded. Check your internet connection, then try again."
  (cd "$temp" && grep " $file\$" sums | shasum -a 256 -c - >/dev/null) || fail "The Node download was damaged. Try again."
  mkdir -p "$folder/.node"
  tar -xzf "$temp/$file" -C "$folder/.node" --strip-components 1
}

require_linux_node() {
  node_path=$(command -v node || true)
  [ -n "$node_path" ] || fail "Form needs Node 20 or later on your PATH. Install it from https://nodejs.org, then try again."
  new_enough "$node_path" || fail "Form needs Node 20 or later on your PATH. Install it from https://nodejs.org, then try again."
  command -v npm >/dev/null 2>&1 || fail "Form needs npm on your PATH. Install Node.js 20 or later from https://nodejs.org, then try again."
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

warn_linux_secret_tool() {
  if ! command -v secret-tool >/dev/null 2>&1; then
    echo "! secret-tool wasn't found. It's recommended for saving passwords on Linux. Install libsecret-tools with your package manager if you can; Form still works without it." >&2
  fi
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

  if [ "$platform" = linux ]; then
    require_linux_node
    require_linux_chrome
    warn_linux_secret_tool
  fi

  guard_folder
  download_form

  if [ "$platform" = mac ]; then
    bin=$(find_node || true)
    if [ -z "$bin" ]; then
      download_node
      bin="$folder/.node/bin"
      echo "✓ Downloaded Node, which Form runs on"
    fi
    PATH="$bin:$PATH" node "$folder/bin/form.js" setup "$@" </dev/null
  else
    node "$folder/bin/form.js" setup "$@" </dev/null
  fi
}

# Last, so a download that stops halfway never runs half the script.
main "$@"
