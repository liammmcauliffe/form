import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { guessKind } from '../extension/shared/documents.js';
import { startForm } from './harness.js';
import { startUploads } from './practice/uploads.js';

/** @type {Awaited<ReturnType<typeof startForm>>} */
let form;
/** @type {Awaited<ReturnType<typeof startUploads>>} */
let practice;
before(async () => {
  [form, practice] = await Promise.all([startForm(), startUploads()]);
});
after(async () => {
  await form?.close();
  await practice?.close();
});

const open = (/** @type {string} */ path) => form.call('open_application', { url: `${practice.url}/${path}` });

const upload = (/** @type {any} */ result, /** @type {string} */ label) => {
  const found = (result.form ?? result).uploads.find((/** @type {any} */ item) => item.label === label);
  assert.ok(found, `No upload labelled "${label}" in ${JSON.stringify((result.form ?? result).uploads)}`);
  return found;
};

const attach = (/** @type {any} */ page, /** @type {string} */ label) =>
  form.call('attach_resume', { tab: page.tab, field: upload(page, label).id });

/** Adds a résumé the way the Applicant does. @param {string} name @param {Buffer} buffer */
async function addResume(name, buffer) {
  const page = await form.formPage('memory.html');
  await page.locator('#sections:not([disabled])').waitFor();
  await page.getByLabel('Résumé file').setInputFiles({ name, mimeType: 'application/pdf', buffer });
  await page.locator('#resume-state', { hasText: 'Saved' }).waitFor();
  await page.close();
}

test('without a résumé, the Bot is told to ask for one', async () => {
  const page = await open('greenhouse');
  await assert.rejects(attach(page, 'Resume/CV'), { code: 'no_resume' });
});

test('Greenhouse: résumé and cover letter are told apart, and the page takes the résumé', async () => {
  await addResume('Ada Lovelace.pdf', Buffer.from('%PDF-1.7 Ada'));
  const page = await open('greenhouse?small');
  assert.deepEqual(
    page.uploads.map((/** @type {any} */ { label, required, accepts, file }) => ({ label, required, accepts, file })),
    [
      { label: 'Resume/CV', required: true, accepts: '.pdf,.doc,.docx,.txt,.rtf', file: null },
      { label: 'Cover Letter', required: false, accepts: '.pdf,.doc,.docx,.txt,.rtf', file: null },
    ],
  );
  const result = await attach(page, 'Resume/CV');
  assert.equal(result.status, 'attached');
  assert.equal(result.file, 'Ada Lovelace.pdf');
  // Greenhouse takes the input away once it has a file, but the upload is still reported.
  assert.equal(upload(result, 'Resume/CV').file, 'Ada Lovelace.pdf');
  assert.equal(upload(result, 'Cover Letter').file, null);
  assert.deepEqual(practice.received.at(-1), {
    page: '/greenhouse', slot: 'resume', name: 'Ada Lovelace.pdf', type: 'application/pdf', size: 12,
    sha256: '134084a3500eeeed8f9de8dee345e7d94e40053a42ccfef3d9a97f1e038ae46e',
  });
});

test('an application embedded in a company page takes the résumé', async () => {
  const page = await open('embedded');
  const result = await attach(page, 'Resume/CV');
  assert.equal(result.status, 'attached');
  assert.equal(upload(result, 'Resume/CV').file, 'Ada Lovelace.pdf');
});

test('Career41 opens the résumé source picker and confirms the file after the dialog disappears', async () => {
  await addResume('Ada Lovelace.pdf', Buffer.from('%PDF-1.7 Ada'));
  const page = await open('career41');
  const slot = upload(page, 'Resume / CV');
  assert.equal(slot.required, true);
  const result = await attach(page, 'Resume / CV');
  assert.equal(result.status, 'attached');
  assert.equal(upload(result, 'Resume / CV').file, 'Ada Lovelace.pdf');
  assert.equal(practice.received.filter(({page}) => page === '/career41').length, 1);
});

