import React, { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

// Modelled on Ashby: questions arrive after the page loads, required marks are drawn by
// CSS, choices hide their real inputs, and dropdowns open elsewhere on the page.
const css = `
._required_::after { content: '*'; color: red }
._choice_ input { position: absolute; opacity: 0; width: 1px; height: 1px }
._yesno_ input { display: none }
[aria-pressed=true] { background: #333; color: #fff }`;

function Entry({ path, label, required, description, group, children }) {
  const Tag = group ? 'fieldset' : 'div';
  return (
    <Tag className="_fieldEntry_ ashby-application-form-field-entry" data-field-path={path}>
      <label className={`_heading_ ${required ? '_required_' : ''} ashby-application-form-question-title`} htmlFor={path}>{label}</label>
      {description && <div className="ashby-application-form-question-description"><p>{description}</p></div>}
      {children}
    </Tag>
  );
}

function Text({ path, type = 'text', required, long, placeholder = 'Type here...', values, set, ...entry }) {
  const Tag = long ? 'textarea' : 'input';
  return (
    <Entry {...{ path, required, ...entry }}>
      <div><Tag id={path} name={path} type={long ? undefined : type} required={required} placeholder={placeholder}
        value={values[path] ?? ''} onChange={(event) => set(path, event.target.value)} /></div>
    </Entry>
  );
}

/** A list that opens at the end of the page. The box goes back to the last choice if you leave it. */
function Combobox({ path, options, values, set, ...entry }) {
  const chosen = values[path] ?? '';
  const [text, setText] = useState(chosen);
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState([]);
  const timer = useRef(0);
  const search = (query) => {
    setText(query);
    setOpen(true);
    if (options) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const results = await (await fetch(`/locations?text=${encodeURIComponent(query)}`)).json();
      setFound(results.map(({ name }) => name));
    }, 300);
  };
  const typed = text !== chosen;
  const offered = options ? options.filter((option) => !typed || option.toLowerCase().includes(text.toLowerCase())) : found;
  return (
    <Entry {...{ path, ...entry }}>
      <div className="_inputContainer_">
        <input className="ashby-application-form-input-autocomplete" placeholder="Start typing..." role="combobox"
          aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={open} value={text}
          onClick={() => setOpen(true)} onChange={(event) => search(event.target.value)}
          onBlur={() => { setOpen(false); setText(chosen); }} />
        <button type="button" onClick={() => setOpen(!open)}>▾</button>
      </div>
      {open && offered.length > 0 && createPortal(
        <div role="listbox" className="_resultContainer_">
          {offered.map((option) => (
            <div role="option" key={option} aria-selected={option === chosen} onMouseDown={(event) => event.preventDefault()}
              onClick={() => { set(path, option); setText(option); setOpen(false); }}>{option}</div>
          ))}
        </div>, document.body)}
    </Entry>
  );
}

function YesNo({ path, values, set, ...entry }) {
  const answer = values[path];
  return (
    <Entry {...{ path, ...entry }}>
      <div role="group" className="_yesno_ ashby-application-form-input-yesno">
        {[['Yes', true], ['No', false]].map(([text, value]) => (
          <button key={text} type="button" aria-pressed={answer === value} onClick={() => set(path, answer === value ? undefined : value)}>{text}</button>
        ))}
        <input type="checkbox" tabIndex={-1} name={path} checked={answer === true} readOnly />
      </div>
    </Entry>
  );
}

function Choices({ path, options, multi, values, set, ...entry }) {
  const chosen = values[path] ?? [];
  const pick = (option, on) => set(path, !multi ? [option] : on ? [...chosen, option] : chosen.filter((other) => other !== option));
  return (
    <Entry {...{ path, ...entry }} group>
      {options.map((option) => (
        <div className="_choice_" key={option}>
          <span><input type={multi ? 'checkbox' : 'radio'} id={`${path}-${option}`} name={multi ? option : path}
            checked={chosen.includes(option)} onChange={(event) => pick(option, event.target.checked)} /></span>
          <label htmlFor={`${path}-${option}`}>{option}</label>
        </div>
      ))}
    </Entry>
  );
}

const options = new URLSearchParams(location.search);

function Application() {
  const [ready, setReady] = useState(false);
  const [values, setValues] = useState({});
  const [sent, setSent] = useState(false);
  useEffect(() => void setTimeout(() => setReady(true), 900), []);
  const set = (path, value) => flushSync(() => setValues((old) => ({ ...old, [path]: value })));
  const shared = { values, set };
  const submit = async () => {
    const reply = await fetch(location.pathname + location.search, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(values) });
    setSent(reply.ok);
  };
  if (sent) return <h1>Success! Your application was submitted.</h1>;
  if (!ready) return <p>Loading</p>;
  return (
    <div className="ashby-application-form-container">
      <style>{css}</style>
      <Text path="_systemfield_name" label="Legal Name" required {...shared} />
      <Text path="_systemfield_email" label="Email" type="email" required placeholder="hello@example.com..." {...shared} />
      <Combobox path="_systemfield_location" label="Where do you plan on working from?" required {...shared} />
      <Combobox path="source" label="How did you hear about us?" options={['A friend', 'Job board', 'LinkedIn']} {...shared} />
      <YesNo path="commute" label="Are you able to commute to our London office?" required {...shared} />
      {values.commute === false && <Text path="why_remote" label="Tell us where you would work instead" required {...shared} />}
      <Choices path="level" label="Which level fits you best?" description="We use this to choose your interviewers." options={['Junior', 'Mid-level', 'Senior']} {...shared} />
      <Choices path="tools" label="Which tools have you used?" multi required options={['Figma', 'Sketch', 'Framer']} {...shared} />
      <Text path="start" label="Earliest start date" type="date" {...shared} />
      <Text path="project" label="Describe a recent project" long {...shared} />
      {options.has('ask') && <Text path="asked" label={options.get('ask')} required {...shared} />}
      {options.has('resume') && (
        <Entry path="resume" label="Resume" required>
          <input id="resume" type="file" required onChange={({ target }) => set('resume', { name: target.files[0].name, size: target.files[0].size })} />
        </Entry>
      )}
      <button type="button" className="ashby-application-form-submit-button" onClick={submit}>Submit Application</button>
      <output id="state">{JSON.stringify(values)}</output>
    </div>
  );
}

createRoot(document.getElementById('app')).render(<Application />);
