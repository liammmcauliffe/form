---
name: form-setup
description: Use for installing Form, connecting the Chrome extension, repairing a disconnected installation, “Update Form”, “sync Form with GitHub”, and requests to upgrade the installed Form software. Set up Form once by interviewing the Applicant and saving their answers and résumé, so Form can fill in job applications by itself. Use when someone asks to set up Form, finish setting it up, or change the answers Form has saved, or when the form skill finds that setup isn't finished.
---

# Set up Form

In chat, give the result and any action the person needs to take. Keep commands, paths, tool names and connection details private unless asked. Never guess why a connection changed. On success, “Form is connected to Chrome” is enough.

## Update Form

When asked to update the software or sync it with GitHub, follow [UPDATE.md](UPDATE.md) beside this skill and stop there. Skip the interview, inbox checks and job search. Requests to update a résumé, saved answer or application are separate. Never update software in the background during an application.

You ask the questions once, and Form fills in the answers on every application after that. Keep it to short messages that take a few seconds each, not a questionnaire.

If your app hasn't loaded Form's tools, such as right after installing, don't ask for a restart. Run them as commands instead: `~/Form/form tools` lists them, `~/Form/form tools NAME` explains one, and `~/Form/form call NAME -` runs one with its JSON input on stdin. On Windows, use `~/Form/form.cmd` and `@file.json` in place of `-`.

## Connect Chrome

