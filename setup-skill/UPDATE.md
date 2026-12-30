# Update Form

Run these steps on the computer whose Form installation the person wants to update. Use its local terminal and Chrome controls when available. If you only have a remote sandbox, explain that the update needs to run on that computer. Do not start a job search, change answers, read the inbox or send an application.

## Find the installed copy

1. Read only the installation record at `~/.form/install.json` (`$HOME\.form\install.json` on Windows). Use its `root` and preserve its list of agents. If missing, look for `~/Form` or follow the installed skill link back to the project. Verify the package is named `form` and has `bin/form.js` and `extension/manifest.json`. If no copy exists, offer the normal installation. Never create a second copy to work around an error.
2. Finish any in-flight upload or submission before updating. Leave application tabs open. Make sure Memory has saved outstanding edits before reloading the extension. If unsure, defer the reload and tell the person why.
3. Record the installed package version. Use the latest commit on **liammmcauliffe/form main**, even if the version is unchanged. Never upload the local folder or personal data to GitHub. Leave `~/.form` and the OS password store in place. Do not uninstall, use administrator privileges or rerun onboarding.

## Git checkout

If the installed folder contains a `.git` file or directory, work inside that checkout. Check the origin with `git remote get-url origin`. Proceed only for the official GitHub repository on the `main` branch. Check `git status --porcelain` first. If there are tracked edits, stop and report them. Leave unrelated untracked files alone. Never stash, clean, reset, force or switch branches.

Run `git fetch origin main`. Check that `git merge-base --is-ancestor HEAD FETCH_HEAD` succeeds. If it fails, report that the checkout has local commits and leave it intact. Otherwise run `git merge --ff-only FETCH_HEAD` and verify `git rev-parse HEAD` matches `git rev-parse FETCH_HEAD`. Run `./form setup` or `.\form.cmd setup` on Windows with no new agent selection. Then go to **Verify**.

## Downloaded copy

For a regular installer copy, confirm the installed root is the real `~/Form` folder. The installers only target that location. If moved, stop and explain the path mismatch. Work outside that folder. First make a private backup of the installation in a new sibling folder. Preserve any local customizations and keep the backup if anything fails. If the folder contains unrelated work, stop before replacing it. Do not change the person's shell profile or permanent execution policy.

Run the matching block. It downloads the installer and archive from the same GitHub commit. The installer runs setup for the previously connected agents. Stop on any error.

### macOS and Linux

```sh
(
  set -eu
  cd "$HOME"
  unset FORM_ARCHIVE
  sha=$(curl -fsSL https://api.github.com/repos/liammmcauliffe/form/commits/main | sed -n 's/^  "sha": "\([0-9a-f]*\)",$/\1/p' | head -1)
  [ "${#sha}" -eq 40 ] || exit 1
  tmp=$(mktemp -d)
  trap 'rm -f "$tmp/install.sh"; rmdir "$tmp"' EXIT
  curl -fsSL "https://raw.githubusercontent.com/liammmcauliffe/form/$sha/install.sh" -o "$tmp/install.sh"
  FORM_ARCHIVE="https://github.com/liammmcauliffe/form/archive/$sha.tar.gz" sh "$tmp/install.sh"
  printf 'Installed commit %s\n' "$sha"
)
```

### Windows PowerShell

```powershell
& {
  $ErrorActionPreference = 'Stop'
  Set-Location $HOME
  $sha = (Invoke-RestMethod 'https://api.github.com/repos/liammmcauliffe/form/commits/main').sha
  if ($sha -notmatch '^[0-9a-f]{40}$') { throw 'Could not identify the current Form commit.' }
  $installer = Join-Path $env:TEMP ("form-" + [guid]::NewGuid() + ".ps1")
  try {
    Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/liammmcauliffe/form/$sha/install.ps1" -OutFile $installer
    powershell -NoProfile -ExecutionPolicy Bypass -File $installer -Archive "https://github.com/liammmcauliffe/form/archive/$sha.zip"
    if ($LASTEXITCODE -ne 0) { throw 'Form setup failed.' }
    Write-Output "Installed commit $sha"
  } finally {
    Remove-Item -LiteralPath $installer -ErrorAction SilentlyContinue
  }
}
```

## Verify

1. Return to the installation root. Check that the local package and the bundled extension manifest have the same version. The installed Chrome Web Store version can differ. Run `./form check` or `.\form.cmd check`. Fix any setup failures before claiming success.
2. Check `chrome://extensions` in the profile that uses Form. The Store copy has ID `jjllmienaajclkikbofkmfjgfophmklm`. If both copies are present, keep only the one the person uses enabled. If the only copy is disabled, enable it. Chrome updates the Store copy separately. Leave it installed even if its version is older. Reload only a copy loaded from a folder, once Memory has saved its edits. If missing, open [Form in the Chrome Web Store](https://chromewebstore.google.com/detail/jjllmienaajclkikbofkmfjgfophmklm) and choose **Add to Chrome**, then **Add extension**. If you cannot control that screen, give just the missing step and resume once the person confirms.
3. Run the check again. Confirm the connector and installed skills pass. If available, call `form_status` to check the connection. If it returns `olderExtension` for a Store copy, follow the limits it reports and continue. For a folder copy, confirm Chrome reloaded it.
4. Report the local version, the Chrome version of Form if known, the short commit, what passed and any remaining steps. Ask the person to restart the agent to pick up the new skills and tools. Never terminate their session yourself. Remove only the temporary backup made by this update after verifying success and that it contains no unique user files.
