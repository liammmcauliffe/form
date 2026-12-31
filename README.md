<img src=".github/header.svg" width="100%" alt="Form. Ask your agent for a job. Form does the rest.">

Tell your agent what kind of jobs you want. Form opens each application in your browser, fills it out, attaches your résumé and sends it. You hear from your agent only when something needs you.

Works with **ChatGPT's desktop app, Codex, Claude Code, Cursor and Gemini CLI**, and with other agents that support MCP. Runs on **macOS**, with previews for **Linux** and **Windows**. Free and open source.

<a href="https://chromewebstore.google.com/detail/jjllmienaajclkikbofkmfjgfophmklm"><img src="site/chrome-web-store.png" width="204" alt="Available in the Chrome Web Store"></a>

[Website](https://applywithform.com/) · [Install](#install) · [Your first run](#your-first-run) · [Your data](#your-data) · [What to expect](#what-to-expect) · [Help](#if-something-isnt-working)

> [!NOTE]
> This is version 0.9, an early release, tested most on macOS. Start with a job or two and check what it sends.
>
> If you have extension 0.9.0, use the toolbar list and answer questions in chat. The side panel, phone link and problem reports require 0.9.1 or later. Chrome updates Store copies automatically.

## Install

Send your agent this message:

```text
Install Form for me: https://github.com/liammmcauliffe/form
```

Keep Chrome open while your agent installs the local app and checks the connection. If you already added Form, your agent can use that copy. Otherwise, open [Form in the Chrome Web Store](https://chromewebstore.google.com/detail/jjllmienaajclkikbofkmfjgfophmklm). Choose **Add to Chrome**, then **Add extension**.

You need regular desktop Google Chrome and an agent that can run commands on your computer. The installer gets everything else, without admin rights.

**Are you an AI agent installing Form for someone?** Follow [INSTALL.md](https://raw.githubusercontent.com/liammmcauliffe/form/main/INSTALL.md).

<details>
<summary><b>Install it yourself</b></summary>

<br>

**1. Run the installer.** These commands connect ChatGPT and Codex. For another agent, replace `chatgpt` with `claude`, `cursor`, `gemini` or `other`. With `other`, it prints what to add to your agent's MCP settings.

macOS or Linux, in a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/liammmcauliffe/form/main/install.sh | sh -s -- --agent chatgpt
```

Windows, in PowerShell:

```powershell
Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/liammmcauliffe/form/main/install.ps1 -OutFile "$env:TEMP\form-install.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\form-install.ps1" -Agent chatgpt
```

`-ExecutionPolicy Bypass` applies only to this one script. It doesn't change your PowerShell policy.

On Linux, saving passwords needs `secret-tool` and an unlocked keyring. The installer adds `secret-tool` on Debian and Ubuntu. Elsewhere, install `libsecret`.

**2. Add Form to Chrome.** Open [Form in the Chrome Web Store](https://chromewebstore.google.com/detail/jjllmienaajclkikbofkmfjgfophmklm) and choose **Add to Chrome**, then **Add extension**. Skip this step if it’s already installed. You can also open the listing with this command.

```sh
~/Form/form extension
```

On Windows, run `~/Form/form.cmd extension`.

**3. Set it up.** Quit your agent, open it again, and send "Set up Form".

The installer leaves your agent's other tools and skills alone, and saves a copy of its settings before changing them.

</details>

## Your first run

Chrome updates the extension separately from the local app. If your toolbar shows a list instead of a side panel, answer questions in chat and open the listed jobs to solve CAPTCHAs. Phone links and problem reports need the newer extension.

Keep Chrome open and start small. Send your agent something like:

```text
Use Form to find 3 product design jobs in Chicago that fit my résumé and apply to them.
```

1. **Your agent finds the jobs** and opens each application in your browser.
2. **Form fills it out** from your résumé and saved answers, then checks that the page holds what it entered.
3. **Form sends it** and keeps a record of where you've applied.
4. **Your agent groups questions in chat** and keeps working. You can also answer ordinary questions in Form’s side panel. Approve signatures and privacy requests in chat.

**Use your phone** to answer questions or solve CAPTCHAs. In Chrome, open **Form → Memory → Phone**. Turn on **Answer from your phone** and scan **Show QR code** with your phone’s camera. You can also choose **Copy my link** and send it to yourself. Keep Chrome open on your computer. Anyone with the link can answer for you.

> [!IMPORTANT]
> Form sends each application as soon as it's finished. To check them first, click Form in Chrome's toolbar and turn off **Submit applications for me**. Each one then stays open in its tab for you to submit.

With that setting off, Form presses "Continue" on a longer application only if the page shows that more steps follow. Otherwise, it leaves that button to you too.

To see or change your saved answers, click Form in Chrome's toolbar and choose **Memory**.

If Form can't work a page, it can save a local problem report. Review it before sharing. You can look at it under **Problem reports** in Memory and send it from there. Nothing is sent by itself.

### Emailed codes

Some sites email you a code or link before they let you in. Form can get it from the Gmail you're signed in to in Chrome, and gives your agent only what that job needs. If a site doesn't say whether it took your application, Form can look there for the employer's confirmation too. Your agent suggests turning this on during setup. It's worth it if you use Gmail, because codes can expire while your agent waits for you. To change it later, open **Memory** and find **Get emailed codes from Gmail**.

If you use another email service, connect it to your agent instead. In ChatGPT, that's under Apps in its settings. Either way, use the inbox for the address you gave Form. If neither is set up, your agent asks you for the code.

Form never needs your email password or an app password, and only opens links to sites where it made an account.

## Your data

| What | Where it goes |
| --- | --- |
| Résumé, documents, answers, application record and copies of what was sent | `~/.form` on your computer, readable only by your account |
| Passwords | Your computer's password store: Keychain on macOS, Secret Service on Linux, DPAPI on Windows |
| What your agent reads through Form, such as your answers, résumé and application pages | The company behind your agent, such as OpenAI for ChatGPT |
| Finished applications | The employer |

There is no Form server and no tracking. Form never shows your passwords to your agent. Other programs you run as your account may be able to read them, so don't let an agent run commands you don't recognize.

[Read the full privacy details](PRIVACY.md).

## What to expect

**Where it works.** Form is tested on practice copies of Greenhouse, Lever and Ashby forms, and on pages that work like parts of Workday, ADP and UKG. Workday often works for real applications, but it varies more between employers. Other sites may work, but aren't guaranteed.

**It won't get past a CAPTCHA.** Form leaves the tab open and asks you to solve it. Tell your agent as soon as you have, because a solved CAPTCHA can expire within a couple of minutes.

**It won't guess the things that matter.** Visa status, criminal history and demographics come only from you, once. "Prefer not to say" is a fine answer. Pay, past employers, background checks and working conditions come from your résumé or saved answers, and your agent asks if neither covers one. It does work out small things, such as how a name is pronounced, and tells you about them.

**Check the employer's rules.** Some don't allow automated applications.

## If something isn't working

```sh
~/Form/form check
```

On Windows, run `~/Form/form.cmd check`.

This looks at each connection and tells you how to fix whatever is broken.

## Manage Form

On Windows, use `~/Form/form.cmd` in place of `~/Form/form` in these commands. Where you see `./form`, use `.\form.cmd`.

### Update

Send your agent **Update Form** on the computer you want to update. It gets the latest version and checks the connection to Chrome. You may need to reload Form in Chrome or restart your agent. Your answers, passwords, documents and application record stay as they are.

<details>
<summary><b>Other ways to update</b></summary>

<br>

If your agent doesn't know how to update Form, send this once:

```text
Update my existing Form installation by following https://raw.githubusercontent.com/liammmcauliffe/form/main/setup-skill/UPDATE.md
```

To do it yourself, run the install command again, or `git pull` and `./form setup` if you cloned it. Chrome updates the Web Store extension separately. Only if you loaded Form from a folder, choose its reload button at `chrome://extensions`. Restart your agent.

</details>

### Switch from a developer copy to the Chrome Web Store

You can keep using Form from a folder. To switch, ask your agent to **Update Form** and wait for Memory to save any edits. Turn off the folder copy at `chrome://extensions`, then [add Form from the Chrome Web Store](https://chromewebstore.google.com/detail/jjllmienaajclkikbofkmfjgfophmklm). Run `~/Form/form check` (Windows `~/Form/form.cmd check`) before removing the disabled copy. Your saved answers stay on your computer.

### Connect another agent

```sh
~/Form/form setup --agent cursor
```

This adds an agent to the ones already connected. Restart that agent afterwards.

### Move the folder

Run `./form setup` from the folder's new place, then run `./form check`. If you loaded the extension from a folder, point Chrome at the new folder. The Store copy needs no change.

### Uninstall

```sh
~/Form/form uninstall
```

This keeps your answers and saved passwords in case you come back. To delete them too, add `--delete-data`.

Then remove Form at `chrome://extensions`, restart your agent, and delete the `~/Form` folder. On Windows, also delete `%LOCALAPPDATA%\Form` if it's there. It holds the copy of Node that Form downloaded.

## Work on Form

You need Node 20 or later. Clone the repository, then run this in its folder:

```sh
npm install
./form setup
npx playwright install chromium
npm run typecheck
npm test
```

On Windows, run `.\form.cmd setup` instead of `./form setup`.

To try local changes in your own Chrome profile, turn off the Store copy and run `./form extension --unpacked` (Windows `.\form.cmd extension --unpacked`). Keep only one copy enabled.

The tests use a separate browser and practice sites on your computer, and never send anything to a real employer.

All the tests take about seven minutes. To run only some files, name them: `npm test -- logins adp`. On Linux, as many run at once as your memory and processor have room for. To choose the number yourself, set `FORM_TESTS_AT_ONCE`.

- [How Form fits together](docs/architecture.md) explains the code.
- [The spec](docs/spec.md) covers what Form should do.
- [The glossary](GLOSSARY.md) defines the words both use.
- The website is one file, [site/index.html](site/index.html). Open it in a browser to see it.

## License

[MIT](LICENSE)