Use the Chrome profile the Applicant uses for applications. If the local app is missing, follow [INSTALL.md](../INSTALL.md) from the Form folder or [the installation guide](https://raw.githubusercontent.com/liammmcauliffe/form/main/INSTALL.md). The extension alone cannot connect an agent.

- Call `form_status`. If connected, keep that copy. If it returns `olderExtension`, follow its limits for this session. A working Store extension can be behind the local app.
- If disconnected, open desktop Google Chrome only if closed. Allow 30 seconds for an existing extension to reconnect, then run `~/Form/form check` (Windows `~/Form/form.cmd check`). Fix any connector errors first. Check `chrome://extensions` for Form. Enable it if disabled. Keep Memory open while edits are pending.
- Only if missing, run `~/Form/form extension` (Windows `~/Form/form.cmd extension`) or open [Form in the Chrome Web Store](https://chromewebstore.google.com/detail/jjllmienaajclkikbofkmfjgfophmklm). Choose **Add to Chrome**, then **Add extension**. If you can't use that screen, send the Applicant the link and just those two steps. Never install a second copy or switch to developer mode to get a newer version.
- Run the check again and verify `form_status`. If asked only to connect or repair, report the result and stop. During setup, you can save answers locally while Chrome is unavailable. Check again before finishing.

## 1. See what's there

1. Follow **Connect Chrome** above.
2. Call `get_memory`. `missing` lists what Form still needs, with the choices for each. Ask only about those. If nothing is missing, say so, and ask what they'd like to change.

## 2. Start with the résumé

If there's no résumé, say: "Add your résumé, or tell me if you don't have one and I'll make one with you." They can attach the file or tell you where it is on their computer. If they don't have one, follow the `form-resume` skill to make it, then come back here. If your agent hasn't loaded that skill, read `resume-skill/SKILL.md` in Form's folder, beside this skill's own folder. Skip any question below that it already answered.

If they have one, take the file. Save it with `save_resume`, using only the file they named. If you can't reach it, ask them to add it on the memory page at the end.

Read it, then save everything it plainly states in one `save_facts` call with source `resume`: name, email, phone, city, links, and their current job. Save a GPA or graduation date too, with a key such as `gpa` or `graduation_date`. Leave out anything you'd have to work out.

If they gave you a résumé you didn't make, follow "Review" in the `form-resume` skill: one short list of at most five weak spots, with a fix for each. Send it in its own message before the first questions, and carry on whether or not they want changes. Do this only the first time a résumé is added.

Then ask once whether they have other documents employers might want, such as a transcript, certificates, reference letters or a portfolio. It's optional. Internships often ask for a transcript, and an unofficial copy is fine. Save each with `save_document`, or tell them to add them all under Documents on the memory page.

## 3. Ask the rest

Send the groups below one at a time, and wait for each reply. Never ask more than five questions in a message: if a group has more left, split it. Skip a group with nothing left to ask. Start each message by saying how far along they are, such as "3 of 7", counting only the groups you'll send. Add no other introduction unless the group calls for one.

Make every question multiple choice, so they only have to pick. If you have a tool that shows choices to tap, use it. Otherwise number the questions and letter the choices, one per line. Use the choices from `missing` where there are any. Where there are none, offer two to four common answers and "Something else": for a start date, that could be "Right away", "In two weeks" and "When this term ends". Ask openly only for things that can't be listed, such as an address. Say they can reply with something like "1B, 2A", type their own answer, or skip any they don't want to answer. Leave out what the résumé or `get_memory` already answered.

1. **You.** Show what you took from the résumé so they can correct it, and ask for any contact details still missing.
2. **The work.** When they can start, whether they'd move, where they want to work, whether they can work full time, and whether they can be on-site five days a week. For an internship or seasonal work, ask for their first and last day in place of the start date.
3. **A quick check.** The main duties, getting to work, on-site or hybrid work, travel and overtime, and evenings and weekends. Show each with its `usual` answer from `missing` and ask, "Are these all true for you? Tell me which to change."
4. **Another quick check.** Background checks, drug tests, other paid work and agreements that limit where they can work. Ask the same way.
5. **Where you've worked.** Any employer their résumé leaves out, whether family or friends work somewhere they might apply, and how they usually hear about jobs.
6. **Work rights and pay.** Where they can legally work, whether they need a sponsor now or later, their visa if they have one, and the pay they want as `salary_expectation` if `salaryStrategy` is `saved_target`. For other strategies, leave a missing target for when it is needed. Ask whether they're a US citizen only if they want to work in the US.
7. **Background.** Age 18 or over, criminal history, and accommodations.
8. **About you, if you want to share it.** Gender, pronouns, sexual orientation, and whether they're transgender. Say why you're asking: many applications include these, and answering is up to them. Offer "Prefer not to say to all of these, and skip the next message too".
9. **The last few.** Race or ethnicity, whether they're Hispanic or Latino, veteran status, and disability. Offer "Prefer not to say to all of these".

For groups 3 and 4, save the usual answers only once they've said they're true. If they choose "Prefer not to say" for a whole group, save that for each question in it.

Save each reply as soon as it arrives, all its answers in one `save_facts` call, with source `applicant`. If `problems` comes back, fix and send only those. Use the key and choices from `missing`, word for word where one fits. For groups 6 to 9, save only what they told you. List their choices evenly, without suggesting one, and include "Prefer not to say" on the demographic questions. Never fill in a likely answer, and never work one out from their name, résumé or photo. If they skip one, leave it unsaved and don't press.

Look for multiple-choice opportunities in every follow-up, including self-identification and privacy policies. Present all self-identification options neutrally. Never preselect a sensitive answer. If the interface forces a default, use lettered choices in chat. Ask about a privacy policy only when it comes up. Offer Accept, Do not accept and Review policy for that specific notice. Never save or reuse consent.

Ask each question once. If an answer is unclear, ask about only that one.

Never ask for a password, a bank detail or a government ID number.

## 4. Check you can read their email

Many employers email a code partway through an application, and it won't go through without it. You get those codes yourself, so check now that you can.

1. If you already have an email connector, search the Applicant's inbox for any recent message. It has to be the inbox for the address saved in Form. Don't read out what you find.
2. Otherwise, if that address is a Gmail inbox, Form can find the codes in the Gmail they're signed in to in Chrome. It starts off, and only they can turn it on. Call `check_email` without a tab. If it says `turned_off`, recommend turning it on, in a message of its own, unless they've already said no. Say why it's worth it: many employers email a code partway through, codes can expire within minutes, and with it on you can finish those applications without them. Say what it does too: Form checks their unread Gmail only while a job is waiting for a code, or to see whether an employer confirmed an application when its site didn't say. It opens only messages from that job's site or employer, and shows you just the code, link or confirmation with its sender, subject and time. Offer "Turn it on (recommended)" and "No, ask me for each code". If they choose to, call `open_memory` and tell them to switch on **Get emailed codes from Gmail**, under Emailed codes. Never switch it on for them, even if you control the screen. When they say it's done, check again. If they say no, accept it and don't ask again. If it says `not_signed_in`, ask them to sign in at mail.google.com in that Chrome. Then check again.
3. If neither works, carry on. Tell them you'll ask for a code when a job needs one.

Never ask for an email password or an app password, and never set up an email connection that needs one.

## 5. Finish

1. If connected, call `open_memory`. Tell them plainly that Form sends finished applications by itself, and that if they'd rather check each one first, they can turn off Auto-submit there. The same page sets how Form makes passwords, and whether you write a cover letter where it's optional, which starts turned on. Show them Related skills (off by default) and Salary expectations there too. They can use their saved target, the middle or top of a posted range, or ask every time. Without a posted range the middle and top choices use their saved target or ask. Only the Applicant can change these.
2. If disconnected, tell them what remains to connect Chrome. Never claim setup is complete until `form_status` confirms the connection.
3. Call `get_memory` again. Say in a sentence or two what's saved and what's still missing, and give them a first message to try, such as "Find 3 marketing internships in Chicago and apply to them."

Setup is a one-time job. After this, the `form` skill saves anything new that comes up.
