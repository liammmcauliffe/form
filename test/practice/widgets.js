/** Practice pages copied from the structure of real ones: SmartRecruiters, Taleo and Phenom. */

/** SmartRecruiters' own elements, with a shadow root inside most of them. */
const SPL = `<script>
const field = (inner) => { const it = document.createElement('spl-internal-form-field'); it.innerHTML = inner; return it; };
const label = (id) => '<label slot="label" class="c-spl-form-field-label" for="' + id + '" id="' + id + '-label"><spl-typography-label><span><slot name="label-content"></slot><span class="c-spl-form-field-required-mark" aria-hidden="true">*</span></span></spl-typography-label></label>';
const make = (name, connect) => customElements.define(name, class extends HTMLElement {
  connectedCallback() { if (this.shadowRoot) return; this.style.display ||= 'block'; connect(this, this.attachShadow({ mode: 'open' })); }
});
let next = 1;
make('spl-internal-form-field', (_, root) => { root.innerHTML = '<div class="c-spl-form-field"><slot name="label"></slot><slot></slot><spl-typography-body><slot name="error-msg"></slot></spl-typography-body></div>'; });
make('spl-wrapper', (_, root) => { root.innerHTML = '<slot></slot>'; });
make('spl-form', (_, root) => { root.innerHTML = '<form><slot></slot></form>'; });
make('spl-radio-group', (host, root) => {
  root.append(field(label('g' + next) + '<fieldset role="radiogroup" aria-labelledby="g' + next++ + '-label" aria-required="true"><slot></slot></fieldset>'));
});
make('spl-radio', (host, root) => {
  host.setAttribute('role', 'radio'); host.setAttribute('aria-checked', 'false'); host.tabIndex = 0;
  root.append(field('<label slot="label"><span>' + host.getAttribute('label') + '</span></label><div class="c-spl-radio"><div class="c-spl-radio__ring"></div></div>'));
  host.onclick = () => { for (const other of host.parentElement.querySelectorAll('spl-radio')) other.setAttribute('aria-checked', String(other === host)); };
});
make('spl-checkbox', (host, root) => { root.append(field(label('c' + next) + '<div><input type="checkbox" id="c' + next++ + '" aria-invalid="false" aria-required="true"></div>')); });
make('spl-input', (host, root) => {
  const list = host.dataset.list ? ' aria-controls="menu" aria-autocomplete="list" aria-expanded="false" aria-haspopup="listbox" role="combobox"' : '';
  root.append(field(label('i' + next) + '<div class="c-spl-input-grid"><input class="c-spl-input" type="text" autocomplete="off" aria-invalid="false" aria-required="true" id="i' + next++ + '"' + list + '></div>'));
});
make('spl-dropdown', (_, root) => { root.innerHTML = '<div><span><slot name="trigger"></slot></span><div class="c-spl-dropdown-menu"><slot name="menu"></slot></div></div>'; });
make('spl-autocomplete', (host, root) => {
  root.innerHTML = '<div><spl-internal-form-field><div role="status" aria-live="polite"></div><spl-dropdown><div slot="trigger"><spl-input data-list="yes" required' + (host.hasAttribute('label') ? ' label="' + host.getAttribute('label') + '"' : '') + '><slot name="label-content" slot="label-content"></slot></spl-input></div><div slot="menu" id="menu" role="listbox"></div></spl-dropdown></spl-internal-form-field></div>';
  const menu = root.querySelector('#menu');
  const input = root.querySelector('spl-input').shadowRoot.querySelector('input');
  if (host.hasAttribute('complaint')) {
    const error = document.createElement('div');
    error.slot = 'error-msg'; error.textContent = 'City is required'; root.append(error);
  }
  const remote = host.hasAttribute('remote');
  const all = JSON.parse(host.dataset.options);
  let chosen = '';
  const close = () => { menu.innerHTML = ''; input.setAttribute('aria-expanded', 'false'); };
  const show = (options) => {
    menu.innerHTML = '';
    input.setAttribute('aria-expanded', 'true');
    for (const text of options) {
      const option = document.createElement('spl-dropdown-item');
      option.setAttribute('role', 'option'); option.style.display = 'block'; option.textContent = text;
      option.onclick = () => { chosen = text; input.value = text; close(); };
      menu.append(option);
    }
    if (!options.length) menu.innerHTML = '<div>No results</div>';
  };
  input.onclick = () => { if (!remote) show(all); };
  if (host.hasAttribute('remote')) input.setAttribute('aria-invalid', 'true');
  host.addEventListener('input', () => {
    const query = input.value.toLowerCase();
    setTimeout(() => { if (query && input.value.toLowerCase() === query) show(all.filter((text) => text.toLowerCase().includes(query))); }, remote ? 400 : 50);
  });
  input.onkeydown = (event) => { if (event.key === 'Escape') close(); };
  // Only what was chosen from the list is kept.
  input.onblur = () => setTimeout(() => {
    input.value = chosen; input.setAttribute('aria-invalid', String(!chosen)); close();
  }, 20);
});
make('sr-screening-questions-form', (_, root) => { root.append(document.querySelector('#questions').content.cloneNode(true)); });
make('spl-dropzone', (host, root) => {
  root.innerHTML = '<div class="c-spl-dropzone"><label for="f">Choose a file or drop it here</label><input type="file" id="f" accept=".pdf,.docx"></div><ul class="c-spl-file-list"></ul>';
  root.querySelector('input').onchange = (event) => { root.querySelector('ul').innerHTML = '<li>' + event.target.files[0].name + '</li>'; };
});
</script>`;
const said = (/** @type {string} */ words) => `<span slot="label-content">${words}</span>`;
const pick = (/** @type {string} */ words, /** @type {string[]} */ options, extra = '') =>
  `<spl-autocomplete required ${extra} aria-label="Select ${words}" data-options='${JSON.stringify(options)}'>${extra.includes('label=') ? '' : said(words)}</spl-autocomplete>`;

