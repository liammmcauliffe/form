import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Link } from '../src/mcp/link.js';
import { field, startForm } from './harness.js';
import { test } from './parts.js';
import { startSubmitting } from './practice/submitting.js';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startSubmitting>>} */
let practice;
before(async () => {
  [form, practice] = await Promise.all([startForm({ autoSubmit: false }), startSubmitting()]);
});
after(async () => {
  await form?.close();
  await practice?.close();
});

const open = (/** @type {string} */ path) => form.call('open_application', { url: `${practice.url}/${path}` });
const submit = (/** @type {any} */ page) => form.call('submit_application', { tab: page.tab });

const button = (/** @type {any} */ result, /** @type {string} */ label) => {
  const { buttons } = result.form ?? result;
  const found = buttons.find((/** @type {any} */ item) => item.label === label);
  assert.ok(found, `No button labelled "${label}" in ${JSON.stringify(buttons)}`);
  return found;
};
const press = (/** @type {any} */ result, /** @type {string} */ label) =>
  form.call('press_button', { tab: (result.form ?? result).tab, button: button(result, label).id });

const ADA = { Name: 'Ada', Email: 'ada@example.com' };
const openFilled = async (/** @type {string} */ path, /** @type {Record<string, string>} */ answers = ADA) => {
  const page = await open(path);
  await form.fill(page, answers);
  return page;
};

const isWaiting = async (/** @type {string} */ job) =>
  (await form.call('list_handoffs')).handoffs.some((/** @type {any} */ handoff) => handoff.job === job);

/** Uses the switch the way the Applicant does. @param {boolean} on */
async function setAutoSubmit(on) {
  const page = await form.formPage('memory.html');
  await page.locator('#auto-submit:enabled').waitFor();
  const control = page.getByRole('switch', { name: 'Submit applications for me' });
  // Nothing is saved, or said, when it's already that way.
  if ((await control.isChecked()) !== on) {
    await control.click();
    await page.locator('#auto-submit-state', { hasText: 'Saved' }).waitFor();
  }
  await page.close();
}

test('buttons are listed with what they do, without the rest of the site', async () => {
  const page = await open('page/Listing');
  assert.deepEqual(
    page.buttons.map((/** @type {any} */ { label, kind }) => [label, kind]),
    [['Add another link', 'add'], ['Submit application', 'submit']],
  );
  assert.equal(button(await open('jobpage/Listing'), 'Apply for this job').kind, 'start');
  assert.equal(button(await open('native/Listing'), 'Apply').kind, 'submit');
  assert.equal(button(await open('vague/Listing'), 'Let’s go!').kind, 'unknown');
  assert.deepEqual(
    (await open('embedded/Listing')).buttons.map((/** @type {any} */ { label, kind }) => [label, kind]),
    [['Apply now', 'submit'], ['Add another link', 'add'], ['Submit application', 'submit']],
  );
});

test('an embedded application is confirmed even when the page around it has a form too', async () => {
  await setAutoSubmit(true);
  const page = await openFilled('embedded/Beside?beside');
  const result = await submit(page);
  await setAutoSubmit(false);
  assert.equal(result.status, 'submitted');
  assert.match(result.evidence, /Thank you for applying/);
  assert.equal(practice.received.Beside, 1);
});

test('a pop-up message gets a clear answer, and the tab works again once it closes', { timeout: 120_000 }, async () => {
  const page = await open('alert/Popup');
  const site = form.page('alert/Popup');
  const shown = site.waitForEvent('dialog');
  await site.evaluate('showAlert()');
  const dialog = await shown;
  await assert.rejects(form.call('read_form', { tab: page.tab }), (/** @type {any} */ error) => error.code === 'page_busy' && /pop-up/.test(error.message));
  await dialog.accept();
  assert.equal((await form.call('read_form', { tab: page.tab })).fields.length, 1);
});

test('a page that never finishes loading still submits, and says so', { timeout: 120_000 }, async () => {
  await setAutoSubmit(true);
  const page = await openFilled('stuck/Stuck', { Name: 'Ada' });
  const result = await submit(page);
  await setAutoSubmit(false);
  assert.equal(result.status, 'submitted');
  assert.equal(practice.received.Stuck, 1);
});

