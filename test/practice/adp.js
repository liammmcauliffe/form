/**
 * The dialog that asks where to send a code, over the page's own questions. Each choice is an
 * element whose radio button is inside another element inside it, and only the page's own
 * state says which is chosen.
 */
export const codePage = `<!doctype html><meta charset="utf-8"><title>Career Center | Recruitment</title>
<main><h1>Tell us about you</h1><label for="n">First Name *</label><input id="n" required value="Ada"><label for="e">Email *</label><input id="e" required value="ada@example.com"></main>
<div role="dialog" id="dialog"><h2>Get your verification code</h2><div class="otpDialogContent"><label>Where would you like to receive a verification code?</label>
<div class="identifier-adjust"><wfn-radio-button id="phoneIdentifierId" value="CELL_PHONE">+1-555-010-0000</wfn-radio-button><wfn-radio-button id="emailIdentifierId" value="EMAIL">ada@example.com</wfn-radio-button>
<div><button type="button" id="send">Send</button></div></div></div></div>
<script>
customElements.define('sdf-radio-button', class extends HTMLElement {
  connectedCallback() {
    this.attachShadow({ mode: 'open' }).innerHTML = '<div><svg width="20" height="20"></svg></div><label><slot></slot></label>';
    this.setAttribute('role', 'radio'); this.setAttribute('aria-checked', 'false');
    this.onclick = () => { if (this.getAttribute('aria-checked') === 'false') this.dispatchEvent(new CustomEvent('sdfChange', { bubbles: true, composed: true })); };
  }
});
customElements.define('wfn-radio-button', class extends HTMLElement {
  connectedCallback() { this.style.display = 'block'; this.attachShadow({ mode: 'open' }).innerHTML = '<sdf-radio-button tabindex="0"><slot></slot></sdf-radio-button>'; }
  set on(value) { this.shadowRoot.firstChild.setAttribute('aria-checked', String(value)); }
});
let chosen = '';
const choices = [...document.querySelectorAll('wfn-radio-button')];
for (const choice of choices) choice.addEventListener('sdfChange', () => { chosen = choice.getAttribute('value'); for (const other of choices) other.on = other === choice; });
document.querySelector('#send').onclick = () => {
  fetch('/seen', { method: 'POST', body: JSON.stringify({ code: chosen }) });
  document.querySelector('#dialog').innerHTML = '<label for="c">Enter the Verification Code *</label><input id="c" required><button type="button" disabled>Verify</button>';
};
</script>`;

/** An address page: ADP's dropdowns and text boxes keep everything inside themselves, and the label can be outside. */
export const addressPage = `<!doctype html><meta charset="utf-8"><title>Career Center | Recruitment</title><h1>Your address</h1>
<div><label for="zip">Zip Code *</label><input id="zip" required></div>
<div><label>State / Territory *</label><sdf-select-simple id="state"></sdf-select-simple></div>
<div><sdf-select-simple id="skills" label="Skills" multiple></sdf-select-simple></div>
<div><sdf-input id="city" label="City" required></sdf-input></div>
<script>
customElements.define('sdf-select-simple', class extends HTMLElement {
  connectedCallback() {
    const many = this.hasAttribute('multiple');
    this.style.display = 'block';
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = '<label id="label"></label><div role="button" tabindex="0" aria-expanded="false">Select one...</div><div id="pane" style="display:none"><input role="combobox" placeholder="Filter..."><div role="listbox"' + (many ? ' aria-multiselectable="true"' : '') + '><div role="option">Clear all</div>' +
      ['AL - Alabama', 'FL - Florida', 'GA - Georgia'].map((name) => '<div role="option" aria-selected="false">' + name + '</div>').join('') + '</div></div>';
    root.querySelector('label').textContent = this.getAttribute('label') ?? '';
    const button = root.querySelector('[role=button]');
    const open = (on) => { button.setAttribute('aria-expanded', String(on)); root.querySelector('#pane').style.display = on ? 'block' : 'none'; };
    button.onclick = () => open(button.getAttribute('aria-expanded') === 'false');
    const options = [...root.querySelectorAll('[aria-selected]')];
    for (const option of options) option.onclick = () => {
      const on = option.getAttribute('aria-selected') === 'true';
      if (!many) for (const other of options) other.setAttribute('aria-selected', 'false');
      option.setAttribute('aria-selected', String(many ? !on : true));
      button.textContent = option.textContent;
      open(many);
    };
  }
});
customElements.define('sdf-input', class extends HTMLElement {
  connectedCallback() {
    this.style.display = 'block';
    this.attachShadow({ mode: 'open' }).innerHTML = '<label for="input">' + this.getAttribute('label') + '</label><input id="input" type="text" required>';
  }
});
</script>`;

/**
 * ADP Workforce Now's career site, with the structure its pages have. Everything sits inside
 * <sfc-shell>, which has a shadow root from the start but only draws the slot its content
 * shows through in an animation frame. The cookie banner is outside it. The fields are ordinary ones.
 */
export const adpPage = `<!doctype html><meta charset="utf-8"><title>Career Center | Recruitment</title>
<style>sfc-shell, sdf-button { visibility: hidden } .hydrated { visibility: inherit }
#onetrust-consent-sdk { position: fixed; top: 0; z-index: 9; background: #fff }</style>
<sfc-shell><main id="main"><h1>Marketing Intern</h1><button type="button" id="apply">Apply</button></main>
<sdf-button role="button" tabindex="0">Share this job</sdf-button></sfc-shell>
<div id="onetrust-consent-sdk"><p>Our site uses cookies.</p><button id="accept">Agree and proceed</button></div>
<script src="/adp.js"></script>`;

