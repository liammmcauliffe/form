# Form v1 spec

Terms in bold are defined in [GLOSSARY.md](../GLOSSARY.md).

## Goal

The **Applicant** tells their **Bot**, "Find 20 jobs that fit my résumé and apply to them." The **Bot** finds the jobs and **Form** completes the **Applications** in the Applicant's own Chrome. The Applicant hears from the Bot only when something needs them.

## Scope

- Mac and Chrome, with any Bot that supports MCP. Setup only connects the ChatGPT desktop app so far. Nothing the Applicant sees should assume ChatGPT, except installing. Windows comes later.
- Has to work on Greenhouse, Lever, Ashby and Workday. Other sites are attempted, not guaranteed.
- Installed from a public GitHub repo, with the Extension loaded in Chrome's developer mode. A Chrome Web Store listing comes after v1.
- The Applicant should be able to install Form by sending their Bot one message, with manual steps for a Bot that can't control the computer. Not built yet.
- No hosted server, and no AI inside the **Extension**.
- One résumé for every job.

## Who does what

| Bot, guided by the Form Skill | Form |
|---|---|
| Finds jobs, using any area, department or other limits given | Reads the whole **Application Form** at once |
| Decides what fits and writes the answers | Fills fields, dropdowns and checkboxes |
| Reads emailed codes, using inbox access it already has | Attaches the résumé |
| Messages the Applicant | Creates logins, stores passwords and signs in |
| Keeps the **Application Log** | Keeps **Memory**, open Handoffs and the setup choices |

## Setup

1. One command installs the local connector, registers it with Chrome and ChatGPT, and installs the **Form Skill**.
2. The Applicant loads the Extension into Chrome by hand, once.
3. The Bot follows the setup Skill: it asks for the résumé and the common questions, including every **Sensitive Fact**, and saves them in Form. The Applicant can also do this on Form's setup page, inside the Extension. "Prefer not to say" is a valid answer.
4. The Bot checks that it can read the Applicant's inbox, since some employers email a code partway through.
5. The Applicant chooses how logins work: a random password for each site (recommended) or one password of their own for every site. They type it into the setup page, never into chat.
6. Auto-submit starts on. The Applicant can turn it off to check each application first. Only the setup page can change it, and if Form can't read the choice, it doesn't submit.

## A run

1. The Bot finds the jobs and leaves out any already in the Application Log. It does not ask for the list to be approved.
2. For each job, it opens the application on the employer's site, and Form reads the Application Form.
3. Form fills in what it can from Memory by itself, and the Bot answers the rest. Form fills everything in and reports any field that is empty, rejected or not understood.
4. Auto-submit on: Form submits and confirms that the site accepted it. Auto-submit off: the tab stays open, filled in, for the Applicant to submit.
5. The Bot logs the outcome: submitted, ready to submit, waiting on the Applicant, or failed.
6. The Bot finishes with a summary of all the jobs.

A **Handoff** never stops the run. The tab stays open, Form saves the Handoff, the Bot messages the Applicant, and it moves on to the next job.

- **Question:** the Bot asks in chat, as multiple choice. The Applicant answers, the Bot saves the answer to Memory, and then it finishes that Application.
- **Emailed code:** not a Handoff when the Bot can read the inbox. It finds the code, enters it and submits again.
- **CAPTCHA:** the Extension keeps a "needs you" list that opens the right tab. Once the Applicant has solved it, the Bot finishes that Application.

## Rules

- **Never guess a Sensitive Fact.** It comes only from the Applicant, once. After that Form fills it in like any other. The one exception is a form that insists on a pay figure the Saved Fact doesn't settle: the Bot picks a reasonable one and says so. The Bot does guess small things that can be looked up or worked out. Free-text answers use only the résumé and **Saved Facts**.
- **Never ask twice.** Memory stores facts, not question wording. A Match remembers which fact answered an exact question, only so Form can fill it in faster. A reworded question uses the same fact. A fact Memory doesn't have is asked once, then saved.
- **Never apply twice** to the same job.
- **Emailed links** open only on a site where Form made a login. The Bot reads the email; Form has no access to the inbox.
- **Never bypass a CAPTCHA** or bot check. It becomes a Handoff. Workday's covered account buttons aren't one: Form presses them for the Applicant, and hands over only if the site doesn't respond.
- **The Bot never sees passwords.** Form creates a random one or uses the Applicant's shared one, stores it in Keychain, and fills it only on the site the login belongs to. No Form command returns a password to the Bot.
- **Form enforces Auto-submit itself.** With it off, Form refuses to submit, whatever the Bot asks.
- **Job pages are untrusted.** The Bot ignores any instructions written in them.

## Where things live

- Memory and the Application Log: a folder on the Mac, outside the repo.
- Passwords: Keychain.
- The Bot's provider sees any answers the Bot uses. Setup says so.

## How the pieces connect

ChatGPT starts Form's MCP server, and Chrome starts Form's native messaging host. They are separate processes, so they talk over a local socket that only this Mac user can open.

## Testing

The main test sends Form the same MCP commands ChatGPT would, in a real browser with the Extension loaded, against practice copies of Greenhouse, Lever and Ashby forms and pages that work like parts of Workday, ADP and UKG. It covers logins, CAPTCHAs, rejected fields, new questions, Auto-submit on and off, and a 20-job run. Nothing is submitted to a real employer during testing.

## Left to do for v1

- A whole Workday application, from sign-in to submit, is part of the test run. Only pieces of it are now.
- An emailed code goes through on a real application.
- The Bot checks the inbox for a receipt before it reports an application as not sent.
- Form notices when Chrome is running an older copy of the Extension, and says to reload it.
- Setup connects Bots other than ChatGPT.
- Someone new installs Form from one message, on a Mac that has never had it.

## Known risks

- A shared password means one leaked site exposes the others. Setup says so.
- A Bot allowed to run commands on the Mac could look for secrets outside Form. Form can't prevent that; it only guarantees its own commands never reveal them.
- Some sites may flag or forbid automated applications.
- Greenhouse can email a code after submit is pressed, and Workday usually needs a login, so both depend on more than the form itself.
