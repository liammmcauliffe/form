# Working on Form

Read [how Form fits together](docs/architecture.md) first. Words have the meanings in [the glossary](GLOSSARY.md).

## Tests

- While you work, run the files your change touches: `npm test -- logins adp`.
- Before you commit, run them all once: `npm test`. It takes about 7 minutes, and longer with little memory free. Many commands are cut off after 10, so run it in the background, send the output to a file, and wait to be told it's done. Don't check it in a loop.
- `npm test` already runs as many files at once as the computer has room for. Don't write another script to run them in parallel, and don't run two full runs at the same time: each file has a Chrome of its own, which uses about 650 MB.
- On Linux, 9 tests in `install.test.js` fail because they need a Mac. Anything else that fails is worth a look.
- Most of a test's time is spent waiting for a page, as Form does with a real one. Don't shorten Form's own waits to make a test faster.

## Speed

Form's code in `extension/page` runs inside the page, over every question. Going over a long form is the most expensive thing Form does, so don't add another pass for each field.
