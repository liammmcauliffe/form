const star = '<span class="required">✱</span>';

const text = (/** @type {string} */ label, /** @type {string} */ name, required = false, type = 'text') => `
<li class="application-question"><label>
  <div class="application-label">${label}${required ? star : ' '}</div>
  <div class="application-field"><input type="${type}" name="${name}"${required ? ' required' : ''}></div>
</label></li>`;

/** @param {string} label @param {string} field @param {{required?: boolean, help?: string}} [options] */
const card = (label, field, { required = false, help = '' } = {}) => `
<li class="application-question custom-question"><div>
  <div class="application-label full-width"><div class="text">${label}${required ? star : ''}</div>${help && `<div class="description">${help}</div>`}</div>
  <div class="application-field full-width${required ? ' required-field' : ''}">${field}</div>
</div></li>`;

const boxes = (/** @type {'radio' | 'checkbox'} */ type, /** @type {string} */ name, /** @type {string[]} */ options, required = false) => `
<ul>${options.map((option) => `<li><label>
  <input type="${type}" name="${name}" value="${option}"${required ? ' required' : ''}>
  <span class="application-answer-alternative">${option}</span>
</label></li>`).join('')}</ul>`;

const dropdown = (/** @type {string} */ name, /** @type {string[]} */ options, required = false) => `
<div class="application-dropdown"><select name="${name}"${required ? ' required' : ''}>
  <option value="">Select...</option>${options.map((option) => `<option value="${option}">${option}</option>`).join('')}
</select></div>`;

/** Lever's location box: it searches on key presses, picks on mouse down, and empties itself if you leave without picking. */
const locationScript = `
const box = document.querySelector('.location-input'), kept = document.querySelector('#selected-location');
const show = (name, on) => document.querySelector(name).style.display = on ? 'flex' : 'none';
const results = document.querySelector('.dropdown-results');
const reset = () => { results.innerHTML = ''; show('.dropdown-no-results', false); show('.dropdown-loading-results', false); };
let timer, found = [];
box.addEventListener('input', () => show('.dropdown-container', true));
box.addEventListener('keydown', () => { clearTimeout(timer); timer = setTimeout(async () => {
  reset();
  if (!box.value) return;
  show('.dropdown-loading-results', true);
  found = await (await fetch('/locations?text=' + encodeURIComponent(box.value))).json();
  show('.dropdown-loading-results', false);
  results.innerHTML = found.map(({ name }, index) => '<div class="break-word dropdown-location" id="location-' + index + '">' + name + '</div>').join('');
  show('.dropdown-no-results', !found.length);
}, 500); });
box.addEventListener('blur', () => {
  if (document.querySelector('.dropdown-container').style.display === 'none') return;
  show('.dropdown-container', false); reset(); box.value = ''; kept.value = '';
});
document.addEventListener('mousedown', (event) => {
  if (!event.target.matches('.dropdown-location')) return;
  show('.dropdown-container', false);
  box.value = event.target.textContent;
  kept.value = JSON.stringify(found[event.target.id.split('-')[1]]);
  reset();
});`;

/** One ticked box is enough for a required set, so the rest stop being required. */
const requiredScript = `
for (const box of document.querySelectorAll('input[type=checkbox][required]')) box.addEventListener('change', () => {
  const group = [...document.getElementsByName(box.name)];
  for (const other of group) other.required = !group.some((one) => one.checked);
});`;

const LANGUAGES = ['English (ENG)', 'Spanish (SPA)', 'French (FRA)', 'Other'];
const UNIVERSITIES = [...Array.from({ length: 150 }, (_, index) => `College ${index + 1}`), 'Other (School Not Listed)'];

/** Modelled on Lever: plain HTML from the server, with little to say which text goes with which box. @param {import('./server.js').PageDetails} page */
export const leverPage = ({ job, extras = '' }) => `<!doctype html><meta charset="utf-8"><title>Practice Co - ${job}</title>
<style>.dropdown-container, .dropdown-no-results, .dropdown-loading-results { display: none }</style>
<h2>${job}</h2>
<form id="application-form" enctype="multipart/form-data" method="POST">
<div class="section application-form"><h4>Submit your application</h4><ul>
  ${text('Full name', 'name', true)}${text('Email', 'email', true, 'email')}${text('Phone', 'phone')}
  <li class="application-question"><label>
    <div class="application-label">Current location ${star}</div>
    <div class="application-field">
      <input class="location-input" id="location-input" type="text" maxlength="100" name="location" required>
      <input id="selected-location" type="hidden" name="selectedLocation">
      <div class="dropdown-container"><div class="dropdown-results"></div>
        <div class="dropdown-no-results">No location found. Try entering a different location</div>
        <div class="dropdown-loading-results"><span>Loading</span></div></div>
    </div>
  </label></li>
</ul></div>
<div class="section application-form"><h4>Links</h4><ul>${text('LinkedIn URL', 'urls[LinkedIn]')}${text('GitHub URL', 'urls[GitHub]')}</ul></div>
<div class="section application-form"><h4>Supplementary Questions</h4><ul>
  ${card('Language Skill(s) (Check all that apply)', boxes('checkbox', 'cards[1][field0]', LANGUAGES, true), { required: true })}
  ${card('Preferred Name | What would you like us to call you?', '<input class="card-field-input" type="text" placeholder="Type your response" name="cards[1][field1]">')}
</ul></div>
<div class="section application-form"><h4>Work Authorization</h4><ul>
  ${card('Are you legally authorized to work in the country for which you are applying?', boxes('radio', 'cards[2][field0]', ['Yes', 'No'], true), { required: true })}
  ${card('When could you start?', boxes('radio', 'cards[2][field1]', ['Right away', 'Within a month', 'Later']), { help: 'A rough idea is fine.' })}
  ${job === 'LV-school' ? card('Which school do you attend?', `
    <div class="application-university">
      <select class="select2-hidden-accessible" data-qa="university-dropdown" name="school" required aria-hidden="true" tabindex="-1" style="position:absolute;width:1px;height:1px"
        onchange="document.getElementById('school-value').textContent = this.selectedOptions[0].textContent">
        <option value="">Select a university or college</option>
        ${UNIVERSITIES.map((name) => `<option>${name}</option>`).join('')}
      </select>
      <span class="select2-container"><span class="select2-selection" role="combobox" aria-labelledby="school-value" tabindex="0"><span id="school-value">Select a university or college</span></span></span>
    </div>`, { required: true }) : ''}
  ${card('Which university did you last attend?', dropdown('cards[3][field0]', UNIVERSITIES, true), { required: true })}
  ${card('What are you most proud of?', '<textarea class="card-field-input" name="cards[4][field0]"></textarea>')}
</ul></div>
<div class="section application-form"><h4>Additional information</h4>
  <textarea placeholder="Add a cover letter or anything else you want to share." name="comments"></textarea>
  <ul><li class="application-question"><label><input type="checkbox" name="consent[store]" value="1"> <span>Keep my details for future jobs</span></label></li></ul></div>
${extras}<button type="submit">Submit application</button>
</form><script>${locationScript}${requiredScript}</script>`;
