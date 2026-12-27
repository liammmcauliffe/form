# Form

Form lets an AI bot someone already has complete job applications in their own Chrome. It is a tool people install from GitHub and set up themselves on macOS, Linux (preview) or Windows (preview).

## Language

**Form**:
The whole tool: the **Extension** and the **Form Skill**, used together.
_Avoid_: Using "Form" for a page's input fields; call that an **Application Form**

**Bot**:
The AI assistant the **Applicant** already uses. It makes every judgment: which jobs fit, what to answer, and when to ask.
_Avoid_: Agent, AI, assistant

**Extension**:
The part of **Form** that lives in Chrome and acts on an **Application Form** at the **Bot**'s direction. It makes no judgments of its own.
_Avoid_: Plugin, autofill

**Form Skill**:
The instructions that teach a **Bot** how to run **Applications** with **Form**.
_Avoid_: Prompt, playbook

**Applicant**:
The person whose jobs are being applied for.
_Avoid_: User, candidate

**Application**:
One attempt to apply for one job on the employer's career site.
_Avoid_: Submission, job

**Application Form**:
The set of questions and uploads an employer's site requires for an **Application**.
_Avoid_: Form

**Handoff**:
A point where an **Application** waits for the **Applicant**, such as a CAPTCHA, while the **Bot** moves on to the next one.
_Avoid_: Failure, error, skip

**Auto-submit**:
The **Applicant**'s choice to let **Applications** be submitted without reviewing each one first. It starts on.
_Avoid_: Autopilot

**Memory**:
Everything **Form** keeps about the **Applicant** between runs: their résumé, their other documents and their **Saved Facts**. It belongs to **Form**, not to the **Bot**.
_Avoid_: Profile, history

**Saved Fact**:
One thing that is true about the **Applicant**, such as their criminal history, held independently of how any **Application Form** words the question.
_Avoid_: Saved answer, response

**Match**:
A record that one exact question was answered from one **Saved Fact**, so **Form** can answer it without the **Bot** next time.
_Avoid_: Rule, training data

**Sensitive Fact**:
A **Saved Fact** that only the **Applicant** can supply and the **Bot** never guesses: visa status, salary, criminal history, or demographics.
_Avoid_: Private question

**Application Log**:
The **Bot**'s record of every **Application** and how it ended.
_Avoid_: Tracker, results
