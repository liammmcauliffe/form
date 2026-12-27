<img src=".github/header.svg" width="100%" alt="Form. Ask your agent for a job. Form does the rest.">

Tell your agent what kind of jobs you want. Form opens each application in your own Chrome, fills it out, attaches your résumé and sends it. You hear from your agent only when something needs you.

It works with ChatGPT's desktop app, Codex, Claude Code, Cursor and Gemini CLI. Other agents that support MCP can use it too, with one step by hand.

**If you're an AI agent installing Form for someone,** follow [INSTALL.md](https://raw.githubusercontent.com/liammmcauliffe/form/main/INSTALL.md).

This is version 0.9, an early release. It's tested most on macOS. Start with a job or two and check what it sends.

## Install

Send your agent this message:

> Install Form for me: https://github.com/liammmcauliffe/form

It downloads Form, connects it, and adds it to Chrome or shows you what to press. Then it carries straight on: it asks for your résumé and a few groups of questions, and saves your answers in Form. You only do this once. To check or change anything, click Form in Chrome's toolbar and choose **Memory**.

You need a macOS, Linux (preview), or Windows (preview) computer, regular desktop Google Chrome, and an agent that can run commands on it. The installer gets Node and anything else Form needs, without admin rights.

### Install it yourself

If you don't use ChatGPT or Codex, replace `chatgpt` with `claude`, `cursor`, `gemini` or `other` in these commands. Codex uses `chatgpt`.

1. Run the installer for your computer.
   - **macOS:** In Terminal:

     ```sh
     curl -fsSL https://raw.githubusercontent.com/liammmcauliffe/form/main/install.sh | sh -s -- --agent chatgpt
     ```

   - **Linux (preview):** Saving passwords needs `secret-tool` and an unlocked keyring. The installer adds `secret-tool` on Debian and Ubuntu; elsewhere, install `libsecret`. In a terminal:

     ```sh
     curl -fsSL https://raw.githubusercontent.com/liammmcauliffe/form/main/install.sh | sh -s -- --agent chatgpt
     ```

   - **Windows (preview):** In Windows PowerShell 5.1:

     ```powershell
     Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/liammmcauliffe/form/main/install.ps1 -OutFile "$env:TEMP\form-install.ps1"
     powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\form-install.ps1" -Agent chatgpt
     ```

     `-ExecutionPolicy Bypass` applies only to this one script; it doesn't change your PowerShell policy.

2. Add Form to Chrome: run `~/Form/form extension` on macOS or Linux, or `~/Form/form.cmd extension` on Windows. Follow the three steps it prints.
3. Quit your agent, open it again, and send "Set up Form".

Setup leaves your agent's other tools and skills alone, and saves a copy of its settings before changing them.

## Connect your email

Some sites email a code or a link before they let you in. There are two ways to have these dealt with for you:

- **Gmail in Chrome.** Form looks in the Gmail you're already signed in to, and gives your agent only the code or link for that job. There's no password to make. This starts turned on. To turn it off, click Form in Chrome's toolbar, choose **Memory**, and switch off "Get emailed codes from Gmail".
- **Your agent's own email connection.** In ChatGPT, that's under Apps in its settings.

Use the inbox for the address you gave Form. Otherwise, your agent asks you for the code. Form never needs your email password or an app password, and only opens links to sites where it made an account.

## Your first run

Keep Chrome open and start small. Send your agent:

> Use Form to find 3 product design jobs in Chicago that fit my résumé and apply to them.

Form sends each application once it's finished. If you'd rather check them first, click Form in Chrome's toolbar and turn off "Submit applications for me", and each one stays open in its tab for you to submit. On a longer application, Form then presses "Continue" only if the page shows that more steps follow. If it doesn't say, Form leaves that button to you too.

If an application needs you, your agent moves on to the next one. Click Form in Chrome's toolbar to see what's waiting, and choose one to open its tab.

## Your data

- Your résumé, other documents, answers and record of applications stay in `~/.form` on your computer, where only your account can read them.
- Passwords are kept in your computer's secure password store: Keychain on macOS, Secret Service through `secret-tool` on Linux, or DPAPI on Windows. Form never shows them to your agent. Other programs you run as your account may be able to read them, so don't let an agent run commands you don't recognize.
- There is no Form server. The company behind your agent, such as OpenAI for ChatGPT, does see any answers it uses.
- [PRIVACY.md](PRIVACY.md) has the details.

## What Form won't do

- **Get past a CAPTCHA.** It leaves the tab open and asks you to solve it. Tell your agent once you have, because a solved CAPTCHA can expire within a couple of minutes.
- **Guess the things that matter.** Visa status, criminal history and demographics come from you, once. After that, Form fills them in for you. "Prefer not to say" is a fine answer. Pay, past employers, background checks and working conditions come from your résumé or your saved answers as well, and your agent asks if neither covers one. It does work out small things, such as how a name is pronounced, and tells you about them.

Form is tested on practice copies of Greenhouse, Lever and Ashby forms, and on pages that work like parts of Workday, ADP and UKG. Workday often works for real applications, but it varies more between employers. Other sites may work, but aren't guaranteed. Some employers don't allow automated applications, so check first.

## If something isn't working

```
~/Form/form check
```

On Windows, run `~/Form/form.cmd check`.

It looks at each connection and tells you how to fix whatever is broken.

## Connect another agent

```
~/Form/form setup --agent cursor
```

On Windows, run `~/Form/form.cmd setup --agent cursor`.

This adds an agent to the ones already connected.

## Update

Tell your agent **Update Form** on the computer you want to update. It checks GitHub’s `main` branch, refreshes the installed software and skills, and checks the Chrome connection. It may need you to reload Form in Chrome or restart the agent. Each computer keeps its own answers, passwords, documents and application history.

If your agent has an older copy of the skill, send this once:

> Update my existing Form installation by following https://raw.githubusercontent.com/liammmcauliffe/form/main/setup-skill/UPDATE.md

### Manual update

Run the install command again, or `git pull` and `./form setup` if you cloned it (`.\form.cmd setup` on Windows). Then open `chrome://extensions`, choose the reload button on Form, and restart your agent.

If you move the folder, run `./form setup` from its new place (`.\form.cmd setup` on Windows) and load the extension again.

## Uninstall

```
~/Form/form uninstall
```

On Windows, run `~/Form/form.cmd uninstall`.

This keeps your answers and saved passwords in case you come back. To delete them too, add `--delete-data`.

Then remove Form at `chrome://extensions`, restart your agent, and delete the `~/Form` folder. On Windows, also delete `%LOCALAPPDATA%\Form` if it's there: it holds the Node that Form downloaded.

## Work on Form

```
npm install
./form setup
npx playwright install chromium
npm run typecheck
npm test
```

On Windows, run `.\form.cmd setup` instead of `./form setup`.

The tests use a separate browser and practice sites on your computer, and never send anything to a real employer. [How Form fits together](docs/architecture.md) explains the code, [the spec](docs/spec.md) covers what Form should do, and [the glossary](GLOSSARY.md) defines the words both use.

The website is one file, `site/index.html`. Open it in a browser to see it.

## License

[MIT](LICENSE)
