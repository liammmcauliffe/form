/**
 * Copies how a page is built, for a problem report: its questions, buttons and layout. What anyone
 * typed or chose, scripts, pictures and addresses' private parts are left out here. The host
 * then takes out anything Form knows about the Applicant that the page repeated in its text.
 */
(() => {
  const form = globalThis.__form;
  if (form.copyPage) return;

  const LEFT_OUT = new Set(['SCRIPT', 'NOSCRIPT', 'STYLE', 'LINK', 'META', 'BASE', 'TEMPLATE', 'OBJECT', 'EMBED', 'VIDEO', 'AUDIO', 'CANVAS', 'SVG', 'PICTURE', 'SOURCE']);
  const EMPTY = new Set(['AREA', 'BR', 'COL', 'HR', 'IMG', 'INPUT', 'WBR']);
  /** Only words of the site's own. A typed answer is a value too, so everything else goes. */
  const OWN_VALUE = 'input[type=radio], input[type=checkbox], input[type=button], input[type=submit], input[type=reset], option, button, li, data';
  const ADDRESSES = new Set(['href', 'src', 'action', 'formaction', 'data-href', 'data-url', 'data-src']);
  const DROPPED = /^(on.*|srcset|srcdoc|nonce|integrity|content|checked|selected|aria-checked|aria-selected|aria-pressed|aria-activedescendant|data-state|data-checked|aria-valuetext|aria-valuenow|data-value|data-selected|style)$/i;
  /** Lists drawn by the page show the chosen answer as plain text. */
  const SHOWS_CHOICE = '[role=combobox], button[aria-haspopup], [class*="singleValue" i], [class*="single-value" i], [class*="multiValue" i], [class*="multi-value" i], [data-automation-id*="selectedItem" i], [data-automation-id=promptOption], output';
  const MOST = 3_000_000;

  const escape = (/** @type {string} */ text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /** @param {Element} element */
  function attributes(element) {
    let text = '';
    for (const { name, value } of element.attributes) {
      if (DROPPED.test(name) || (name === 'value' && !element.matches(OWN_VALUE))) continue;
      // Which choice was made is an answer too.
      let kept = name === 'class' ? value.split(/\s+/).filter((part) => !/(?:^|[-_])(?:selected|checked|active|chosen)$/i.test(part)).join(' ') : value;
      if (ADDRESSES.has(name)) {
        if (!URL.canParse(value, location.href)) continue;
        const { protocol, origin, pathname } = new URL(value, location.href);
        if (!/^https?:$/.test(protocol)) continue;
        kept = origin === location.origin ? pathname : origin + pathname;
      }
      text += ` ${name}="${escape(kept.slice(0, 500))}"`;
    }
    // Styles aren't copied, so what the page hides has to be said.
    if (element instanceof HTMLElement && getComputedStyle(element).display === 'none') text += ' data-form-hidden=""';
    return text;
  }

  form.copyPage = () => {
    let size = 0;
    /** @param {Node} node @returns {string} */
    const copy = (node) => {
      if (size > MOST) return '';
      if (node instanceof Text) {
        const text = escape(node.data.replace(/\s+/g, ' '));
        size += text.length;
        return text;
      }
      if (!(node instanceof Element) || LEFT_OUT.has(node.tagName.toUpperCase())) return '';
      const tag = node.tagName.toLowerCase();
      const start = `<${tag}${attributes(node)}>`;
      size += start.length;
      if (EMPTY.has(node.tagName)) return start;
      if (node instanceof HTMLTextAreaElement || node instanceof HTMLIFrameElement || /** @type {any} */ (node).isContentEditable || node.matches(SHOWS_CHOICE)) return `${start}</${tag}>`;
      const shadow = node instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(node) : null;
      const inside = (/** @type {Node} */ parent) => [...parent.childNodes].map(copy).join('');
      return `${start}${shadow ? `<template shadowrootmode="open">${inside(shadow)}</template>` : ''}${inside(node)}</${tag}>`;
    };
    const { origin, pathname } = location;
    return { url: origin + pathname, title: document.title, html: document.body ? copy(document.body) : '', cut: size > MOST };
  };
})();
