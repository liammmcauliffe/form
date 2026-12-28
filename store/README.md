# Putting Form in the Chrome Web Store

Once Form is in the store, people choose **Add to Chrome** instead of turning on Developer mode. Everything here is ready to paste. The parts only you can do are the account, the fee, the declarations and pressing Submit.

## Before you submit

1. Check that https://applywithform.com/privacy.html opens.
2. Run `npm run store`. It makes `dist/form-extension-VERSION.zip`.

## Submit it

1. [Register as a developer](https://chrome.google.com/webstore/devconsole) with a Google account that has 2-step verification. There's a one-time fee. You can't change the account's email address later, so use one you'll keep.
2. Choose **Add new item** and upload the zip.
3. Copy the item's 32-letter id into `STORE_EXTENSION_ID` in `src/shared/paths.js`, but **don't push that yet**: until the listing is live, `form extension` would open a page that doesn't exist.
4. Fill in the tabs with the text below, then submit it for review. Untick publishing automatically, so you choose the moment.

Chrome says most reviews take a few days and some take a few weeks. New developers, new extensions and access to every website all make it slower, and Form is all three.

## When it's approved

1. Publish it, and check that its page opens.
2. Push the `STORE_EXTENSION_ID` change. `form extension` then opens the store page, and setup lets the store's copy connect. People who already have Form get that from "Update Form".
3. On the website, change the example chat's "Here are the three steps" to "Choose Add to Chrome". In the README, drop "or shows you what to press".

People who loaded Form from its folder can keep using that copy. Nobody should have both turned on, because only one can connect at a time.

## Every release after that

1. Raise the version in `package.json`, `package-lock.json` and `extension/manifest.json`.
2. If the extension changed, submit the new zip and wait for approval. The store's copy can trail the rest of Form by days, so a new command in the extension has to be live there before anything on `main` relies on it.
3. If Form starts handling information differently, update `PRIVACY.md`, `site/privacy.html` and the privacy tab, and tell people inside Form.

---

## Store listing

**Category:** Workflow & Planning. **Language:** English.

**Description:**

> Form lets the AI agent you already use, such as ChatGPT, Claude Code, Cursor or Gemini CLI, complete job applications in your browser.
>
> Tell your agent what kind of jobs you want. Form opens each application, fills it in with your answers, attaches your résumé and sends it. You hear from your agent only when something needs you.
>
> WHAT YOU NEED
> Form has two parts: this extension and a small free app on your computer that connects it to your agent. After you add the extension, it gives you one message to send your agent, which installs the app. It works on macOS, with previews for Windows and Linux. Your agent has to be able to run commands on your computer.
>
> WHAT IT DOES
> • Fills in application forms, dropdowns and uploads
> • Remembers each answer, so you give it once
> • Makes the account when an employer needs one, and keeps the password in your computer's secure password store
> • Leaves CAPTCHAs and questions only you can answer for you
> • Shows the jobs that need you one at a time, in Chrome or on your phone
>
> YOU'RE IN CONTROL
> Form sends finished applications by itself. To check each one first, turn off "Submit applications for me".
>
> WHAT INFORMATION FORM USES
> • Your answers, résumé and other documents, which you give it. They're kept on your computer and put in the applications you ask for.
> • The application pages it opens for you. It works only in tabs it opened, and tabs those pages open.
> • Emailed codes. Some employers email a code before they accept an application. When a job is waiting for one, Form can look for it in the Gmail you're signed in to. This is off unless you turn it on, on Form's memory page.
> • Your agent reads your answers and the application pages through Form, so the company that runs it, such as OpenAI for ChatGPT, can see them too. It never sees your passwords.
> • Your private link, if you use it. It connects your phone to your computer. Public relays introduce the two, and can't read what passes between them.
>
> Form has no server, no accounts, no ads and no tracking. Its makers never receive your information. It's free and open source: https://github.com/liammmcauliffe/form
>
> Form isn't affiliated with the companies or agents shown. The applications in the pictures are examples.

**Images**, all in this folder: `icon-128.png` for the icon, `screenshot-1.png` to `screenshot-5.png` in that order, `promo-440x280.png` for the small tile and `marquee-1400x560.png` for the marquee. They use the website's example. Ada and her applications are made up, and the companies are real.

**Website:** https://applywithform.com/ **Support:** https://github.com/liammmcauliffe/form/issues

## Privacy tab

**Single purpose:** Completes job applications in the user's browser, as directed by the AI agent they use.

**Why each permission is needed:**

| Permission | Reason |
|---|---|
| `nativeMessaging` | Connects to Form's app on the user's computer, which keeps their answers and passes on their agent's requests. Without it the extension does nothing. |
| `scripting` | Reads the questions on a job application page and fills in the answers. All the code it runs is in the package. |
| `tabs` | Opens each application in a tab, returns to the ones waiting for the user, and notices when one closes. |
| `webNavigation` | Follows an application from page to page and into tabs it opens, so Form works only in tabs that belong to an application. |
| `storage` | Remembers which tabs are applications, whether the app on the computer has connected before, and the key that links the user's own devices. |
| `sidePanel` | Shows the user what's waiting for them, one question or CAPTCHA at a time, beside the page. |
| `offscreen` | Keeps the encrypted WebRTC connection to the user's own phone or other computer, which a service worker can't hold. It's open only while something is waiting for the user. |
| `debugger` | Lets the user solve a CAPTCHA themselves from their own phone. While they're looking at one, it takes a picture of just that check and passes on their own taps, which the check accepts only as real input. It attaches to that one tab, only while they're looking, and Chrome shows its bar meanwhile. The user's agent can't use it. |
| `alarms` | Reconnects to the app on the computer if the connection drops. |
| Access to all websites | Employers take applications on their own sites and on many different services, so the addresses can't be listed ahead of time. Form acts only in tabs it opened for an application, and tabs those pages open. It also reads mail.google.com for an emailed code, only while a job is waiting for one and the setting is on. |

**Remote code:** No.

**Data it handles.** Tick these: the store counts information as handled even when it stays on the computer.

- Personally identifiable information: name, address, email, phone
- Health information: disability status and accommodations, if the user chooses to answer
- Authentication information: logins for employers' sites
- Personal communications: emailed codes in Gmail
- Website content: the application pages

Leave the rest unticked. Read the three declarations below the list yourself before ticking them. Form is built to meet them, but you're the one making the promise.

**Privacy policy:** https://applywithform.com/privacy.html

## Test instructions tab

> Form needs its companion app and an AI agent that supports MCP. Without them, the extension shows a message with install steps. No account or payment is needed.
>
> To test on macOS:
> 1. Install the companion app. In Terminal, run: curl -fsSL https://raw.githubusercontent.com/liammmcauliffe/form/main/install.sh | sh -s -- --agent other
> 2. Allow this copy of the extension to connect. In Terminal, run: FORM_STORE_ID=PUT_THE_ITEM_ID_HERE ~/Form/form setup --agent other
> 3. Add the extension. Its memory page opens and connects within 30 seconds. Answers typed there are saved in ~/.form.
> 4. To see it work without an agent, open a page: ~/Form/form call open_application '{"url": "ADDRESS OF ANY JOB APPLICATION"}'. The reply lists the questions Form found and the tab's number.
> 5. Fill in the saved answers: ~/Form/form call autofill '{"tab": TAB_NUMBER}'. Nothing is sent unless submit_application is called.
>
> To remove it: ~/Form/form uninstall --delete-data --yes
>
> Source code: https://github.com/liammmcauliffe/form

Put the item's id in step 2 before you paste it.