test('starting from the job page opens the Application Form in the same tab', async () => {
  const page = await open('jobpage/Start');
  const started = await press(page, 'Apply for this job');
  assert.equal(started.status, 'pressed');
  assert.equal(started.form.tab, page.tab);
  assert.deepEqual(started.form.fields.map((/** @type {any} */ item) => item.label), ['Name', 'Email']);
});

test('Apply on a job page with questions of its own starts the application instead of submitting', async () => {
  const page = await open('sapjob/SapJob');
  assert.equal(button(page, 'Apply now').kind, 'start');
  const menu = await press(page, 'Apply now');
  assert.equal(menu.status, 'pressed');
  assert.ok(button(menu, 'Start applying'));
  const opened = await press(menu, 'Apply now »');
  assert.deepEqual(opened.form.fields.map((/** @type {any} */ item) => item.label), ['Name', 'Email']);
  assert.equal(practice.received.SapJob, undefined);
});

test('a menu of ways to apply, beside a job search and job alerts, leads to the application', async () => {
  const page = await open('sapmenu/SapMenu');
  assert.deepEqual(page.fields, [], 'searching and job alerts are not part of applying');
  assert.equal(button(page, 'Apply now').kind, 'start');
  const menu = await press(page, 'Apply now');
  assert.equal(menu.message, undefined, 'an opened menu is a change');
  assert.equal(button(menu, 'Apply Now').kind, 'start');
  assert.ok(!menu.form.buttons.some((/** @type {any} */ { label }) => /help/i.test(label)));
  assert.ok(!menu.form.buttons.some((/** @type {any} */ { kind }) => kind === 'submit'));
  const asked = await press(menu, 'Apply Now');
  assert.equal(button(asked, 'Start').kind, 'start');
  const email = asked.form.fields.find((/** @type {any} */ { label }) => /email/i.test(label));
  const filled = await form.call('fill_form', { tab: page.tab, answers: [{ field: email.id, value: 'ada@example.com' }] });
  assert.equal(filled.results[0].status, 'filled');
  const opened = await press(filled, 'Start');
  assert.deepEqual(opened.form.fields.map((/** @type {any} */ { label }) => label), ['Name', 'Email']);
  assert.equal(practice.received.SapMenu, undefined);
});

test('a page that opens the Application Form in a new tab hands over that tab', async () => {
  const page = await open('popup/Popup');
  const started = await press(page, 'Apply now');
  assert.equal(started.form.title, 'Popup at Practice Co');
  assert.notEqual(started.form.tab, page.tab);
  assert.equal(started.message, `This opened tab ${started.form.tab}. Use that tab number from now on.`);
});

test('Chrome doesn’t freeze Form’s tabs to save battery, and one that is frozen gets woken', async () => {
  const page = await open('page/Frozen');
  const site = form.page('/page/Frozen');
  const { held = [] } = await site.evaluate(() => navigator.locks.query());
  assert.ok(held.some(({ name }) => name?.startsWith('form.awake.')), 'Chrome leaves tabs with a lock alone');

  const front = await form.formPage('memory.html');
  await front.bringToFront();
  const [worker] = form.browser.serviceWorkers();
  // Chrome can't be told to freeze a tab, so this only says one is, until it's shown.
  await worker.evaluate((tab) => {
    const get = /** @type {any} */ (chrome.tabs.get);
    const state = Object.assign(globalThis, { shownTabs: /** @type {number[]} */ ([]), frozen: true, realGet: get });
    chrome.tabs.onActivated.addListener(({ tabId }) => { state.shownTabs.push(tabId); if (tabId === tab) state.frozen = false; });
    chrome.tabs.get = /** @type {any} */ (async (/** @type {number} */ id) => ({ ...(await get.call(chrome.tabs, id)), ...(id === tab && { frozen: state.frozen }) }));
  }, /** @type {number} */ (page.tab));
  try {
    assert.equal((await form.fill(page, { Name: 'Ada' })).results[0].status, 'filled');
    const [shown, inFront] = await worker.evaluate(async () => [/** @type {any} */ (globalThis).shownTabs, (await chrome.tabs.query({ active: true }))[0].url]);
    assert.equal(shown.length, 2, 'shown once, then back');
    assert.equal(shown[0], page.tab);
    assert.match(String(inFront), /memory\.html$/);
  } finally {
    await worker.evaluate(() => { chrome.tabs.get = /** @type {any} */ (globalThis).realGet; });
    await front.close();
  }
});

