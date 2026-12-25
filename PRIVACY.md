# Privacy

Form runs on your Mac. It has no server, no accounts and no tracking.

## What Form saves

- **In `~/.form`:** your résumé, your answers, the list of sites where you have a login (without passwords), jobs waiting on you, and the record of your applications. Only your Mac account can read this folder.
- **In your Mac's Keychain:** the passwords Form makes, or the one you chose.

## Who else sees your information

- **The company behind your agent**, such as OpenAI for ChatGPT, sees what your agent reads through Form. That includes your saved answers, your résumé and the application pages. It doesn't include your passwords.
- **Employers** see what's in the applications you send them.

## What Form can reach in Chrome

Chrome will say Form can read and change data on all websites, because an application can be on any employer's site. Form only works in tabs it opened, and tabs those pages open.

Form can't read your email. If you connect your inbox to your agent, that's between you and your agent.

## Deleting it

`npm run uninstall-form -- --delete-data` removes your answers, résumé, records and saved passwords. Without `--delete-data`, they stay on your Mac.
