# Install Form

These steps are for an AI agent installing Form for someone. If you're doing it yourself, the [README](README.md) is shorter.

Form lets you complete job applications in the person's own Google Chrome. You'll download it, connect it to yourself, and add its extension to Chrome. It takes a few minutes.

## Before you start

- You need to run commands on the person's own computer. If you run in the cloud or can't run commands, stop and tell them, and point them to the manual steps in the README.
- Form supports macOS and previews of Linux and Windows. When installing a preview, tell the person it is a preview until verified.
- Do each step yourself. Ask the person only when a step says to, or when your app needs their permission.
- Never use `sudo` or an Administrator prompt, and never ask for a password. Don't change machine-wide or account-wide execution policies.
- You need regular desktop Google Chrome (not Chromium). Passwords live in macOS Keychain, Linux Secret Service through `secret-tool` with the keyring unlocked, or Windows DPAPI.
- Linux and Windows need Node 20 or later and `npm` on PATH. Linux also needs `secret-tool` to save passwords. The rest of Form works without it, so carry on if it's missing, and tell the person. On macOS, the installer puts Node 20 or later inside Form's folder when it's missing. If Node, `npm` or Chrome is missing, tell the person what to install, then stop.

## 1. Check for Chrome

Identify whether you're on macOS, Linux or Windows, then look for regular desktop Google Chrome:

- macOS: `/Applications/Google Chrome.app` or `~/Applications/Google Chrome.app`.
- Linux: `google-chrome` or `google-chrome-stable` on PATH.
- Windows: `Google\Chrome\Application\chrome.exe` inside `C:\Program Files`, `C:\Program Files (x86)` or `%LOCALAPPDATA%`.

If Chrome isn't there, open https://www.google.com/chrome for them and help them install it.

## 2. Download Form and connect it

Pick the name that matches you:

| You are | Name |
|---|---|
| ChatGPT desktop app or Codex | `chatgpt` |
| Claude Code | `claude` |
| Cursor | `cursor` |
| Gemini CLI | `gemini` |
| Any other agent that supports MCP | `other` |

Codex uses `chatgpt`.

The installer puts Form in `~/Form`, adds it to your list of MCP servers and links its skills. It keeps a copy of any settings file it changes. macOS bundles a copy of Node inside Form's folder if Node 20+ is missing. Linux and Windows don't download Node; they need Node 20+ and `npm` on PATH.

**macOS:** In Terminal, run this with that name in place of `NAME`:

```
curl -fsSL https://raw.githubusercontent.com/liammmcauliffe/form/main/install.sh | sh -s -- --agent NAME
```

**Linux (preview):** Confirm Node 20+, `npm`, `secret-tool`, an unlocked Secret Service keyring and regular desktop Google Chrome. Then in a terminal, run the same command with that name in place of `NAME`:

```
curl -fsSL https://raw.githubusercontent.com/liammmcauliffe/form/main/install.sh | sh -s -- --agent NAME
```

**Windows (preview):** Confirm Node 20+, `npm` on PATH and regular desktop Google Chrome. In Windows PowerShell 5.1, download `install.ps1` to a temporary file and run it with that name in place of `NAME`:

```
Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/liammmcauliffe/form/main/install.ps1 -OutFile "$env:TEMP\form-install.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\form-install.ps1" -Agent NAME
```

That bypass applies only to this one script. Don't change the PowerShell execution policy or run as Administrator.

If you chose `other`, it prints what to add to your MCP settings. Add that yourself if you can.

If it prints an error, do what the error says, then run it again. If you can't download and run the script that way, save `install.sh` (macOS or Linux) or `install.ps1` (Windows) to a file, read it, then run it.

## 3. Add the extension to Chrome

Run:

```
~/Form/form extension
```

On Windows (preview), run `~/Form/form.cmd extension` instead.

This opens Chrome's extensions page and copies the extension folder path to the clipboard. On Linux and Windows, Chrome may open a blank tab instead. If it does, type `chrome://extensions` in its address bar. Chrome only lets someone at the screen add it.

Use your screen controls yourself when available. Check for Form first. If already installed, enable it if needed and skip loading a second copy. Keep any Memory tab with pending edits open. If Form is missing:

1. Turn on **Developer mode**, at the top right.
2. Choose **Load unpacked**, at the top left.
3. Choose the extension folder the command copied. On macOS, press Command-Shift-G, paste the folder with Command-V, press Return, then choose **Select**. On Linux or Windows, press Ctrl+L, paste the folder, press Enter, then choose **Select Folder** (or **Open**).

**If you can't,** or your app won't let you use that page, give the person those three steps in one message and ask them to reply when it's done.

A Form tab opens once it's added. Leave it open.

Form's commands are `~/Form/form setup`, `~/Form/form extension`, `~/Form/form check` and `~/Form/form uninstall` on macOS and Linux. On Windows (preview), use `~/Form/form.cmd setup`, `~/Form/form.cmd extension`, `~/Form/form.cmd check` and `~/Form/form.cmd uninstall`.

## 4. Check it

On macOS or Linux:

```
~/Form/form check
```

On Windows (preview):

```
~/Form/form.cmd check
```

Fix anything marked ✗ using the line under it, then check again. Carry on when it says everything is working.

## 5. Hand over

If Form's tools are already available, verify the connection with `form_status`, check that any pending edits have saved, then start **Set up Form** now if the person still needs onboarding. Skip the restart in that case.

Otherwise, you won't see Form's tools until your app restarts. Don't restart it yourself, because that would end this conversation. Finish with one short message that says:

- Form is installed.
- Quit this app and open it again, then send **Set up Form**.
- You'll then ask for their résumé and a few multiple-choice questions, once.

## Updating

For “Update Form”, follow [the update instructions](https://raw.githubusercontent.com/liammmcauliffe/form/main/setup-skill/UPDATE.md) on the computer running Form. Skip the setup interview.

To connect another agent or move the folder, run `~/Form/form setup --agent NAME` on macOS or Linux, or `~/Form/form.cmd setup --agent NAME` on Windows (preview), then reload the extension.
