# Working on Form

Read [how Form fits together](docs/architecture.md) first. Words have the meanings in [the glossary](GLOSSARY.md).

## Interface text

Use [Better Microcopy](https://github.com/rileycx/better-microcopy/blob/main/skills/better-microcopy/SKILL.md) whenever you write or review interface text anywhere in Form, including the website, extension, installer, terminal, and messages shown through agents. Read the linked skill if it isn't installed. Check the action behind each control and what happens when it fails.

## Tests

- While you work, run the files your change touches: `npm test -- logins adp`.
- Before you commit, run them all once: `npm test`. It takes about 4 minutes, and longer with little memory free, so run it in the background, send the output to a file, and wait to be told it's done. Don't check it in a loop.
- `npm test` already runs as much at once as the computer has room for, and splits the longest files into parts, even when you name just one: `npm test -- logins` takes a third of the time of `node --test test/logins.test.js`. Don't write another script to run tests in parallel, and don't run two full runs at the same time: each file or part has a Chrome of its own, which uses about 650 MB.
- In a file that imports `test` from `parts.js`, a test can't count on an earlier one having run. Give both the same `group` if it has to.
- On Linux, the installer tests need `expect`. For password tests on a headless machine, use a temporary Secret Service session as in `.github/workflows/platforms.yml`.
- Most of a test's time is spent waiting for a page, as Form does with a real one. Don't shorten Form's own waits to make a test faster.

## Speed

Form's code in `extension/page` runs inside the page, over every question. Going over a long form is the most expensive thing Form does, so don't add another pass for each field.