test('a button that sends the account email again can be pressed', async () => {
  const page = await open('resend/Resend');
  assert.equal(button(page, 'Resend Account Verification').kind, 'other');
  assert.equal(button(page, 'Resend').kind, 'unknown');
});

test('adding an entry shows its new question', async () => {
  const added = await press(await open('page/Adding'), 'Add another link');
  assert.deepEqual(added.form.fields.map((/** @type {any} */ item) => item.label), ['Name', 'Email', 'Link']);
  assert.equal(practice.received.Adding, undefined);
});

describe('with Auto-submit off', () => {
  test('the Bot can see that, but not change it', async () => {
    assert.equal((await form.call('form_status')).autoSubmit, false);
    process.env.FORM_HOME = form.formHome;
    const link = new Link();
    await assert.rejects(link.request('settings.save', { autoSubmit: true }), { code: 'not_allowed' });
    const page = await openFilled('page/Sneaky');
    await assert.rejects(link.request('internal.submit', { tab: page.tab, maySubmit: true }), { code: 'not_allowed' });
    assert.equal((await link.request('application.submit', { tab: page.tab, maySubmit: true })).status, 'ready_to_submit');
    assert.equal(practice.received.Sneaky, undefined);
  });

  test('a finished application is ready to submit, and nothing presses submit', async () => {
    const page = await openFilled('page/Waiting');
    const front = await form.browser.serviceWorkers()[0].evaluate(async () => (await chrome.tabs.query({ active: true })).map((tab) => tab.id));
    assert.equal((await submit(page)).status, 'ready_to_submit');
    // Chrome empties a form when it unloads an idle tab.
    assert.equal(await form.browser.serviceWorkers()[0].evaluate(async (tab) => (await chrome.tabs.get(tab)).autoDiscardable, page.tab), false);
    assert.equal((await press(page, 'Submit application')).status, 'refused');
    const { results } = await form.call('fill_form', { tab: page.tab, answers: [{ field: button(page, 'Submit application').id, value: 'true' }] });
    assert.equal(results[0].status, 'not_understood');
    assert.equal(practice.received.Waiting, undefined);
    assert.equal(field(await form.call('read_form', { tab: page.tab }), 'Name').value, 'Ada');
    assert.deepEqual(await form.browser.serviceWorkers()[0].evaluate(async () => (await chrome.tabs.query({ active: true })).map((tab) => tab.id)), front);
  });

  test('once the Applicant submits it themselves, a "Verify" that sends it is theirs to press too', async () => {
    const page = await openFilled('verify/Theirs', { Name: 'Ada' });
    assert.equal((await submit(page)).status, 'ready_to_submit');
    await form.page('/verify/Theirs').locator('text=Submit application').click();
    const asked = await form.call('read_form', { tab: page.tab });
    assert.equal(button(asked, 'Verify').kind, 'unknown');
    assert.equal((await press(asked, 'Verify')).status, 'refused');
    assert.equal(practice.received.Theirs, undefined);
  });

  test('a button Form can’t classify is treated as submit', async () => {
    const page = await open('vague/Unclear');
    assert.equal((await press(page, 'Let’s go!')).status, 'refused');
    assert.equal((await submit(page)).status, 'ready_to_submit');
    assert.equal(practice.received.Unclear, undefined);
  });

  test('no button that could send the application gets pressed, by any command', async () => {
    const page = await openFilled('tricky/Tricky', { Name: 'Ada' });
    assert.equal(page.buttons.length, 15);
    const pressable = page.buttons.filter((/** @type {any} */ { kind }) => kind !== 'submit' && kind !== 'unknown');
    assert.deepEqual(pressable, []);
    for (const { id, label } of page.buttons) {
      assert.equal((await form.call('press_button', { tab: page.tab, button: id })).status, 'refused', label);
    }
    const { results } = await form.call('fill_form', {
      tab: page.tab, answers: page.buttons.map((/** @type {any} */ { id, label }) => ({ field: id, value: label })),
    });
    assert.ok(page.buttons.length);
    assert.deepEqual(results.map((/** @type {any} */ { field, status }) => [field, status]),
      page.buttons.map((/** @type {any} */ { id }) => [id, 'not_understood']));
    assert.equal((await submit(page)).status, 'ready_to_submit');
    assert.equal(practice.received.Tricky, undefined);
  });

  test('a last page whose button only says Continue is not pressed', async () => {
    const page = await openFilled('steps/Sly/1?sly', { Name: 'Ada' });
    const second = (await press(page, 'Continue')).form;
    await form.fill(second, { 'Why this job?': 'Curiosity' });
    const last = await press(second, 'Continue');
    assert.equal((await press(last, 'Continue')).status, 'refused');
    assert.equal((await submit(last.form)).status, 'ready_to_submit');
    assert.equal(practice.received.Sly, undefined);
  });

  test('filling never submits, even on a page that sends itself', async () => {
    const page = await open('eager/Eager');
    const filled = await form.fill(page, { 'Asks to submit': 'one', 'Just submits': 'two' });
    assert.deepEqual(filled.results.map((/** @type {any} */ result) => result.status), ['filled', 'filled']);
    assert.equal(field(filled, 'Just submits').value, 'two');
    assert.equal(practice.received.Eager, undefined);
  });

  test('when the Applicant submits by hand, the Bot can tell', async () => {
    const page = await openFilled('page/ByHand');
    assert.equal((await submit(page)).form.submitted, undefined);
    await form.call('set_aside', { tab: page.tab, reason: 'other', note: 'Check it and submit it', employer: 'Practice Co', job: 'ByHand' });
    await form.page('page/ByHand').getByRole('button', { name: 'Submit application' }).click();
    await form.page('page/ByHand').getByText('Thank you for applying').waitFor();
    const after = await form.call('read_form', { tab: page.tab });
    assert.deepEqual([after.submitted, after.evidence], [true, 'The page says: "Thank you for applying"']);
    assert.equal(await isWaiting('ByHand'), false);
    assert.equal((await submit(page)).status, 'submitted');
    assert.equal(practice.received.ByHand, 1);
  });
});

