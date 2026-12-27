# Privacy

Form runs on your computer on macOS, Linux (preview) and Windows (preview). It has no server, no accounts and no tracking.

## What Form saves

- **In `~/.form`:** your résumé, any other documents you add, such as a transcript, your answers, the list of sites where you have a login (without passwords), jobs waiting on you, the record of your applications, and a copy of each job's posting, cover letter and written answers, so your agent can help you prepare for an interview. Only your computer account can read this folder.
- **In your computer's secure password store:** the passwords Form makes, or the one you chose. This is macOS Keychain, Linux Secret Service through `secret-tool` with the keyring unlocked, or Windows DPAPI.

## Who else sees your information

- **The company behind your agent**, such as OpenAI for ChatGPT, sees what your agent reads through Form. That includes your saved answers, your résumé and the application pages. It doesn't include your passwords. Form tells your agent the names and types of your other documents, such as a transcript, but doesn't show it what's inside. Your agent writes any cover letter itself, and Form keeps the text with the record of that job.
- **Employers** see what's in the applications you send them.

## What Form can reach in Chrome

Chrome will say Form can read and change data on all websites, because an application can be on any employer's site. Form only works in tabs it opened, and tabs those pages open.

"Get emailed codes from Gmail" starts turned on. You can turn it off on Form's memory page, and Form then never looks at your email. While it's on and a job is waiting for a code, Form can check the unread messages in the Gmail you're signed in to in Chrome. It opens a message only if it's recent and comes from that job's site, the employer or the service running the application, which marks it as read. Your agent gets the code or link, the sender, the subject and the time. Form saves none of it.

If you connect your inbox to your agent, that's between you and your agent.

## Deleting it

On macOS or Linux, `~/Form/form uninstall --delete-data` removes your answers, résumé, other documents, records and saved passwords. On Windows, use `~/Form/form.cmd uninstall --delete-data`. Without `--delete-data`, they stay on your computer.
