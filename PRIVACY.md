# Privacy

Form runs on your computer on macOS, Linux (preview) and Windows (preview). It has no server, no accounts and no tracking. Form doesn’t automatically send your information to its developers. If you choose to share a problem report, review it first.

## What Form saves

- **In `~/.form`:** your résumé, any other documents you add, such as a transcript, your answers, the list of sites where you have a login (without passwords), jobs waiting on you, the record of your applications, what you decided about each employer's notices, the key to your private link, problem reports, and a copy of each job's posting, cover letter and written answers, so your agent can help you prepare for an interview. Only your computer account can read this folder.
- **In your computer's secure password store:** the passwords Form makes, or the one you chose. This is macOS Keychain, Linux Secret Service through `secret-tool` with the keyring unlocked, or Windows DPAPI.

## Who else sees your information

- **The company behind your agent**, such as OpenAI for ChatGPT, sees what your agent reads through Form. That includes your saved answers, your résumé and the application pages. It doesn't include your passwords. Form tells your agent the names and types of your other documents, such as a transcript, but doesn't show it what's inside. Your agent writes any cover letter itself, and Form keeps the text with the record of that job.
- **Employers** see what's in the applications you send them.

Nobody else sees it, apart from what's described under "Your phone and other computers" below. Form never sells your information, and never uses it for advertising or to decide whether you can get credit.

## What Form can reach in Chrome

Chrome will say Form can read and change data on all websites, because an application can be on any employer's site. Form only works in tabs it opened, and tabs those pages open. Chrome shows a bar saying Form is debugging the browser while you solve a CAPTCHA from another device. That's how it shows you the check and passes on your taps, and it stops when you do.

"Get emailed codes from Gmail" starts turned off, and Form never looks at your email unless you turn it on. Your agent suggests it during setup, but only you can turn it on or off, on Form's memory page. While it's on and a job is waiting for a code or a link, Form can check the unread messages in the Gmail you're signed in to in Chrome. It opens a message only if it's recent and comes from that job's site, the employer or the service running the application, which marks it as read. If a site doesn't say whether it took your application, Form also looks through the senders, subjects and previews of your unread messages for the employer's confirmation, without opening any. Your agent gets the code, link or confirmation, with its sender, subject and time, and nothing about your other mail. Form saves none of it.

If you connect your inbox to your agent, that's between you and your agent.

## Your phone and other computers

When something needs you, your agent can give you a private link that works on any phone or computer. "Answer from your phone or another computer" on Form's memory page turns it off.

- The two devices find each other through public relays run by other people, then connect directly where the network allows it. Everything is encrypted with a key that's only in your link, so the relays can't read it. They can see that two addresses exchanged messages, when and how much. To connect directly, Form asks a server of Google's or Cloudflare's for each device's own internet address.
- The other device sees the jobs waiting for you, their questions, and a live picture of a CAPTCHA. It never gets your saved answers, your résumé or the rest of the page.
- Your agent gives you the link in chat, so the company behind it can see the link. Anyone who has it can see and answer what's waiting. You can replace it on the memory page at any time.
- If you're signed in to Chrome, Chrome's own sync carries the key to your other Chromes, so they can show the same list.

## Problem reports

When Form can't work a page, it can save how that page is built. It leaves out what was typed or chosen, takes out anything it knows about you, and keeps the report on your computer. Nothing is sent unless you send it. Reports sent through GitHub are public, so look at the file first.

## Chrome Web Store rules

Form uses information only to complete job applications for you. Its use of information from your browser, including anything it reads in Gmail, follows the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/policies), including the Limited Use requirements.

If what Form does with your information changes, this page and Form itself will say so.

## Deleting it

On macOS or Linux, `~/Form/form uninstall --delete-data` removes your answers, résumé, other documents, records and saved passwords. On Windows, use `~/Form/form.cmd uninstall --delete-data`. Without `--delete-data`, they stay on your computer.

## Questions

Ask at [github.com/liammmcauliffe/form/issues](https://github.com/liammmcauliffe/form/issues). Issues are public, so leave out anything personal.