describe('with Auto-submit on', { concurrency: 6 }, () => {
  before(() => setAutoSubmit(true));

  test('the Bot sees that it is on', async () => {
    assert.equal((await form.call('form_status')).autoSubmit, true);
  });

  test('a confirmed application is submitted, once', async () => {
    const page = await openFilled('page/Once');
    const [first, second] = await Promise.all([submit(page), submit(page)]);
    assert.deepEqual([first.status, second.status], ['submitted', 'submitted']);
    assert.equal(first.evidence, 'The page says: "Thank you for applying"');
    assert.equal(practice.received.Once, 1);
    const { tabs } = await form.call('list_tabs');
    assert.equal(tabs.find((/** @type {any} */ { tab }) => tab === page.tab).submitted, true);
  });

  for (const [path, job, proof] of [['search', 'BackToSearch', /its own number/], ['over', 'MessageOnTop', /successfully been submitted/]]) {
    test(`a confirmation counts when the page still asks things (${job})`, async () => {
      const page = await openFilled(`${path}/${job}`, { Name: 'Ada' });
      const sent = await submit(page);
      assert.equal(sent.status, 'submitted', JSON.stringify(sent));
      assert.match(sent.evidence, /** @type {RegExp} */ (proof));
      // The button that's left there never gets pressed.
      assert.equal((await submit(page)).status, 'submitted');
      assert.equal(practice.received[/** @type {string} */ (job)], 1);
    });
  }

  test('a message about the résumé doesn’t mean the application was sent', async () => {
    const page = await openFilled('resume/OnlyResume', { Name: 'Ada' });
    const read = await form.call('read_form', { tab: page.tab });
    assert.equal(read.submitted, undefined, read.evidence);
  });

  test('press_button still leaves submitting to submit_application', async () => {
    assert.equal((await press(await openFilled('page/Pressing'), 'Submit application')).status, 'refused');
    assert.equal(practice.received.Pressing, undefined);
  });

  test('a slow site is given time to answer', async () => {
    assert.equal((await submit(await openFilled('page/Slow?mode=slow'))).status, 'submitted');
    assert.equal(practice.received.Slow, 1);
  });

  test('several pages, each read as it appears, end on a confirmation page', async () => {
    const first = await openFilled('steps/Steps/1', { Name: 'Ada' });
    await assert.rejects(submit(first), { code: 'no_submit_button', message: 'This isn\'t the last page. Press "Continue" with press_button first.' });
    const second = (await press(first, 'Continue')).form;
    assert.deepEqual(second.fields.map((/** @type {any} */ item) => item.label), ['Why this job?']);
    const back = (await press(second, 'Back')).form;
    assert.deepEqual(back.fields.map((/** @type {any} */ item) => item.label), ['Name']);
    const third = await press((await press(back, 'Continue')).form, 'Continue');
    assert.deepEqual(third.form.fields.map((/** @type {any} */ item) => item.label), ['When can you start?']);
    const result = await submit(third.form);
    assert.equal(result.status, 'submitted');
    assert.equal(result.evidence, `The site moved to its confirmation page: ${practice.url}/done/Steps/thanks`);
    assert.equal(practice.received.Steps, 1);
  });

  test('a Continue that may be the last one goes through submit_application', async () => {
    const last = await open('steps/Last/3?sly');
    assert.equal((await submit(last)).status, 'submitted');
    assert.equal(practice.received.Last, 1);

    const review = await open('review/Review');
    assert.equal((await press(review, 'Continue')).status, 'refused');
    const next = await submit(review);
    assert.equal(next.status, 'another_page');
    await form.fill(next.form, ADA);
    assert.equal((await submit(review)).status, 'submitted');
    assert.equal(practice.received.Review, 1);
  });

  test('an unfinished application is sent back without pressing anything', async () => {
    const page = await openFilled('page/Unfinished', { Name: 'Ada' });
    const result = await submit(page);
    assert.equal(result.status, 'rejected');
    assert.equal(field(result, 'Email').error, 'This is required and still empty.');
    assert.equal(field(result, 'Name').error, undefined);
    assert.equal(practice.received.Unfinished, undefined);
  });

  test('an answer Chrome itself won’t send is sent back too', async () => {
    const page = await openFilled('native/Native', { Email: 'ada' });
    const result = await submit(page);
    assert.equal(result.status, 'rejected');
    assert.match(field(result, 'Email').error, /@/);
    await form.fill(page, { Email: 'ada@example.com' });
    assert.equal((await submit(page)).status, 'submitted');
    assert.equal(practice.received.Native, 1);
  });

  test('a rejected application can be fixed and submitted again', async () => {
    const page = await openFilled('page/Fixable?mode=reject', { Name: 'Ada', Email: 'nope' });
    const result = await submit(page);
    assert.equal(result.status, 'rejected');
    assert.equal(field(result, 'Email').error, 'Enter a real email address');
    await form.fill(page, { Email: 'ada@example.com' });
    assert.equal((await submit(page)).status, 'submitted');
    assert.equal(practice.received.Fixable, 2);
  });

  for (const [job, query] of [['Returns', ''], ['ReturnsLate', '?wait=31500']]) {
    test(`a site that goes back a step and names a missing answer can be finished (${job})`, { timeout: 120_000 }, async () => {
      const page = await open(`returns/${job}${query}`);
      const review = await press(page, 'Next');
      let result = await submit(review.form);
      if (query) {
        assert.equal(result.status, 'unclear');
        await new Promise((resolve) => setTimeout(resolve, 3000));
        result = { form: await form.call('read_form', { tab: page.tab }) };
      } else assert.equal(result.status, 'rejected', JSON.stringify(result));
      await form.fill(result.form, { 'What is your work authorization?': 'US citizen' });
      const again = await press(result, 'Next');
      assert.equal((await submit(again.form)).status, 'submitted');
      assert.equal(practice.received[job], 2);
    });
  }

  test('an unclear application is sent again only once the Applicant says it wasn’t sent', async () => {
    const page = await openFilled('page/Checked?mode=silent');
    assert.equal((await submit(page)).status, 'unclear');
    assert.equal((await submit(page)).status, 'unclear');
    assert.equal(practice.received.Checked, 1);
    await form.call('submit_application', { tab: page.tab, notSent: true });
    assert.equal(practice.received.Checked, 2);
    assert.equal((await submit(page)).status, 'unclear');
    assert.equal(practice.received.Checked, 2);
  });

  test('a site that asks for an emailed code first can be submitted again', async () => {
    const page = await openFilled('code/Code', { Name: 'Ada' });
    const result = await submit(page);
    assert.equal(result.status, 'code_needed');
    await form.fill({ ...result.form }, { 'Enter the security code we emailed you': 'A1B2' });
    assert.equal((await submit(page)).status, 'submitted');
    assert.equal(practice.received.Code, 1);
  });

  test('"Verify" is not pressed as a small step once it may be what sends the application', async () => {
    const page = await openFilled('verify/Verify', { Name: 'Ada' });
    const result = await submit(page);
    assert.equal(result.status, 'code_needed');
    const verify = result.form.buttons.find((/** @type {any} */ button) => button.label === 'Verify');
    assert.equal(verify.kind, 'unknown');
    assert.equal((await form.call('press_button', { tab: page.tab, button: verify.id })).status, 'refused');
    assert.equal(practice.received.Verify, undefined);
  });

  test("Greenhouse's code, with a box for each character, is entered and sent without the Applicant", async () => {
    const page = await openFilled('codes/Codes', { Name: 'Ada' });
    assert.equal((await submit(page)).status, 'code_needed');
    // Without the code, asking again doesn't press anything.
    assert.equal((await submit(page)).status, 'code_needed');
    assert.equal((await form.call('enter_code', { tab: page.tab, code: '40291375' })).status, 'entered');
    assert.equal((await submit(page)).status, 'submitted');
    assert.equal(practice.received.Codes, 1);
  });

  test('a code box that comes too late still lets the application be sent, but only once', async () => {
    const page = await openFilled('codes/Late?wait=32000', { Name: 'Ada' });
    assert.equal((await submit(page)).status, 'unclear');
    await new Promise((resolve) => setTimeout(resolve, 3000));
    assert.equal((await submit(page)).status, 'code_needed');
    await form.call('enter_code', { tab: page.tab, code: '40291375' });
    assert.equal((await submit(page)).status, 'submitted');
    assert.equal(practice.received.Late, 1);
  });

  test('a page that says nothing is unclear, and is never submitted again', async () => {
    const page = await openFilled('page/Silent?mode=silent');
    assert.equal((await submit(page)).status, 'unclear');
    const again = await submit(page);
    assert.equal(again.status, 'unclear');
    assert.match(again.message, /already pressed submit/);
    assert.equal(practice.received.Silent, 1);
  });

  test('a late confirmation changes the tab state and permits closing without another press', async () => {
    const page = await openFilled('page/Bobyard?mode=silent');
    assert.equal((await submit(page)).status, 'unclear');
    const state = async () => (await form.call('list_tabs')).tabs.find((/** @type {any} */ row) => row.tab === page.tab).state;
    assert.equal(await state(), 'unclear');
    await form.page('page/Bobyard').evaluate(() => {
      document.body.innerHTML = '<h1>Success</h1><p>Thanks for your interest in Bobyard!</p>';
    });
    assert.equal(await state(), 'submitted');
    assert.equal((await form.call('close_tabs', { tabs: [page.tab] })).results[0].status, 'closed');
    assert.equal(practice.received.Bobyard, 1);
  });

  test('a general failure is unclear, in the site’s own words', async () => {
    const result = await submit(await openFilled('page/Broken?mode=broken'));
    assert.equal(result.status, 'unclear');
    assert.match(result.message, /Something went wrong/i);
    assert.equal(practice.received.Broken, 1);
  });

  test('an embedded application can be confirmed inside the frame or by the page around it', async () => {
    const [inside, around] = await Promise.all([
      openFilled('embedded/Inside').then(submit),
      openFilled('embedded/Around?mode=tell-parent').then(submit),
    ]);
    assert.equal(inside.evidence, 'The page says: "Thank you for applying"');
    assert.equal(around.evidence, 'The page says: "Your application was submitted."');
    assert.deepEqual([practice.received.Inside, practice.received.Around], [1, 1]);
  });

  test('a CAPTCHA waits for the Applicant before anything is pressed', async () => {
    const page = await openFilled('box/Box', { Name: 'Ada' });
    assert.equal((await submit(page)).status, 'needs_applicant');
    assert.equal(practice.received.Box, undefined);
    await form.page('box/Box').evaluate('solve()');
    assert.equal((await submit(page)).status, 'submitted');
    assert.equal(practice.received.Box, 1);
  });

  test('a challenge that sends the application once solved doesn’t get it sent twice, and its Handoff clears', async () => {
    const page = await openFilled('challenge/Challenge', { Name: 'Ada' });
    assert.equal((await submit(page)).status, 'needs_applicant');
    await form.call('set_aside', { tab: page.tab, reason: 'captcha', note: 'Solve the CAPTCHA', employer: 'Practice Co', job: 'Challenge' });
    assert.ok(await isWaiting('Challenge'));
    void form.page('challenge/Challenge').evaluate('solve()');
    let result = await submit(page);
    // The practice site takes 5 seconds to answer, and Form may ask again before then.
    while (result.status !== 'submitted') {
      assert.notEqual(result.status, 'unclear');
      result = await submit(page);
    }
    assert.equal(practice.received.Challenge, 1);
    assert.equal(await isWaiting('Challenge'), false);
  });
});

