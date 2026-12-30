# Install Form

In chat, give the result and any action the person needs to take. Keep commands, paths, tool names and connection details private unless asked. Never guess why a connection changed. On success, “Form is connected to Chrome” is enough.

These steps are for an AI agent installing Form for someone. If you're doing it yourself, the [README](README.md) is shorter.

Form lets you complete job applications in the person's browser. You'll download it, connect it to yourself, and add its extension to Chrome. It takes a few minutes.

## Before you start

- You need to run commands on the person's own computer. If you run in the cloud or can't run commands, stop and tell them, and point them to the manual steps in the README.
- Form supports macOS and previews of Linux and Windows. When installing a preview, tell the person it is a preview until verified.
- Do each step yourself. Ask the person only when a step says to, or when your app needs their permission.
- Never use `sudo` or an Administrator prompt, and never ask for a password, including an email or app password. Don't change machine-wide or account-wide execution policies.
- You need regular desktop Google Chrome (not Chromium). Passwords live in macOS Keychain, Linux Secret Service through `secret-tool` with the keyring unlocked, or Windows DPAPI.
- The installer gets everything else Form needs by itself, without admin rights: Node when it's missing or older than 20, Form's packages, and on Debian and Ubuntu, `secret-tool` for saving passwords. Don't install these yourself or ask the person to. If it says it couldn't get `secret-tool`, carry on and tell them; everything else works without it.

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

The installer puts Form in `~/Form`, adds it to your list of MCP servers and links its skills. It keeps a copy of any settings file it changes. If Node 20+ is missing, it downloads a copy for Form alone: inside Form's folder on macOS and Linux, or in `%LOCALAPPDATA%\Form\node` on Windows.

**macOS:** In Terminal, run this with that name in place of `NAME`:

```
curl -fsSL https://raw.githubusercontent.com/liammmcauliffe/form/main/install.sh | sh -s -- --agent NAME
```

**Linux (preview):** In a terminal, run the same command with that name in place of `NAME`:

```
curl -fsSL https://raw.githubusercontent.com/liammmcauliffe/form/main/install.sh | sh -s -- --agent NAME
```

**Windows (preview):** In Windows PowerShell 5.1, download `install.ps1` to a temporary file and run it with that name in place of `NAME`:

```
Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/liammmcauliffe/form/main/install.ps1 -OutFile "$env:TEMP\form-install.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\form-install.ps1" -Agent NAME
```

That bypass applies only to this one script. Don't change the PowerShell execution policy or run as Administrator.

If you chose `other`, it prints what to add to your MCP settings. Add that yourself if you can.

If it prints an error, do what the error says, then run it again. If you can't download and run the script that way, save `install.sh` (macOS or Linux) or `install.ps1` (Windows) to a file, read it, then run it.

## 3. Add the extension to Chrome

Run the check in step 4 first. If connected, skip to step 5. If only the extension connection fails, give it 30 seconds to reconnect and check again before asking for help or opening the Store. A failed connection alone says nothing about whether Form is installed. Check `chrome://extensions` in the person's usual profile first. If Form is already there, enable it if needed and go to step 4. Never add a second copy. Keep any Memory tab with pending edits open.

If missing, run this command:

```
~/Form/form extension
```

On Windows (preview), run `~/Form/form.cmd extension` instead.

It opens the page for adding Form and prints the steps. Chrome only lets someone at the screen add it.

Use your screen controls when available. Use desktop Google Chrome in the person’s usual profile. If the listing says **Remove from Chrome**, Form is already installed. Leave it installed, enable it at `chrome://extensions` if needed, and go to step 4.

- Open [Form in the Chrome Web Store](https://chromewebstore.google.com/detail/jjllmienaajclkikbofkmfjgfophmklm). Choose **Add to Chrome**, then **Add extension**.
- **Only for development**, if the person specifically wants the local copy, use `extension --unpacked` instead. This opens Chrome's extensions page and copies the folder path. On Linux and Windows, Chrome may open a blank tab instead. If it does, type `chrome://extensions` in its address bar.
  1. Turn on **Developer mode**, at the top right.
  2. Choose **Load unpacked**, at the top left.
  3. Choose the extension folder the command copied. On macOS, press Command-Shift-G, paste the folder with Command-V, press Return, then choose **Select**. On Linux or Windows, press Ctrl+L, paste the folder, press Enter, then choose **Select Folder** (or **Open**).

If you can’t use the Store page, send the person the link above with the two button names. Ask them to reply when it’s done.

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

## 5. Set up Form now

Carry straight on in this conversation. Don't ask the person to restart your app or to send another message.

1. Read `~/Form/setup-skill/SKILL.md` and follow it now, unless their answers are already saved.
2. If your app hasn't loaded Form's tools yet, use them as commands. They do the same thing:

   ```
   ~/Form/form tools
   ~/Form/form tools save_facts
   ~/Form/form call form_status
   ~/Form/form call save_facts - <<'JSON'
   {"facts": [
     {"key": "city", "question": "Which city do you live in?", "value": "Chicago", "source": "resume"},
     {"key": "email", "question": "What is your email address?", "value": "ada@example.com", "source": "resume"}
   ]}
   JSON
   ```

   `tools` lists them, and `tools NAME` explains one and its input. `-` reads the input from stdin, and `@file.json` reads it from a file. On Windows (preview), use `~/Form/form.cmd`, and put the input in a UTF-8 file. Delete that file afterwards.

3. The commands can apply for jobs too, using `~/Form/skill/SKILL.md`. Mention once, at the end, that Form's tools load by themselves the next time the person opens your app.

## Updating

For “Update Form”, follow [the update instructions](https://raw.githubusercontent.com/liammmcauliffe/form/main/setup-skill/UPDATE.md) on the computer running Form. Skip the setup interview.

To connect another agent or move the folder, run `~/Form/form setup --agent NAME` on macOS or Linux, or `~/Form/form.cmd setup --agent NAME` on Windows (preview), then run the check from that folder. Only reload Form if you loaded it from a folder and all edits are saved. Chrome updates the Store copy separately.