/** The page's own script. It tells the server what a page in its tab gets, in `seen`. */
export const adpScript = `
const tell = (what) => fetch('/seen', { method: 'POST', body: JSON.stringify(what) });
const drawn = (html) => class extends HTMLElement {
  constructor() { super(); this.attachShadow({ mode: 'open' }); }
  connectedCallback() { requestAnimationFrame(() => { this.shadowRoot.innerHTML = html; this.classList.add('hydrated'); }); }
};
customElements.define('sfc-shell', drawn('<nav></nav><slot></slot>'));
customElements.define('sdf-button', drawn('<span><slot></slot></span>'));
document.querySelector('#accept').onclick = () => document.querySelector('#onetrust-consent-sdk').remove();
document.querySelector('#apply').onclick = () => requestAnimationFrame(() => {
  document.querySelector('#main').innerHTML = '<h1>Tell us about you</h1>' +
    '<div><label for="guestFirstName">First Name *</label><input id="guestFirstName" required></div>' +
    '<div><label for="guestLastName">Last Name *</label><input id="guestLastName" required></div><button type="button">Continue</button>';
});
cancelAnimationFrame(requestAnimationFrame(() => tell({ cancelled: 'ran' })));
// An animation that never ends.
let frames = 0;
const spin = () => { frames++; requestAnimationFrame(spin); };
requestAnimationFrame(spin);
setTimeout(() => tell({ hidden: document.hidden, frames, ms: performance.now() }), 2500);
`;

/** Two questions made like Ashby's: each has one box, and both boxes are named after their answer. */
export const samePage = `<!doctype html><meta charset="utf-8"><title>Same names</title><main><form><label for="n">First name</label><input id="n">
${['I certify that this application is true and correct.', 'I understand my application will be processed in accordance with the privacy notice.'].map((question, index) => `<fieldset><label class="required" for="q${index}">${question}</label>
<div><span><input type="checkbox" id="q${index}-0" name="Yes"></span><label for="q${index}-0">Yes</label></div></fieldset>`).join('')}
<fieldset><label for="q2">Which days suit you?</label>${['Monday', 'Friday'].map((day) => `<div><input type="checkbox" id="${day}" name="${day}"><label for="${day}">${day}</label></div>`).join('')}</fieldset>
<button>Submit application</button></form></main><style>.required::after { content: ' *'; }</style>`;

/** A page like one real employer's: "Required" is its own word in the label, and its server keeps the last ten characters of a phone number. */
export const phonePage = `<!doctype html><meta charset="utf-8"><title>Phone</title><main><form>
<div><label for="f"><span>Legal First Name</span><span class="required-indicator">Required</span> <input id="f"></label></div>
<div><label for="p">Phone <span class="required-indicator">Required</span> <input id="p" autocomplete="tel"></label></div>
<div><label for="m">Mobile number <input id="m"></label></div>
<div><label for="c">Certification required</label> <input id="c"></div>
<fieldset><legend>Are you a former employee?<span class="required-indicator">Required</span></legend><label><input type="radio" name="e">Yes</label><label><input type="radio" name="e">No</label></fieldset>
<button type="button">Next</button></form></main><script>
document.getElementById('p').onchange = ({ target }) => setTimeout(() => {
  const kept = target.value.slice(-10);
  target.value = /^[0-9]{10}$/.test(kept) ? '(' + kept.slice(0, 3) + ') ' + kept.slice(3, 6) + '-' + kept.slice(6) : kept;
}, 300);
document.getElementById('m').onchange = ({ target }) => { target.value = target.value.replace(/[^0-9]/g, '').slice(0, 8); };
</script>`;

/**
 * A page made like UKG's: its buttons keep the real one inside, with the words outside, and the
 * upload keeps its file input inside too. Only the inner button has a click handler.
 */
export const ownButtonsPage = `<!doctype html><meta charset="utf-8"><title>Register</title>
<main><h1>Almost there!</h1><form><label for="n">First name *</label><input id="n" required>
<p>Resume</p><own-upload><span>Drop your file here</span></own-upload>
<own-button id="create">Create account</own-button><own-button disabled>Continue</own-button><own-button type="submit">Send application</own-button>
<own-button aria-label="Close"></own-button></form></main>
<script>
const own = (html) => class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = html; } };
customElements.define('own-button', class extends own('<button type="button"><span><slot></slot></span></button>') {
  connectedCallback() {
    const button = this.shadowRoot.querySelector('button');
    button.disabled = this.hasAttribute('disabled');
    if (this.hasAttribute('aria-label')) button.setAttribute('aria-label', this.getAttribute('aria-label'));
    button.onclick = () => fetch('/seen', { method: 'POST', body: JSON.stringify({ pressed: this.textContent }) });
  }
});
customElements.define('own-upload', class extends own('<div><slot></slot><input type="file" accept=".pdf" hidden><p></p></div>') {
  connectedCallback() {
    this.shadowRoot.querySelector('input').onchange = (event) => { this.shadowRoot.querySelector('p').textContent = event.target.files[0].name; event.target.value = ''; };
  }
});
</script>`;
