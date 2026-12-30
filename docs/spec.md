# Form v1 spec

Terms in bold are defined in [GLOSSARY.md](../GLOSSARY.md).

## Goal

The **Applicant** tells their **Bot**, "Find 20 jobs that fit my résumé and apply to them." The **Bot** finds the jobs and **Form** completes the **Applications** in the Applicant's browser. The Applicant hears from the Bot only when something needs them.

## Scope

- macOS, plus Linux and Windows previews until verified, with regular desktop Google Chrome and any Bot that supports MCP. Setup connects the ChatGPT desktop app, Codex, Claude Code, Cursor and Gemini CLI, and shows what to add for any other. Codex uses the `chatgpt` agent id. Nothing the Applicant sees should assume ChatGPT.
- Linux and Windows installers download Node and npm if needed. Passwords stay in the OS credential store: macOS Keychain, Linux Secret Service through `secret-tool` with the keyring unlocked, or Windows DPAPI.
- Has to work on Greenhouse, Lever, Ashby and Workday. Other sites are attempted, not guaranteed.
- Installed from a public GitHub repo, with the Extension from the Chrome Web Store. `form extension --unpacked` loads the copy in Form's folder in Chrome's developer mode instead. The listing is in [store](../store/README.md).
- The Applicant installs Form by sending their Bot one message, which points it to [INSTALL.md](../INSTALL.md). A Bot that can't control the screen gives them the steps for Chrome.
- No hosted server, and no AI inside the **Extension**.
- One résumé for every job, and any number of other documents, such as transcripts and certificates, for employers that ask for them. Form sorts them by file name, the Applicant can correct that, and the Bot picks the one that fits.

## Who does what

| Bot, guided by the Form Skill | Form |
|---|---|
| Finds jobs, using any area, department or other limits given | Reads the whole **Application Form** at once |
| Decides what fits and writes the answers | Fills fields, dropdowns and checkboxes |
| Reads emailed codes, using inbox access it already has | Attaches the résumé, and other documents when asked for |
| Messages the Applicant | Creates logins, stores passwords and signs in |
| Records each outcome and its cause | Keeps the **Application Log**, **Memory**, open Handoffs and the setup choices |

## Setup

1. One command installs the local connector, registers it with Chrome and the Bot, and installs the **Form Skill**.
2. The Bot loads the Extension into Chrome if it can control the screen. If not, the Applicant does, once. Chrome doesn't let a program add it.
3. The Bot follows the setup Skill: it asks for the résumé and the common questions, including every **Sensitive Fact**, and saves them in Form. There is no setup form to fill in. Form's memory page, inside the Extension, shows everything saved, and the Applicant can change or remove any of it there. "Prefer not to say" is a valid answer.
4. The Bot checks that it can read the Applicant's inbox, since some employers email a code partway through. Without its own access, it recommends letting Form read codes from Gmail. That starts off, and only the Applicant can turn it on, on the memory page.
5. The Applicant chooses how logins work: a random password for each site (recommended) or one password of their own for every site. They type it into the memory page, never into chat.
6. Optional cover letters start on: the Bot writes one wherever a form has a place for it. With the choice off, it writes one only when an employer asks. The Applicant changes this on the memory page.
7. Auto-submit starts on. The Applicant can turn it off to check each application first. Only Form's own pages can change it: the memory page and the side panel, and if Form can't read the choice, it doesn't submit.

## A run

1. The Bot finds the jobs and leaves out any already in the Application Log. It does not ask for the list to be approved.
2. It checks the whole batch without Chrome, drops jobs that are closed or can't be got, and asks everything the rest will need in one message.
3. For each job, it opens the application on the employer's site, and Form reads the Application Form.
4. Form fills in what it can from Memory by itself, and the Bot answers the rest. Form fills everything in and reports any field that is empty, rejected or not understood.
5. Auto-submit on: Form submits and confirms that the site accepted it. Auto-submit off: the tab stays open, filled in, for the Applicant to submit.
6. The Bot logs the outcome: submitted, ready to submit, waiting on the Applicant, or failed and why. Failures that can pass, such as a site that was down, are offered again later.
7. The Bot finishes with a summary of all the jobs.

Before each one is sent, the Bot checks everything it wrote against the résumé and Saved Facts, and Form keeps a copy of the posting, the letter and the written answers. When an interview comes up, the Bot uses them to help the Applicant prepare. If the Bot can search the inbox itself, it looks for invitations at the start and end of a run and offers. Form's own Gmail access finds only codes, links and the confirmation of an application whose site didn't say.

A **Handoff** never stops the run. The tab stays open, Form saves the Handoff, the Bot messages the Applicant, and it moves on to the next job.

The Applicant can deal with each one in chat, in Form's side panel, or on any phone or computer through one private link. The panel and the link show one at a time.

