import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';

// The site reports what it received, so tests can check the bytes themselves.
const receive = async (slot, file) => {
  const query = new URLSearchParams({ page: location.pathname, slot, name: file.name, type: file.type });
  await fetch(`/received?${query}`, { method: 'POST', body: file });
};

const hidden = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', padding: 0, border: 0 };

/** Greenhouse: a labelled group, a hidden input labelled only "Attach", and the input goes away once it has a file. */
function GreenhouseUpload({ id, title, required }) {
  const [name, setName] = useState('');
  const pick = async (event) => {
    const [file] = event.target.files;
    await receive(id, file);
    setName(file.name);
  };
  return (
    <div role="group" aria-labelledby={`upload-label-${id}`} className="file-upload" aria-required={required}>
      <div id={`upload-label-${id}`} className="label upload-label">{title}{required && <span className="required">*</span>}</div>
      {name ? (
        <div className="file-upload__filename"><p>{name}</p><button type="button" aria-label="Remove file" onClick={() => setName('')}>×</button></div>
      ) : (
        <div className="file-upload__wrapper">
          <div className="button-container">
            <button type="button">Attach</button>
            <label style={hidden} htmlFor={id}>Attach</label>
            <input id={id} style={hidden} type="file" accept=".pdf,.doc,.docx,.txt,.rtf" onChange={pick} />
          </div>
          <button type="button">Enter manually</button>
          <p id="accepted-filetypes">Accepted file types: pdf, doc, docx, txt, rtf</p>
        </div>
      )}
    </div>
  );
}

const Greenhouse = () => (
  <>
    <div className="field"><label htmlFor="first_name">First Name</label><input id="first_name" /></div>
    <GreenhouseUpload id="resume" title="Resume/CV" required />
    <GreenhouseUpload id="cover_letter" title="Cover Letter" />
  </>
);

/** Lever: one label wraps everything, and the page works on the file before accepting or refusing it. */
function Lever() {
  const [state, setState] = useState('');
  const [name, setName] = useState('');
  const limit = Number(new URLSearchParams(location.search).get('limit')) || Infinity;
  const pick = async (event) => {
    const input = event.target;
    const [file] = input.files;
    setState('working');
    await new Promise((resolve) => setTimeout(resolve, 900));
    if (file.size > limit) {
      input.value = '';
      return setState('failed');
    }
    await receive('resume', file);
    setName(file.name);
    setState('done');
  };
  return (
    <ul>
      <li className="application-question resume">
        <label>
          <div className="application-label">Resume/CV <span className="required">✱</span></div>
          <div className="application-field">
            <a className="postings-btn">
              {state === 'done' ? <span className="filename">{name}</span> : <span className="default-label">ATTACH RESUME/CV</span>}
            </a>
            <input type="file" name="resume" style={{ opacity: 0, position: 'absolute', width: 1, height: 1 }} onChange={pick} />
            <span style={{ display: state === 'working' ? 'inline' : 'none' }}>Analyzing resume...</span>
            <span style={{ display: state === 'done' ? 'inline' : 'none' }}>Success!</span>
            <span className="resume-upload-error" style={{ display: state === 'failed' ? 'inline' : 'none' }}>File exceeds the maximum upload size.</span>
          </div>
        </label>
      </li>
      <li className="application-question"><label><div className="application-label">Full name</div><input name="name" /></label></li>
    </ul>
  );
}

/** Ashby: an autofill upload above the real one, and an input that takes no space at all. */
function AshbyDrop({ slot, id, children }) {
  const [name, setName] = useState('');
  const take = async (file) => {
    await receive(slot, file);
    setName(file.name);
  };
  return (
    <div className="dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void take(event.dataTransfer.files[0]); }}>
      <input id={id} type="file" tabIndex={-1} style={{ display: 'none' }} onChange={(event) => { void take(event.target.files[0]); event.target.value = ''; }} />
      {name ? <p>{name}</p> : children}
    </div>
  );
}

const Ashby = () => (
  <>
    <style>{'.required-title::after { content: "*"; }'}</style>
    <section className="autofill">
      <h2>Autofill from resume</h2>
      <AshbyDrop slot="autofill"><p>Upload your resume here to autofill key application fields.</p><button type="button">Upload file</button></AshbyDrop>
    </section>
    <div className="field-entry"><label htmlFor="email">Email</label><input id="email" /></div>
    <div className="field-entry">
      <label className="required-title" htmlFor="_systemfield_resume">Resume</label>
      <AshbyDrop slot="resume" id="_systemfield_resume"><button type="button">Upload File</button><p>or drag and drop here</p></AshbyDrop>
    </div>
  </>
);

