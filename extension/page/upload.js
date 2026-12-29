/** Finds the places a page takes files, and puts the résumé and other documents in them. */
(() => {
  const form = globalThis.__form;
  if (form.sections.uploads) return;
  const { clean, visible, inChat, uploadIn, partIn, shadowOf, idOf, elementOf, sleep, settle } = form;

  const GENERIC = /^(attach|upload|browse|choose|select|add|drop|drag|or|and|your?|an?|the|new|files?|documents?|here|from|this|device|computer|manually|enter|click|tap|to|up|max(imum)?|sizes?|accepted|types?|required|pdf|docx?|rtf|txt|odt|\W|\d+ ?[km]b)+$/i;
  const REQUIRED_MARK = /[*✱]\s*$/;
  const DROP_WORDS = /\b(drag|drop)\b.*\b(files?|here|resume|résumé|cv|cover letter)\b|\bdrop ?zone\b/i;
  const DROP_AREA = '[class*=drop i], [id*=drop i], [data-testid*=drop i], [data-automation-id*=drop i], [data-role*=drop i]';
  const BUSY_WORDS = /\b(uploading|loading|analy[sz]ing|processing|parsing)\b/i;
  const FILE_NAME = /^[^/]*(?:[^\s/.,]|[^\s/.,]\.\.)\.(pdf|docx?|rtf|txt|odt)(\s*\(.*\))?$/i;
  const ACCEPT_WAIT_MS = 45_000;

  /** Text a person can see inside an element, piece by piece. @param {Element} root */
  function* seenText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = clean(walker.currentNode.textContent);
      const parent = walker.currentNode.parentElement;
      if (text && parent && visible(parent)) yield { text, parent };
    }
  }

  /** The same, with what the page's own kinds of element show from inside. @param {Element} root @returns {string[]} */
  const allTexts = (root) => [
    ...[...seenText(root)].map(({ text }) => text),
    ...[root, ...root.querySelectorAll('*')].flatMap((element) => [...(shadowOf(element)?.children ?? [])]).filter((part) => !part.matches('style, script')).flatMap(allTexts),
  ];
  const allText = (/** @type {Element} */ root) => allTexts(root).join(' ');

  const isFileInput = (/** @type {Element} */ element) =>
    element instanceof HTMLInputElement && element.type === 'file';

  /** The file input behind an upload: itself, or the one inside it. @param {Element} element */
  const inputOf = (element) => (isFileInput(element) ? /** @type {HTMLInputElement} */ (element) : (dropzoneInput(element) ?? uploadIn(element)));

  /**
   * Dropzone keeps its file input at the end of the page, away from the button that opens it, and
   * makes a new one after each file. This remembers which button each belongs to.
   * @type {Map<Element, HTMLInputElement>}
   */
  const dropzones = new Map();
  const DETACHED = 'body > input.dz-hidden-input[type=file]';
  /** Dropzone's input can outlive the form it was for. */
  const isDropping = () => [...document.querySelectorAll('.dz-clickable')].some((button) => visible(button));
  form.isLeftover = (/** @type {Element} */ input) => input.matches(DETACHED) && !isDropping();
  const matchDropzones = () => {
    const inputs = /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll(DETACHED)]);
    for (const [button, input] of dropzones) if (!button.isConnected) dropzones.delete(button);
      else if (!input.isConnected) {
        const next = inputs.find((other) => ![...dropzones.values()].includes(other));
        if (next) dropzones.set(button, next);
      }
    const free = inputs.filter((input) => ![...dropzones.values()].includes(input));
    const buttons = [...document.querySelectorAll('.dz-clickable')].filter((button) => !dropzones.has(button) && visible(button) && !button.querySelector('input[type=file]'));
    // With a different number of each, there's no telling which belongs to which.
    if (free.length === buttons.length) buttons.forEach((button, index) => dropzones.set(button, free[index]));
  };
  /** @param {Element} element */
  function dropzoneInput(element) {
    if (!element.matches('.dz-clickable')) return undefined;
    matchDropzones();
    return dropzones.get(element);
  }

  // SuccessFactors creates the local file input in a separate source dialog.
  // Its trigger points at a panel inside that dialog, not at the file input.
  // SuccessFactors sometimes adds aria-describedby only after the source dialog opens.
  const SAP_TRIGGER = '.attachmentField span.addAttachments[role="button"], .attachmentField .addAttachments[role="button"]';
  const sapName = (/** @type {Element} */ trigger) =>
    [form.referenced(trigger, 'aria-labelledby'), trigger.getAttribute('aria-label'), trigger.textContent, trigger.closest('.attachmentField')?.textContent].map(clean).join(' ');
  /** @param {Element} trigger */
  const sapInput = (trigger) => {
    for (const panel of form.targets(trigger, 'aria-describedby')) {
      if (!panel.closest('[role=dialog].globalCallout') || !visible(panel)) continue;
      const inputs = panel.querySelectorAll('.chooseUpload input.fileUpload[type=file], input.fileUpload[type=file]');
      if (inputs.length === 1 && inputs[0] instanceof HTMLInputElement) return inputs[0];
    }
    const open = [...document.querySelectorAll('[role=dialog].globalCallout input.fileUpload[type=file], [role=dialog] input.fileUpload[type=file]')]
      .filter((input) => input instanceof HTMLInputElement && visible(input.closest('[role=dialog]') ?? input));
    return open.length === 1 && open[0] instanceof HTMLInputElement ? open[0] : undefined;
  };

  /** Other questions, which mark the edge of an upload's own part of the page. */
  const hasOtherFields = (/** @type {Element} */ element) =>
    [...element.querySelectorAll('input:not([type=file]):not([type=hidden]), select, textarea')].some(visible) || [...element.querySelectorAll('*')].some((other) => partIn(other) && visible(other));

  /** The part of the page that belongs to one upload and nothing else. @param {Element} element */
  function areaOf(element) {
    if (element.matches(SAP_TRIGGER)) return element.closest('.attachmentField') ?? element;
    const uploader = element.closest('.sapUiFup');
    if (uploader && uploader.querySelectorAll('input[type=file]').length === 1) return uploader;
    let area = element;
    for (let step = 0; step < 7; step++) {
      const parent = area.parentElement;
      if (!parent || parent.matches('form, main, body') || hasOtherFields(parent)) break;
      if ([...parent.querySelectorAll('input[type=file]')].some((input) => input !== element)) break;
      if ([...parent.querySelectorAll('*')].some((other) => other !== element && !other.contains(element) && uploadIn(other))) break;
      if (zones(parent).some((zone) => zone !== element && !zone.contains(element) && !element.contains(zone))) break;
      area = parent;
    }
    return area;
  }

  /** Drop areas with no file input of their own. @param {Element} root */
  function zones(root) {
    /** @type {Set<Element>} */
    const found = new Set();
    for (const { text, parent } of seenText(root)) {
      if (!DROP_WORDS.test(text)) continue;
      let zone = parent;
      while (zone.parentElement && zone.parentElement !== root && !zone.matches(DROP_AREA)) {
        zone = zone.parentElement;
      }
      if (!zone.matches(DROP_AREA)) zone = parent;
      // Ashby names the words inside its drop area after it too, so the input is beside the outermost.
      let outer = zone;
      while (outer.parentElement && outer.parentElement !== root && outer.parentElement.matches('[class*=drop i]')) outer = outer.parentElement;
      const nearby = outer.parentElement ?? outer;
      if (!nearby.querySelector('input[type=file]')) found.add(zone);
    }
    return [...found];
  }

  /** @param {string} text */
  const meaningful = (text) => /\p{L}{2}/u.test(text) && !/^(?:file[- ]input|btn[-_ ]?forceResume|rec[-_ ]easyresume[-_ ]file|inscription form user form assets attributes \d+ file|please fill out this application[.!]?|hello[!, ]+let['’]s start your application[.!]?)$/i.test(text) && !/^note:\s/i.test(text) && !/^(?:note:?|view all jobs|skip to main content|file input \d+|successfully uploaded!?|\d+(?:\.\d+)?\s*[kmg]b|(?:remove|delete|replace|change|clear|view|preview|download)(?: (?:the |your )?(?:file|resume|résumé|document|attachment))?)$/i.test(text) && !GENERIC.test(text) && !FILE_NAME.test(text);

  /** @param {Element | null | undefined} element */
  const firstMeaningful = (element) => {
    if (!element) return undefined;
    for (const piece of seenText(element)) if (meaningful(piece.text)) return piece;
    return undefined;
  };

  const byIds = (/** @type {Element} */ element) =>
    (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id ? document.getElementById(id) : null));

  const ownName = (/** @type {Element} */ element) =>
    clean((element.getAttribute('name') || element.id || '').replace(/[_\-[\]]+/g, ' '));

  const DOCUMENT_TITLE = /^(?:(?:add|upload|import|attach) (?:your |a )?)?(?:resume|résumé|cv|cover letter|transcripts?|supporting documents?|additional documents?)(?:\s*\/\s*cv)?(?: only| upload)?\s*[:*✱]?$/i;

  /** The heading of the section an upload is in, if it names a document and the section holds no other upload. @param {Element} area */
  function sectionTitle(area) {
    for (let node = area.parentElement; node && !node.matches('form, main, body'); node = node.parentElement) {
      if (node.querySelectorAll('input[type=file]').length > 1) return undefined;
      const title = [...node.querySelectorAll('h2, h3, h4, legend, [role=heading]')].find((heading) => visible(heading) && DOCUMENT_TITLE.test(clean(heading.textContent)));
      if (title) return { text: clean(title.textContent), parent: title };
    }
    return undefined;
  }

  /** @param {Element} element @param {Element} area @returns {{text: string, parent?: Element}} */
  function labelOf(element, area) {
    if (element.matches(SAP_TRIGGER)) {
      const title = byIds(element)[0];
      if (title) return { text: clean(title.textContent).replace(/^[*✱]\s*/, ''), parent: title };
    }
    if (/\/ApplicationMethods\/?$/i.test(location.pathname) && document.querySelectorAll('input[type=file]').length === 1 &&
        /from device/i.test(document.body.innerText) && /without resume/i.test(document.body.innerText)) return { text: 'Resume from device' };
    if (document.querySelectorAll('input[type=file]').length === 1 && [...document.querySelectorAll('button, a, [role=button]')].some((way) =>
      visible(way) && /^use my r[eé]sum[eé]$/i.test(clean(way.textContent)))) return { text: 'Resume' };
    const explicit = element.closest('[data-field-path="resume"],[data-testid="resume-upload"],[data-automation-id="resumeUpload"]');
    if (explicit && explicit.querySelectorAll('input[type=file]').length === 1)
      return { text: 'Resume', parent: explicit };
    // Jobvite builds the same popup for every upload, and only its paste box says which one it is.
    const pasted = /^type or paste your (.{1,60}?) here$/i.exec(clean(element.closest('.jv-add-attachment')?.querySelector('label[for^="jv-paste"]')?.textContent));
    if (pasted) return { text: pasted[1] };
    const heading = [...area.querySelectorAll('h2,h3,h4,legend,[role=heading],label,button,[role=button]')].find((node) =>
      visible(node) && DOCUMENT_TITLE.test(clean(node.textContent)));
    if (heading) return { text: clean(heading.textContent), parent: heading };
    const plainly = (/** @type {{text: string, parent?: Element}} */ found) => (/^attachments?:?\s*[*✱]?$/i.test(found.text) ? (sectionTitle(area) ?? found) : found);
    const group = element.closest('fieldset, [role=group][aria-labelledby]');
    const labels = /** @type {HTMLInputElement} */ (element).labels ?? [];
    const named = [
      ...(group && area.contains(group) ? [...byIds(group), group.querySelector('legend')] : []),
      ...(area.matches('.sapUiFup') ? byIds(area) : []),
      ...byIds(element),
      ...labels,
    ];
    for (const candidate of named) {
      const piece = firstMeaningful(candidate);
      if (piece) return plainly(piece);
    }
    const spoken = [element.getAttribute('aria-label'), element.getAttribute('label'), inputOf(element)?.getAttribute('aria-label')].map(clean).find(meaningful) ?? '';
    if (meaningful(spoken)) return { text: spoken };
    const inside = firstMeaningful(area);
    if (inside && !DROP_WORDS.test(inside.text)) return plainly(inside);
    /** @type {Element | null} */
    let beside = area;
    for (let step = 0; beside && step < 3; step++, beside = beside.parentElement) {
      for (let before = beside.previousElementSibling; before; before = before.previousElementSibling) {
        if (before.matches('input, select, textarea, button') || before.querySelector('input[type=file]') || hasOtherFields(before)) break;
        const piece = firstMeaningful(before);
        if (piece) return piece;
      }
    }
    const name = ownName(element);
    if (/^(?:btn forceResume|rec easyresume file)$/i.test(name)) return { text: 'Resume' };
    return inside ?? { text: meaningful(name) ? name : 'File upload' };
  }

  /** @param {Element} element @param {Element} area @param {{text: string, parent?: Element}} label */
  function isRequired(element, area, { text, parent }) {
    if (inputOf(element)?.required || element.hasAttribute('required') || REQUIRED_MARK.test(text)) return true;
    if (element.getAttribute('aria-required') === 'true' || area.querySelector('[aria-required=true]')) return true;
    if ([...area.querySelectorAll('label,legend,[role=heading],p,span')].some((node) =>
      visible(node) && /^(?:upload (?:a )?file(?:\s*\([^)]*\))?|add (?:resume|résumé|cv))\s*[*✱]$/i.test(clean(node.textContent)))) return true;
    if (!parent) return false;
    const around = parent.matches('label, legend, h1, h2, h3, h4') ? parent : (parent.parentElement ?? parent);
    return (
      [...parent.children, ...(parent.nextElementSibling ? [parent.nextElementSibling] : [])].some((mark) => /^\(?(\*|✱|required)\)?$/i.test(clean(mark.textContent))) ||
      [parent, around].some((place) => /[*✱]/.test(getComputedStyle(place, '::after').content))
    );
  }

  /** @param {Element} area */
  const shownFiles = (area) => {
    const texts = allTexts(area);
    // SAP may clear its hidden file input and show the filename only in the visual control.
    if (area.matches('.sapUiFup')) {
      for (const input of area.querySelectorAll('.sapUiFupVisual input')) {
        if (input instanceof HTMLInputElement && visible(input)) texts.push(input.value);
      }
    }
    return [...new Set(texts.filter((text) => FILE_NAME.test(text)))];
  };

  /** Whether this is the file's name with its end cut off, such as "Ada_Lovelace_...pdf". @param {string} shown @param {string} name */
  const isCut = (shown, name) => {
    const [, start, ending] = /^(.{4,}?)\s*(?:\.\.|…)\.?(\w+)$/.exec(shown) ?? [];
    return Boolean(start) && name.startsWith(start) && name.toLowerCase().endsWith(`.${ending.toLowerCase()}`);
  };

  /** Uploads whose input the page took away once it had the file. @type {Map<string, {element: Element, areas: Element[], entry: any}>} */
  const accepted = new Map();

  /** What each label was before a name was added to tell it from another. @type {Map<string, string>} */
  const plainLabels = new Map();

  /** The part of the page still there after a redraw. @param {Element[]} areas */
  const stillThere = (areas) => areas.find((area) => area.isConnected);

  form.sections.uploads = () => {
    const triggers = [...document.querySelectorAll(SAP_TRIGGER)].filter((e) =>
      visible(e) && !inChat(e) && /upload|resume|résumé|cover letter|attach|document/i.test(sapName(e)));
    const linked = new Set(/** @type {Element[]} */ (triggers.map(sapInput).filter(Boolean)));
    const inputs = [...document.querySelectorAll('*')].filter((element) => inputOf(element) && !linked.has(element) && !inChat(element) && !form.isJobSearch(element));
    // A custom upload may expose the very same native input through its wrapper.
    const nested = new Set(inputs.filter((element) => !isFileInput(element)).map(inputOf));
    for (const input of nested) if (input && inputs.includes(input)) inputs.splice(inputs.indexOf(input), 1);
    inputs.push(...triggers);
    matchDropzones();
    const detached = [...dropzones.values(), ...(isDropping() ? [] : document.querySelectorAll(DETACHED))];
    for (const input of detached) if (inputs.includes(input)) inputs.splice(inputs.indexOf(input), 1);
    const around = inputs.filter((element) => !isFileInput(element));
    // A nested drop target and the adjacent file input are one upload when
    // the enclosing upload widget owns exactly one native input.
    const nativeZone = (/** @type {Element} */ zone) => {
      const widget = zone.closest('[class*=upload i],[class*=attachment i],[data-automation-id*=upload i]');
      return widget && widget.querySelectorAll('input[type=file]').length === 1 &&
        inputs.some((input) => widget.contains(input));
    };
    const places = [...inputs, ...(document.body ? zones(document.body) : []).filter((zone) => !inChat(zone) && !nativeZone(zone) && !around.some((element) => zone.contains(element) || element.contains(zone)))];
    const entries = places.filter((element) => {
      const widget = element.closest('[class*=upload i],[class*=attachment i],[data-testid*=upload i],[data-field-path=resume]');
      if (widget && widget.querySelectorAll('input[type=file]').length === 2 &&
          element.matches('input[type=file]:not([name]),input[type=file][name=""],input[type=file][name*=remote_url]') &&
          !visible(element) && !inputOf(element)?.files?.length && !element.matches('[required],[aria-label],[aria-labelledby]')) {
        const local = widget.querySelector('input[type=file][name]:not([name=""]):not([name*=remote_url])');
        if (local && inputs.includes(local) && /resume|résumé|cover.?letter|cv\b/i.test(clean(widget.textContent) + ' ' + ownName(local))) return false;
      }
      // Ashby renders a separate unnamed drop input beside the named résumé input.
      if (!element.matches('input[type=file]:not([name]), input[type=file][name=""]') || visible(element) ||
          inputOf(element)?.files?.length || element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby')) return true;
      const group = element.closest('fieldset, [role=group], [class*=upload i], [class*=attachment i]');
      if (!group || group.querySelectorAll('input[type=file]').length !== 2) return true;
      const named = group.querySelector('input[type=file][name="systemfield_resume" i],input[type=file][name="systemfield.resume" i]');
      return !named || !inputs.includes(named) || !/^resume\b/i.test(clean(group.textContent));
    }).map((element) => {
      const area = areaOf(element);
      const label = labelOf(element, area);
      const files = shownFiles(area);
      return {
        element,
        entry: {
          id: idOf(element),
          label: clean(label.text.replace(REQUIRED_MARK, '')),
          required: isRequired(element, area, label) || (element.matches(SAP_TRIGGER) && Boolean(element.closest('.requiredFieldWrapper'))),
          accepts: inputOf(element)?.accept || undefined,
          file: inputOf(element)?.files?.[0]?.name ?? files[0] ?? null,
          // Workday takes every document in one place.
          ...(files.length > 1 && { files }),
        },
      };
    });
    for (const [id, { element, areas, entry }] of accepted) {
      const area = stillThere(areas);
      const matching = entries.filter((other) => other.entry.file === entry.file &&
        (other.element === element || (area && area.contains(other.element))));
      if (matching.length === 1) {
        // Its neighbours need the plain label too, to be told apart again below.
        matching[0].entry.label = plainLabels.get(entry.label) ?? entry.label;
        matching[0].entry.required ||= entry.required;
      }
      if (element.isConnected) continue;
      const replaced = matching.length > 0;
      if (area && !replaced && allText(area).includes(entry.file)) entries.push({ element: area, entry });
      else accepted.delete(id);
    }
    // Two uploads can share a label such as "Attachment"; the field's own name tells them apart.
    for (const label of new Set(entries.map(({ entry }) => entry.label))) {
      const same = entries.filter((other) => other.entry.label === label);
      if (same.length < 2) continue;
      const names = same.map(({ element }) => ownName(element) || 'no name');
      const unique = new Set(names).size === same.length;
      same.forEach((item, index) => {
        item.entry = { ...item.entry, label: `${label} (${unique ? names[index] : index + 1})` };
        plainLabels.set(item.entry.label, label);
      });
    }
    return entries
      .sort((a, b) => (a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      .map(({ entry }) => entry);
  };

  /** @type {Uint8Array<ArrayBuffer>[]} */
  let parts = [];

  form.startFile = (/** @type {string} */ id) => {
    parts = [];
    return Boolean(elementOf(id));
  };

  form.addToFile = (/** @type {string} */ chunk) => {
    parts.push(Uint8Array.from(atob(chunk), (character) => character.charCodeAt(0)));
  };

  /** Whether an input's `accept` list allows this file. @param {string} accept @param {File} file */
  function allows(accept, file) {
    const kinds = accept.toLowerCase().split(',').map((kind) => kind.trim()).filter(Boolean);
    const name = file.name.toLowerCase();
    return (
      !kinds.length ||
      kinds.some((kind) =>
        kind.startsWith('.') ? name.endsWith(kind) : kind.endsWith('/*') ? file.type.startsWith(kind.slice(0, -1)) : kind === file.type || kind === '*',
      )
    );
  }

  const FAILED = /n['’]t\b|\b(not|cannot|unsuccessful(ly)?|fail(ed|ure)?|unable|errors?|invalid)\b/i;

  /** @param {Element} area */
  const errorsIn = (area) =>
    [...area.querySelectorAll('[role=alert], [class*=error i], [class*=invalid i]')]
      .filter((element) => visible(element) && !element.querySelector('input, button'))
      .map((element) => clean(element.textContent))
      // Alerts also announce progress.
      .filter((message) => message && !BUSY_WORDS.test(message) && (!/\bsuccess/i.test(message) || FAILED.test(message)));

  const drop = (/** @type {Element} */ target, /** @type {DataTransfer} */ dataTransfer) => {
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer }));
    }
  };

  /** @param {string} id @param {string} name @param {string} type @param {boolean} [beside] whether files already there have to stay */
  form.attachFile = async (id, name, type, beside = false) => {
    const element = elementOf(id);
    if (!element) return undefined;
    const file = new File(parts, name, { type });
    parts = [];

    const sap = element.matches(SAP_TRIGGER);
    let input = inputOf(element);
    if (sap) {
      input = sapInput(element);
      if (!input && element instanceof HTMLElement && visible(element) && element.getAttribute('aria-disabled') !== 'true') {
        element.click();
        const deadline = Date.now() + 3000;
        while (!(input = sapInput(element)) && Date.now() < deadline) await sleep(80);
      }
      if (!input) return { status: 'not_confirmed', message: 'Could not find Upload from Device for this attachment.' };
    }
    if (input?.disabled) return { status: 'rejected', message: 'This upload is turned off on the page right now.' };
    if (input && !allows(input.accept, file)) {
      return { status: 'rejected', message: `This upload only takes ${input.accept}. The file is ${name}.` };
    }

    const entry = form.sections.uploads().find((/** @type {any} */ upload) => upload.id === id);
    // Choosing a file again replaces the last one, unless the page takes several and has already put that one away.
    if (beside && entry?.file && entry.file !== name && (!input?.multiple || input.files?.length)) {
      return { status: 'rejected', message: `This upload already holds ${entry.file} and has room for only one file. Look for another upload.` };
    }
    const area = areaOf(element);
    const areas = [area];
    for (let parent = area.parentElement; parent && parent !== document.body && areas.length < 4; parent = parent.parentElement) areas.push(parent);
    const oldErrors = errorsIn(area);
    const transfer = new DataTransfer();
    transfer.items.add(file);

    const holds = () => input?.isConnected && input.files?.[0]?.name === name;
    const look = () => {
      const place = stillThere(areas);
      const text = place ? allText(place) : '';
      return {
        shows: text.includes(name) || Boolean(place && shownFiles(place).some((shown) => shown === name || isCut(shown, name))),
        busy: BUSY_WORDS.test(text),
        error: place && errorsIn(place).find((message) => !oldErrors.includes(message)),
      };
    };
    const outcome = async (/** @type {number} */ limitMs) => {
      const deadline = Date.now() + limitMs;
      for (;;) {
        // The site's answer to a file can take a while, and a page that moves may be waiting for it.
        await settle(400, 3000, false, true);
        const { shows, busy, error } = look();
        if (!busy && error) return { status: 'rejected', message: `The page said: ${error}` };
        if (!busy && (shows || (!sap && holds()))) return { status: 'attached', file: name, shows };
        if (Date.now() > deadline && !busy) return undefined;
        if (Date.now() > deadline + ACCEPT_WAIT_MS) return undefined;
        await sleep(200);
      }
    };

    let result;
    if (input) {
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      result = await outcome(4000);
    }
    const dropsToo = !sap && (!input || DROP_WORDS.test(allText(area)));
    if (dropsToo && (!result || (result.status === 'attached' && !result.shows))) {
      drop(element, transfer);
      result = (await outcome(4000)) ?? result;
    }
    if (!result) {
      return { status: 'not_confirmed', message: "The page doesn't show the file. Read the form again, and ask the Applicant to attach it if it's still missing." };
    }
    if (result.status === 'attached' && !result.shows && /\/ApplicationMethods\/?$/i.test(location.pathname)) {
      return { status: 'not_confirmed', message: 'The file was selected, but the application method page has not confirmed it. Check the next step for the résumé.' };
    }
    if (result.status === 'attached') accepted.set(id, { element, areas, entry: { ...entry, file: name } });
    return { status: result.status, message: result.message, file: result.file };
  };

  form.fillers.push({
    matches: (/** @type {Element} */ element) => Boolean(inputOf(element)),
    fill: async () => ({ status: 'not_understood', message: 'This is an upload. Use attach_resume to add the résumé, attach_cover_letter for a letter you wrote, or attach_document for any other saved document.' }),
  });
})();