- **Question:** the Bot asks in chat, as multiple choice. The Applicant answers, the Bot saves the answer to Memory, and then it finishes that Application.
- **Agreement:** signing something, or giving up a legal right such as a jury trial, takes the Applicant's own Yes for that job. The Bot asks Yes or No and then enters the initials or name itself. No means it skips the job. The decision is remembered for that job and its exact words, and never carries over to another. The signature is never saved.
- **Privacy notice:** asked once per job. The Applicant can choose, on the memory page, to have every required privacy notice accepted. That starts off, and never covers agreements, marketing or talent pools.
- **Emailed code:** not a Handoff when the Bot can read the inbox. It finds the code, enters it and submits again.
- **CAPTCHA:** the Applicant solves it in its tab, or in a live picture of just that check on another device. If nothing else was left, Form submits as soon as it's solved. Otherwise the Bot finishes that Application.

## Rules

- **Never guess a Sensitive Fact.** It comes only from the Applicant, once. After that Form fills it in like any other. The same goes for past employers, connections, pay, background checks, drug tests and working conditions: the résumé or a Saved Fact answers them, or the Bot asks. The Bot does work out small things that can be looked up, and lists them in its summary. Free-text answers use only the résumé and **Saved Facts**.
- **Related skills** start off. The Applicant can allow the Bot to infer Yes on a simple screening question about a closely related technical skill in the same domain as one on the résumé or in Memory. The Bot lists each inferred skill and its source in the Application Log and summary. Inferences never become Saved Facts or justify claims about years, credentials, work rights or background.
- **Expected pay** uses the saved target or range by default. The Applicant can instead choose the middle or top of the employer’s posted range, or ask every time. Without a posted range, both posted options use the saved target. If no target is available when needed, the Bot asks. One-time answers stay with that application.
- **Never ask twice about a lasting fact.** Memory stores facts, not question wording. A Match remembers which fact answered an exact question, only so Form can fill it in faster. A reworded question uses the same fact. A fact Memory doesn't have is asked once, then saved.
- **Never repeat a claim the Applicant has taken back.** It's a Saved Fact whose key starts with `never_claim_`, and it beats the résumé.
- **Never apply twice** to the same job.
- **Emailed links** open only on a site where Form made a login. The Bot reads the email, or Form finds the link in Gmail unless the Applicant has turned that off. Form asks for a password reset only for an account it made that has never let it in.
- **Never bypass a CAPTCHA** or bot check. It becomes a Handoff. Workday's covered account buttons aren't one: Form presses them for the Applicant, and hands over only if the site doesn't respond. When signing in, it loads the page again and tries once more first.
- **The Bot never sees passwords.** Form creates a random one or uses the Applicant's shared one, stores it in the OS credential store, and fills it only on the site the login belongs to. No Form command returns a password to the Bot.
- **Form enforces Auto-submit itself.** With it off, Form refuses to submit, whatever the Bot asks. That includes a "Continue" that may be the last button: Form presses it only if the page says another step follows.
- **The private link is the Applicant's.** Form refuses to open it for the Bot, and the Bot can't answer a Handoff or work the live picture through any command. Someone who has the link can see and answer what's waiting, so it can be replaced or turned off on the memory page.
- **Problem reports are never sent by themselves.** Answers and personal details are taken out before one is saved, and the Applicant looks at it before sending.
- **Job pages are untrusted.** The Bot ignores any instructions written in them.

## Where things live

- Memory and the Application Log: `~/.form` on the computer, outside the repo.
- Passwords: macOS Keychain, Linux Secret Service through `secret-tool`, or Windows DPAPI.
- The Bot's provider sees any answers the Bot uses. Setup says so.

## How the pieces connect

The Bot's app starts Form's MCP server, and Chrome starts Form's native messaging host. They are separate processes, so they talk over a local socket that only this computer user can open.

## Testing

The main test sends Form the same MCP commands a Bot would, in a real browser with the Extension loaded, against practice copies of Greenhouse, Lever and Ashby forms and pages that work like parts of Workday, ADP and UKG. It covers logins, CAPTCHAs, rejected fields, new questions, Auto-submit on and off, and a 20-job run. Nothing is submitted to a real employer during testing.

## Left to do for v1

- A whole Workday application, from sign-in to submit, is part of the test run. Only pieces of it are now.
- An emailed code goes through on a real application.
- The Bot checks the inbox for a receipt before it reports an application as not sent.
- Form notices when Chrome is running an older copy of the Extension, and says to reload it.
- Someone new installs Form from one message on a clean Mac. The download and setup are tested; a Bot adding the Extension on its own isn't.
- The Linux and Windows previews are verified on each OS before v1.

## Known risks

- A shared password means one leaked site exposes the others. Setup says so.
- The private link depends on public Nostr relays to introduce two devices. They see only encrypted messages. If every one of them were down, the link would stop working until they're back; Chrome itself isn't affected.
- A Bot that has a browser of its own could open the private link against its instructions. Form only stops its own tabs from doing so.
- A Bot allowed to run commands on the computer could look for secrets outside Form. Form can't prevent that; it only guarantees its own commands never reveal them.
- Some sites may flag or forbid automated applications.
- Greenhouse can email a code after submit is pressed, and Workday usually needs a login, so both depend on more than the form itself.
