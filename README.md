# Form

Tell your agent what kind of jobs you want. Form opens each application in your own Chrome, fills it out, attaches your résumé and sends it. You hear from your agent only when something needs you.

Setup connects Form to the ChatGPT desktop app. Form's tools use MCP, so support for other agents is planned.

## What you need

- A Mac
- Google Chrome
- The [ChatGPT desktop app](https://chatgpt.com/download)
- [Node](https://nodejs.org) 20 or later

## Install

1. Download this repo and put it somewhere it can stay, such as your home folder.
2. In Terminal, go to that folder and run:

   ```
   npm run setup
   ```

3. Follow the steps it prints. You'll load the Form extension into Chrome, then quit ChatGPT and open it again.
4. In ChatGPT, send "Set up Form". It asks for your résumé and a few groups of questions, and saves your answers in Form. You only do this once. To check or change anything, click Form in Chrome's toolbar and choose **Set up**.

Setup adds Form to ChatGPT's settings and leaves your other tools and skills alone. It saves a copy of your settings first.

## Connect your email

Some sites email a code or a link before they let you in. Connect Gmail to ChatGPT in its settings, under Apps, and ChatGPT can deal with these for you. Use the inbox for the address you gave Form. Without it, you'll be asked. Form itself never sees your inbox, and only opens links to sites where it made an account.

## Your first run

Keep Chrome open and start small. In ChatGPT, send:

> Use Form to find 3 product design jobs in Chicago that fit my résumé and apply to them.

Form sends each application once it's finished. If you'd rather check them first, turn off "Submit applications for me" on the setup page, and each one stays open in its tab for you to submit. There's one exception: on a longer application, if the last button only says something like "Continue" and the page gives no sign that it's the last step, Form can't tell and may send it.

If an application needs you, your agent moves on to the next one. Click Form in Chrome's toolbar to see what's waiting, and choose one to open its tab.

## Your data

- Your résumé, answers and record of applications stay in `~/.form` on your Mac, where only your account can read them.
- Passwords are kept in your Mac's Keychain, and Form never shows them to your agent. Other programs you run on this Mac could read them from Keychain without asking, so don't let an agent run commands you don't recognize.
- There is no Form server. The company behind your agent, such as OpenAI for ChatGPT, does see any answers it uses.
- [PRIVACY.md](PRIVACY.md) has the details.

## What Form won't do

- **Get past a CAPTCHA.** It leaves the tab open and asks you to solve it. Tell your agent once you have, because a solved CAPTCHA can expire within a couple of minutes.
- **Guess the things that matter.** Visa status, criminal history and demographics come from you, once. After that, Form fills them in for you. "Prefer not to say" is a fine answer. Your agent does make small guesses, such as how a name is pronounced or a reasonable pay band when a form insists on one, and tells you about them.

Form is tested on practice copies of Greenhouse, Lever and Ashby forms, and on pages that work like parts of Workday, ADP and UKG. Workday often works for real applications, but it varies more between employers. Other sites may work, but aren't guaranteed. Some employers don't allow automated applications, so check first.

## If something isn't working

```
npm run check
```

It looks at each connection and tells you how to fix whatever is broken.

## Update

Download the new version into the same folder (`git pull` if you cloned it) and run `npm run setup` again. Then open `chrome://extensions`, choose the reload button on Form, and quit and reopen ChatGPT.

If you move the folder, run `npm run setup` from its new place and load the extension again.

## Uninstall

```
npm run uninstall-form
```

This keeps your answers and saved passwords in case you come back. To delete them too:

```
npm run uninstall-form -- --delete-data
```

Then remove Form at `chrome://extensions`, and quit and reopen ChatGPT.

## Work on Form

```
npm install
npx playwright install chromium
npm run typecheck
npm test
```

The tests use a separate browser and practice sites on your Mac, and never send anything to a real employer. [How Form fits together](docs/architecture.md) explains the code, [the spec](docs/spec.md) covers what Form should do, and [the glossary](GLOSSARY.md) defines the words both use.

The website is one file, `site/index.html`. Open it in a browser to see it.

## License

[MIT](LICENSE)