test('if Chrome restarts Form in the middle of submitting, it never presses twice', async () => {
  const page = await openFilled('page/Restart?mode=silent');
  const cutOff = submit(page).catch((error) => error.code);
  while (!practice.received.Restart) await new Promise((resolve) => setTimeout(resolve, 50));
  const session = await form.browser.newCDPSession(form.page('page/Restart'));
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.stopAllWorkers');
  assert.equal(await cutOff, 'disconnected');
  await (await form.formPage('memory.html')).close();
  assert.equal((await submit(page)).status, 'unclear');
  assert.equal(practice.received.Restart, 1);
});

test('a section header is not taken for the Apply button', async () => {
  await setAutoSubmit(true);
  const page = await openFilled('sections/Sections');
  assert.equal(button(page, 'Apply').kind, 'submit');
  const sent = await submit(page);
  assert.equal(sent.status, 'submitted', sent.message);
  assert.equal(practice.received.Sections, 1);
});

test('the memory page explains the choice, and turning it off takes effect at once', async () => {
  await setAutoSubmit(false);
  const page = await form.formPage('memory.html');
  await page.locator('#auto-submit:enabled').waitFor();
  const control = page.getByRole('switch', { name: 'Submit applications for me' });
  assert.equal(await control.isChecked(), false);
  await control.focus();
  await page.keyboard.press('Space');
  await page.locator('#auto-submit-state', { hasText: 'Saved' }).waitFor();
  await page.keyboard.press('Space');
  await page.close();
  // The page's message and this command take different routes, so the choice can land a moment later.
  for (let tries = 0; tries < 20 && (await form.call('form_status')).autoSubmit; tries++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await form.call('form_status')).autoSubmit, false);
  assert.equal((await submit(await openFilled('page/OffAgain'))).status, 'ready_to_submit');
  assert.equal(practice.received.OffAgain, undefined);
});