/** A drop area with no file input at all. */
function DropOnly() {
  const [name, setName] = useState('');
  const take = async (event) => {
    event.preventDefault();
    const [file] = event.dataTransfer.files;
    await receive('drop', file);
    setName(file.name);
  };
  return (
    <div>
      <h3>Your résumé</h3>
      <div className="dropzone" onDragOver={(event) => event.preventDefault()} onDrop={take}>
        {name ? <p>{name}</p> : <p>Drag and drop your file here</p>}
      </div>
    </div>
  );
}

/** Ordinary inputs, including two that only their names tell apart, and one that ignores files. */
const Plain = () => (
  <>
    <p><label>Attachment <input type="file" name="resume_file" /></label></p>
    <p><label>Attachment <input type="file" name="cover_letter_file" /></label></p>
    <p><label>Photo <input type="file" name="photo" accept="image/*" /></label></p>
    <p><label>Portfolio file <input type="file" name="portfolio" onChange={(event) => { event.target.value = ''; }} /></label></p>
  </>
);

/** Questions that only the Applicant can answer, next to ones the Bot can. */
const Questions = () => (
  <>
    {['Why do you want to work here?', 'Will you now or in the future require visa support?', 'Desired pay rate', 'Gender', 'City'].map((label, index) => (
      <p key={label}><label htmlFor={`q${index}`}>{label}</label><input id={`q${index}`} /></p>
    ))}
  </>
);

// SAP-style file controls clear the real file input after uploading.
function SapFile({ title, slot }) {
  const [name, setName] = useState('');
  const pick = async (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    await receive(slot, file);
    setName(file.name);
  };
  return <div>
    <span id={slot}>{title}</span>
    <div className="sapUiFup" aria-labelledby={slot}>
      <div className="sapUiFupInputMask"><input type="file" name="upload" hidden accept=".pdf" onChange={pick} /></div>
      <div className="sapUiFupVisual"><input readOnly type="text" value={name} placeholder="Choose file" /></div>
    </div>
  </div>;
}
function Sap() {
  return <><SapFile slot="resume" title="Resume *" /><SapFile slot="letter" title="Cover Letter" /></>;
}

// SuccessFactors places the source picker outside the field it updates.
function Career41() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const pick = async (event) => {
    const [file] = event.target.files;
    setOpen(false);
    await receive('resume', file);
    setName(file.name);
  };
  return <>
    <div className="attachmentField"><span id="91:">* Resume / CV</span>
      <div className="attachmentComponentInput">{name || <div className="requiredFieldWrapper">
        <span id="94:_ariaActionLabel" style={hidden}>Upload a Resume Opens a dialog</span>
        <span role="button" tabIndex={0} aria-labelledby="91: 94:_ariaActionLabel" aria-describedby=" 97:" className="addAttachments"
          style={{display:'block', width:20, height:20}} onClick={() => setOpen(true)} />
      </div>}</div>
    </div>
    <div className="attachmentField">Cover Letter</div>
    {open && <div role="dialog" className="globalCallout" aria-label="Select a source for your file upload">
      <div id="97:"><span className="attachmentLabel chooseUpload"><span id="95:_uploadComputer">Upload from Device</span>
      <input type="file" aria-labelledby="95:_uploadComputer" className="fileUpload" name="fileData1" onChange={pick} /></span></div>
    </div>}
  </>;
}

// Yazaki's SuccessFactors card names the field "Resume / CV" and only describes the dialog after it opens.
function Yazaki() {
  const Trigger = location.pathname === '/resume-button' ? 'button' : 'span';
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const pick = async (event) => {
    const [file] = event.target.files;
    setOpen(false);
    await receive('resume', file);
    setName(file.name);
  };
  return <>
    <div className="attachmentField"><span id="resume-title">* Resume / CV</span>
      <div className="attachmentComponentInput">{name ? <span>{name}</span> : <div className="requiredFieldWrapper">
        <span>Upload a Resume</span>
        <Trigger role={Trigger === 'span' ? 'button' : undefined} tabIndex={0} aria-labelledby="resume-title" className="addAttachments"
          style={{display:'block', width:20, height:20}} onClick={() => setOpen(true)} />
      </div>}</div>
    </div>
    {open && <div role="dialog" className="globalCallout" aria-label="Select a source for your file upload">
      <div><span className="attachmentLabel chooseUpload"><span id="from-device">Upload from Device</span>
      <input type="file" aria-labelledby="from-device" className="fileUpload" name="fileData1" onChange={pick} /></span></div>
    </div>}
  </>;
}

const PAGES = { career41: Career41, yazaki: Yazaki, 'resume-button': Yazaki, sap: Sap, greenhouse: Greenhouse, lever: Lever, ashby: Ashby, drop: DropOnly, plain: Plain, questions: Questions };
const Page = PAGES[location.pathname.slice(1)];
createRoot(document.getElementById('app')).render(<main><h1>Apply</h1><form><Page /></form></main>);