export const screeningPage = `<!doctype html><meta charset="utf-8"><title>Preliminary questions</title>
<template id="questions"><spl-wrapper><spl-form id="question-form-1">
<div><sr-question-field-radio><spl-radio-group required>${said('Are you authorized to work in the job’s location?')}<spl-radio label="Yes"></spl-radio><spl-radio label="No"></spl-radio></spl-radio-group></sr-question-field-radio></div>
<div><sr-question-field-radio><spl-radio-group>${said('Will you need sponsorship?')}<spl-radio label="Yes"></spl-radio><spl-radio label="No"></spl-radio></spl-radio-group></sr-question-field-radio></div>
<div><sr-question-field-text><spl-input required maxlength="200">${said('When could you start and finish? (MM/YY)')}</spl-input><div><spl-typography-label>0/200</spl-typography-label></div></sr-question-field-text></div>
<div><sr-question-field-select>${pick('Which degree are you studying for?', ['Bachelor’s', 'Master’s', 'PhD'])}</sr-question-field-select></div>
<div><sr-question-field-checkbox><spl-checkbox required>${said('I certify that I am at least 18 years of age')}</spl-checkbox></sr-question-field-checkbox></div>
</spl-form></spl-wrapper></template>
<main><h2>Preliminary questions</h2><sr-screening-questions-form></sr-screening-questions-form><button type="button">Submit</button></main>${SPL}`;

export const easyApplyPage = `<!doctype html><meta charset="utf-8"><title>Easy Apply</title><main><oc-oneclick-form>
<oc-easy-apply><div class="form-section"><h3>Easy Apply</h3><spl-form-field><spl-dropzone></spl-dropzone></spl-form-field></div></oc-easy-apply>
<oc-personal-information><div class="form-section"><spl-input required label="First name"></spl-input><div>${pick('City', ['Austin, TX, United States', 'Boston, MA, United States', 'Gainesville, FL, US', 'Gainesville, GA, US'], 'label="City" remote')}</div></div></oc-personal-information>
<oc-resume-upload><div class="form-section"><spl-typography-title>Resume *</spl-typography-title><spl-form-field><spl-dropzone></spl-dropzone></spl-form-field></div></oc-resume-upload>
</oc-oneclick-form><button type="button">Next</button></main>${SPL}`;