test('a SuccessFactors résumé card is found before its dialog names the upload', async () => {
  await addResume('Ada Lovelace.pdf', Buffer.from('%PDF-1.7 Ada'));
  const page = await open('yazaki');
  const slot = upload(page, 'Resume / CV');
  assert.equal(slot.required, true);
  const result = await attach(page, 'Resume / CV');
  assert.equal(result.status, 'attached');
  assert.equal(upload(result, 'Resume / CV').file, 'Ada Lovelace.pdf');
  assert.equal(practice.received.filter(({page}) => page === '/yazaki').length, 1);
});

test('SAP file uploader keeps the résumé separate and confirms the displayed filename', async () => {
  await addResume('Ada Lovelace.pdf', Buffer.from('%PDF-1.7 Ada'));
  const page = await open('sap');
  assert.equal(page.fields.length, 0);
  assert.equal(upload(page, 'Resume').required, true);
  const result = await attach(page, 'Resume');
  assert.equal(result.status, 'attached');
  assert.equal(upload(result, 'Resume').file, 'Ada Lovelace.pdf');
  assert.equal(upload(result, 'Cover Letter').file, null);
  assert.equal(practice.received.at(-1)?.slot, 'resume');
});

test('Lever: Form waits while the page works on the file', async () => {
  const page = await open('lever');
  assert.equal(upload(page, 'Resume/CV').required, true);
  const result = await attach(page, 'Resume/CV');
  assert.equal(result.status, 'attached');
  assert.equal(upload(result, 'Resume/CV').file, 'Ada Lovelace.pdf');
  assert.equal(practice.received.at(-1)?.page, '/lever');
});

test("a page's refusal is passed on in its own words", async () => {
  const page = await open('lever?limit=5');
  const result = await attach(page, 'Resume/CV');
  assert.equal(result.status, 'rejected');
  assert.equal(result.message, 'The page said: File exceeds the maximum upload size.');
  assert.equal(upload(result, 'Resume/CV').file, null);
});

test('Ashby: the real résumé upload is told apart from the autofill one', async () => {
  const page = await open('ashby');
  assert.deepEqual(page.uploads.map((/** @type {any} */ item) => [item.label, item.required]), [['Autofill from resume', false], ['Resume', true]]);
  const result = await attach(page, 'Resume');
  assert.equal(result.status, 'attached');
  assert.equal(upload(result, 'Resume').file, 'Ada Lovelace.pdf');
  assert.equal(upload(result, 'Autofill from resume').file, null);
  assert.deepEqual(practice.received.filter((item) => item.page === '/ashby').map((item) => item.slot), ['resume']);
});

test('a drop area with no file input takes the résumé once', async () => {
  const page = await open('drop');
  const result = await attach(page, 'Your résumé');
  assert.equal(result.status, 'attached');
  assert.equal(practice.received.filter((item) => item.page === '/drop').length, 1);
});

test('ordinary inputs are told apart by name, checked for file type, and never assumed to work', async () => {
  const page = await open('plain');
  assert.deepEqual(page.uploads.map((/** @type {any} */ item) => item.label), [
    'Attachment (resume file)', 'Attachment (cover letter file)', 'Photo', 'Portfolio file',
  ]);
  const plain = await attach(page, 'Attachment (resume file)');
  assert.equal(plain.status, 'attached');
  assert.equal(upload(plain, 'Attachment (resume file)').file, 'Ada Lovelace.pdf');
  assert.equal((await attach(page, 'Photo')).status, 'rejected');
  assert.equal((await attach(page, 'Portfolio file')).status, 'not_confirmed');
  assert.equal((await form.call('attach_resume', { tab: page.tab, field: '0-999' })).status, 'not_found');
});

