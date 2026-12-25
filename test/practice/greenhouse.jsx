import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Select from 'react-select';
import AsyncSelect from 'react-select/async';

// Modelled on Greenhouse: React holds every value, so changes React doesn't notice are lost.
// Add ?questions=all to the address for every kind of question it uses.

function Label({ id, label, required }) {
  return <label id={`${id}-label`} htmlFor={id} className="label">{label}{required && <span aria-hidden="true">*</span>}</label>;
}

function Text({ id, label, required, long, type = 'text', description, check, refusals, values, set }) {
  const [mistake, setError] = useState('');
  const error = mistake || refusals?.[id];
  const Tag = long ? 'textarea' : 'input';
  return (
    <div className="field-wrapper">
      <Label {...{ id, label, required }} />
      {description && <div id={`${id}-description`} className="question-description">{description}</div>}
      <Tag
        id={id} type={long ? undefined : type} aria-label={label} aria-required={Boolean(required)}
        aria-invalid={Boolean(error)} aria-errormessage={`${id}-error`}
        aria-describedby={`${id}-description ${id}-error ${id}-help`}
        value={values[id] ?? ''} onChange={(event) => set(id, event.target.value)}
        onBlur={(event) => check && setError(check(event.target.value))}
      />
      {error && <p id={`${id}-error`} className="helper-text helper-text--error">{error}</p>}
    </div>
  );
}

function Dropdown({ id, label, required, options, multi, load, values, set }) {
  const Tag = load ? AsyncSelect : Select;
  const byValue = (value) => ({ value, label: value });
  const chosen = values[id];
  return (
    <div className="field-wrapper"><div className="select"><div className="select__container">
      <Label {...{ id, label, required }} />
      <Tag
        inputId={id} instanceId={id} className="select-shell" classNamePrefix="select" aria-labelledby={`${id}-label`}
        aria-errormessage={`${id}-error`} required={required} isMulti={multi} isClearable={!required}
        options={options?.map(byValue)} loadOptions={load}
        value={multi ? (chosen ?? []).map(byValue) : chosen ? byValue(chosen) : null}
        onChange={(option) => set(id, multi ? option.map(({ value }) => value) : (option?.value ?? ''))}
      />
    </div></div></div>
  );
}

function Checkboxes({ id, label, required, options, values, set }) {
  const chosen = values[id] ?? [];
  return (
    <fieldset id={id} className="checkbox" aria-required={required}>
      <legend className="label checkbox__description">{label}{required && <span className="required">*</span>}</legend>
      {options.map((option, index) => (
        <div className="checkbox__wrapper" key={option}>
          <div className="checkbox__input">
            <input type="checkbox" id={`${id}_${index}`} name={id} checked={chosen.includes(option)}
              onChange={(event) => set(id, event.target.checked ? [...chosen, option] : chosen.filter((other) => other !== option))} />
          </div>
          <label htmlFor={`${id}_${index}`}>{option}</label>
        </div>
      ))}
    </fieldset>
  );
}

function Resume({ set }) {
  return (
    <div className="field-wrapper">
      <Label id="resume" label="Resume/CV" required />
      <input id="resume" type="file" aria-required="true" onChange={({ target }) => set('resume', { name: target.files[0].name, size: target.files[0].size })} />
    </div>
  );
}

/** Rebuilds its box every time the answer changes, as some pages do. */
function Restless(props) {
  return <Text key={props.values[props.id] ?? ''} {...props} />;
}

let searching;
/** Waits for a pause in typing, then asks the server. */
const findLocations = (text) =>
  new Promise((resolve) => {
    clearTimeout(searching);
    searching = setTimeout(async () => {
      const found = await (await fetch(`/locations?text=${encodeURIComponent(text)}`)).json();
      resolve(found.map(({ name }) => ({ value: name, label: name })));
    }, 400);
  });

const COUNTRIES = ['Canada', 'United Kingdom', 'United States', 'United States Minor Outlying Islands'];
const STATES = { Canada: ['Ontario', 'Quebec'], 'United States': ['California', 'Texas'] };
const YES_NO = ['Yes', 'No'];

function AllQuestions(shared) {
  const { values } = shared;
  return (
    <>
      <Dropdown id="country" label="Country" required options={COUNTRIES} {...shared} />
      <Dropdown id="state" label="State or province" options={STATES[values.country] ?? []} {...shared} />
      <Dropdown id="candidate-location" label="Location (City)" required load={findLocations} {...shared} />
      <Text id="website" label="Website" description="Include the full address, starting with https://" {...shared} />
      <Restless id="nickname" label="Preferred name" {...shared} />
      <Dropdown id="sponsorship" label="Will you now or in the future require sponsorship?" required options={YES_NO} {...shared} />
      {values.sponsorship === 'Yes' && <Text id="visa" label="Which visa do you hold?" required {...shared} />}
      <Dropdown id="languages" label="Which languages do you use?" multi options={['C', 'C++', 'C#', 'Go', 'TypeScript']} {...shared} />
      <Checkboxes id="offices" label="Which offices could you work from?" required options={['Berlin', 'London', 'Remote']} {...shared} />
      <Dropdown id="experience" label="Years of experience" options={['< 5 years', '5-10 years', '> 10 years']} {...shared} />
      <input name="fax" tabIndex={-1} autoComplete="off" style={{ position: 'absolute', left: '-9999px' }} />
    </>
  );
}

const options = new URLSearchParams(location.search);
const checkEmail = (value) => (/^\S+@\S+\.\S+$/.test(value) ? '' : 'Enter a valid email address.');

function Application() {
  const [values, setValues] = useState({});
  const [sent, setSent] = useState(false);
  // A new country empties the state, as the old one may not exist there.
  const set = (id, value) => setValues((old) => ({ ...old, [id]: value, ...(id === 'country' && old.state ? { state: '' } : {}) }));
  const [refusals, setRefusals] = useState({});
  const shared = { values, set, refusals };
  const submit = async (event) => {
    event.preventDefault();
    setRefusals({});
    const reply = await fetch(location.pathname + location.search, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(values) });
    if (reply.status === 422) return setRefusals(await reply.json());
    setSent(reply.ok);
  };
  if (sent) return <h1>Thank you for applying</h1>;
  return (
    <main>
      <h1>{document.title}</h1>
      <form onSubmit={submit} noValidate>
        <Text id="first_name" label="First Name" required {...shared} />
        <Text id="last_name" label="Last Name" required {...shared} />
        <Text id="email" label="Email" required check={checkEmail} {...shared} />
        <Text id="phone" label="Phone" type="tel" {...shared} />
        {location.search.includes('questions=all') && <AllQuestions {...shared} />}
        <Text id="question_1" label="Why do you want to work here?" long {...shared} />
        {options.has('ask') && <Text id="asked" label={options.get('ask')} required {...shared} />}
        {options.has('resume') && <Resume {...shared} />}
        <button type="submit">Submit application</button>
      </form>
      <output id="state">{JSON.stringify(values)}</output>
    </main>
  );
}

createRoot(document.getElementById('app')).render(<Application />);