const P = 'oracletaleocwsv2';
const popup = (/** @type {string} */ id, /** @type {string} */ words, /** @type {string[]} */ options) => `<div class="form-group ${P}-custom-input ${P}-multiselect">
<label for="${id}" class="form-label">${words}</label>
<div class="${P}-popup ${P}-multiselect-popup" style="display:none"><a class="${P}-close-popup-trigger ${P}-revert-data"><i></i></a><h3>${words}</h3><a class="${P}-checkalltoggle"><span>Check/Uncheck All</span></a>
<div class="${P}-multiselect-content" data-name="${id}">${options.map((option) => `<div class="${P}-checkbox-wrapper"><div class="checkbox"><input type="checkbox" name="${id}"><label>${option}</label></div></div>`).join('')}</div>
<div class="${P}-bottom-content"><a class="btn ${P}-close-popup-trigger">Save</a><button type="button" class="btn ${P}-close-popup-trigger ${P}-revert-data">Cancel</button></div></div>
<div class="input-group ${P}-popup-trigger"><input type="text" id="${id}" name="${id}_total" tabindex="-1" class="form-control ${P}-multiselect-input" placeholder="Select All That Apply..."><span><button aria-label="${words}" class="btn ${P}-popup-trigger ${P}-multiselect-trigger" type="button"><i></i></button></span></div>
<div class="${P}-error-text"></div></div>`;
export const popupPage = `<!doctype html><meta charset="utf-8"><title>Voluntary information</title><main><form>
<p><label for="n">Name</label><input id="n"></p>${popup('work', 'What is your work authorization?', ['US Citizen', 'Permanent Resident', 'Student Visa'])}
${popup('veteran', 'Veteran/Disability', ['None', 'Disabled Veterans', 'Other Protected Veterans'])}<button type="button">Next</button></form></main>
<script>
for (const root of document.querySelectorAll('.${P}-multiselect')) {
  const [panel, input] = [root.querySelector('.${P}-popup'), root.querySelector('[type=text]')];
  const boxes = [...root.querySelectorAll('[type=checkbox]')];
  let kept = boxes.map(() => false);
  root.querySelector('button.${P}-popup-trigger').onclick = () => { panel.style.display = 'block'; };
  // What's typed is thrown away.
  input.oninput = () => { input.value = ''; };
  for (const closer of root.querySelectorAll('.${P}-close-popup-trigger')) closer.onclick = () => {
    if (closer.matches('.${P}-revert-data')) boxes.forEach((box, index) => { box.checked = kept[index]; });
    kept = boxes.map((box) => box.checked);
    input.value = boxes.filter((box) => box.checked).map((box) => box.nextElementSibling.textContent).join(', ');
    panel.style.display = 'none';
  };
}
</script>`;

/** Phenom: Dropzone's file input is at the end of the page, and there's a new one after each file. */
export const dropzonePage = `<!doctype html><meta charset="utf-8"><title>Apply</title><body><main class="ph-page"><form>
<p><label for="n">Name</label><input id="n"></p>
<div class="resume-upload-wrapper"><div class="ph-dropzone-area"><button id="ph-dropzone" class="dz-clickable" type="button" aria-labelledby="upload-resume-label" aria-describedby="upload-resume-description"><div id="upload-resume-label"><span>Upload Resume <a>RESUME/CV</a></span></div><div id="upload-resume-description"><p>Upload Resume DOC, DOCX, HTML, PDF or TXT file types (3MB max)</p></div></button></div></div>
<button type="button" id="send">Submit</button></form></main>
<script>
const renew = () => {
  document.querySelector('.dz-hidden-input')?.remove();
  const input = Object.assign(document.createElement('input'), { type: 'file', className: 'dz-hidden-input', tabIndex: -1 });
  input.style.cssText = 'visibility:hidden;position:absolute;top:0;left:0;height:0;width:0';
  input.onchange = () => {
    const { name } = input.files[0];
    renew();
    setTimeout(() => { const zone = document.querySelector('#ph-dropzone'); zone.setAttribute('role', 'presentation'); zone.innerHTML = '<div class="phw-text-ellipsis"><span class="phff-g-resume-file-name">' + name + '</span></div>'; }, 300);
  };
  document.body.append(input);
};
renew();
document.querySelector('#send').onclick = () => { document.querySelector('main').innerHTML = '<div><p>Thanks&nbsp;<span>Ada</span>! We have all of the information we need. We will be in touch with you soon!</p></div><button type="button">Back to Careers Home</button>'; };
</script></body>`;