test('documents are sorted by name, can be corrected, and go only where they are asked to', async () => {
  const page = await open('plain');
  const { id } = upload(page, 'Attachment (cover letter file)');
  await assert.rejects(form.call('attach_document', { tab: page.tab, field: id, document: 'Grades.pdf' }), { code: 'no_document' });

  const memory = await form.formPage('memory.html');
  await memory.locator('#sections:not([disabled])').waitFor();
  const pdf = (/** @type {string} */ name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.7 ${name}`) });
  await memory.getByLabel('Document files').setInputFiles([pdf('Ada_Transcript.pdf'), pdf('AWS Certificate.pdf'), pdf('scan 1.pdf'), { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('x') }]);
  await memory.locator('#more-state', { hasText: 'photo.png: Choose a PDF' }).waitFor();
  assert.equal(await memory.locator('#documents li').count(), 3);
  await memory.getByLabel('What scan 1.pdf is').selectOption({ label: 'Reference letter' });
  await memory.locator('#documents .state', { hasText: 'Saved' }).waitFor();

  const kinds = async () => Object.fromEntries((await form.call('get_memory')).documents.map((/** @type {any} */ item) => {
    // The Bot isn't told where they are.
    assert.deepEqual(Object.keys(item), ['name', 'kind']);
    return [item.name, item.kind];
  }));
  assert.deepEqual(await kinds(), { 'Ada_Transcript.pdf': 'transcript', 'AWS Certificate.pdf': 'certificate', 'scan 1.pdf': 'reference' });

  const result = await form.call('attach_document', { tab: page.tab, field: id, document: 'Ada_Transcript.pdf' });
  assert.deepEqual([result.status, result.file], ['attached', 'Ada_Transcript.pdf']);
  assert.equal(upload(result, 'Attachment (resume file)').file, null);
  assert.equal((await attach(page, 'Attachment (resume file)')).file, 'Ada Lovelace.pdf');

  // The same name replaces the file, and keeps what the Applicant said it is.
  await memory.getByLabel('Document files').setInputFiles([pdf('Scan 1.pdf')]);
  await memory.locator('#more-state', { hasText: /^Saved$/ }).waitFor();
  assert.equal((await kinds())['scan 1.pdf'], 'reference');
  for (const name of ['scan 1.pdf', 'AWS Certificate.pdf', 'Ada_Transcript.pdf']) {
    await memory.getByRole('button', { name: `Remove ${name}` }).click();
    await memory.getByText(name, { exact: true }).waitFor({ state: 'detached' });
  }
  assert.equal(await memory.evaluate(() => document.activeElement?.id), 'more-choose');
  await memory.close();
  const after = await form.call('get_memory');
  assert.deepEqual([after.documents, after.resume.name], [[], 'Ada Lovelace.pdf']);
});

test('a transcript saved before there were documents moves over', async () => {
  const old = join(form.formHome, 'transcript');
  mkdirSync(old);
  writeFileSync(join(old, 'Spring.pdf'), '%PDF-1.7 grades');
  assert.deepEqual((await form.call('get_memory')).documents, [{ name: 'Spring.pdf', kind: 'transcript' }]);
  assert.equal(existsSync(old), false);
  assert.equal(readFileSync(join(form.formHome, 'documents', 'Spring.pdf'), 'utf8'), '%PDF-1.7 grades');
});

test('file names say what a document is', () => {
  for (const [name, kind] of [
    ['Ada Lovelace - State Unofficial Transcript.pdf', 'transcript'], ["State College Dean's List.pdf", 'certificate'], ['AWSCertification.pdf', 'certificate'],
    ['Acme_Cover_Letter.docx', 'cover_letter'], ['CoverLetter.pdf', 'cover_letter'], ['letter-of-recommendation.pdf', 'reference'],
    ['Writing Sample.pdf', 'writing_sample'], ['design portfolio.pdf', 'portfolio'], ['scan0001.pdf', 'other'], ['passport.pdf', 'other'],
  ]) assert.equal(guessKind(name), kind, name);
});

test('a 10 MB résumé arrives whole, on several pages at once', async () => {
  const big = Buffer.alloc(10 * 1024 * 1024);
  for (let index = 0; index < big.length; index += 4) big.writeUInt32LE((index * 2654435761) % 4294967296, index);
  await addResume('Big.pdf', big);
  const pages = await Promise.all([open('greenhouse?big'), open('ashby?big'), open('lever?big')]);
  const results = await Promise.all([attach(pages[0], 'Resume/CV'), attach(pages[1], 'Resume'), attach(pages[2], 'Resume/CV')]);
  assert.deepEqual(results.map((result) => result.status), ['attached', 'attached', 'attached']);
  const { createHash } = await import('node:crypto');
  const expected = createHash('sha256').update(big).digest('hex');
  const arrived = practice.received.filter((item) => item.name === 'Big.pdf');
  assert.deepEqual(arrived.map((item) => [item.size, item.sha256]), [[10485760, expected], [10485760, expected], [10485760, expected]]);
});
