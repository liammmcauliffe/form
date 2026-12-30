/**
 * Workday's searchable question with groups: opening it shows the groups, choosing one shows
 * what's inside in the same popup, and Enter searches everything. Each option changes one
 * thing that real sites may do differently.
 *
 * @typedef {object} Prompt
 * @property {Record<string, string[]>} [tree] a group with nothing in it is a choice by itself
 * @property {number} [openMs] how long the popup takes to appear
 * @property {number} [groupMs] how long a group takes to open
 * @property {number} [searchMs] how long a search takes
 * @property {'old' | 'empty' | 'gone'} [waiting] what the popup shows while it searches
 * @property {'message' | 'blank' | 'groups'} [nothing] what it shows when nothing is found
 * @property {boolean} [auto] whether a search that finds one chooses it
 * @property {number} [late] how long after showing a search's results the page chooses the first, even if the popup was closed
 * @property {boolean} [stays] whether the popup stays open until Escape or a press elsewhere
 * @property {number} [rows] how many rows are on the page at once
 * @property {boolean} [sizes] whether each row says its place and how many there are
 * @property {'any' | 'same' | 'none' | 'first'} [searches] whether a search takes any case, only the same case, does nothing, or chooses the first of several
 * @property {number} [fetchMs] rows come from the server, 20 at a time, asked for 15 rows ahead. Until then they're empty
 * @property {number} [addMs] how long the page takes to add 50 more rows at the end, once that's near
 * @property {number} [drawMs] how long after a scroll the rows are drawn
 * @property {number} [wordsMs] how long after that a row still has the words of the one it replaces
 * @property {number} [off] the place of a row that can't be chosen
 * @property {boolean} [typing] whether its box can be typed in
 * @property {boolean} [boxes] whether each choice has a radio button, and only the inner part of a row can be pressed
 * @property {boolean} [several] whether it takes several answers
 * @property {boolean} [points] whether the box's aria-controls names the answers so far
 * @property {string[]} [chosen]
 */

const SOURCES = {
  'Job Board': ['Indeed', 'LinkedIn Jobs', 'Glassdoor', 'Other'],
  'Social Media': ['Facebook', 'Instagram', 'LinkedIn', 'Other'],
  'Employee Referral': ['Employee Referral', 'Former Employee'],
  'Career Fair': [],
};

/** Runs in the page. @param {Required<Prompt>} setup */
function run(setup) {
  const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
  const { tree } = setup;
  const top = Object.keys(tree);
  const leaves = top.flatMap((name) => (tree[name].length ? tree[name] : [name]));
  const ROW = 30;
  /** @type {string[]} */
  let chosen = [];
  let turn = 0;
  const later = (/** @type {number} */ ms, /** @type {() => void} */ work) => {
    const mine = ++turn;
    const go = () => { if (mine === turn) work(); };
    if (ms) setTimeout(go, ms); else go();
  };
  const close = () => { turn++; $('popup').innerHTML = ''; $('source').value = ''; };
  const draw = () => {
    $('chosen').innerHTML = chosen.map((text) => `<li role="presentation" data-automation-id="menuItem"><div role="option" tabindex="-1" data-automation-id="selectedItem" aria-label="${text}, press delete to clear value."><div data-automation-id="DELETE_charm" role="presentation"><span>x</span></div><p data-automation-id="promptOption">${text}</p></div></li>`).join('');
    [...$('chosen').querySelectorAll('[data-automation-id=DELETE_charm]')].forEach((button, index) => {
      button.onclick = () => { chosen.splice(index, 1); draw(); };
    });
  };
  const choose = (/** @type {string} */ text) => {
    /** @type {any} */ (window).picked.push(text);
    chosen = setup.several ? [...new Set([...chosen, text])] : [text];
    draw();
    close();
  };
  /** What the server has sent so far. The page keeps it when the popup closes. @type {Map<string, Set<number>>} */
  const sent = new Map();
  /** @type {Map<string, number>} */
  const added = new Map();
  const show = (/** @type {string[]} */ names, /** @type {boolean} */ groups) => {
    const key = names.join();
    const had = sent.get(key) ?? new Set([0]);
    sent.set(key, had);
    const count = () => (setup.addMs ? Math.min(names.length, added.get(key) ?? 50) : names.length);
    const fetch = (/** @type {number} */ page) => {
      if (page * 20 < names.length && !had.has(-page - 1) && !had.has(page)) {
        had.add(-page - 1);
        setTimeout(() => { had.add(page); if (list.isConnected) paint(); }, setup.fetchMs);
      }
    };
    let adding = false;
    const height = setup.rows ? `height:${setup.rows * ROW}px;overflow:auto` : '';
    $('popup').innerHTML = `<div data-automation-widget="wd-popup"><div role="listbox" data-automation-id="activeListContainer" style="${height}"><div style="position:relative;height:${count() * ROW}px"></div></div></div>`;
    const list = $('popup').querySelector('[role=listbox]');
    const paint = () => {
      const first = setup.rows ? Math.floor(list.scrollTop / ROW) : 0;
      const last = setup.rows ? Math.min(count(), first + setup.rows + 1) : names.length;
      if (setup.fetchMs) for (let page = Math.floor(first / 20); page <= (last + 15) / 20; page++) fetch(page);
      if (setup.addMs && !adding && last + 5 >= count() && count() < names.length) {
        adding = true;
        setTimeout(() => {
          added.set(key, count() + 50);
          adding = false;
          list.firstChild.style.height = `${count() * ROW}px`;
          if (list.isConnected) paint();
        }, setup.addMs);
      }
      const old = [...list.querySelectorAll('[data-automation-id=promptOption]')].map((node) => node.textContent);
      list.firstChild.innerHTML = names.slice(first, last).map((name, index) => {
        const text = setup.fetchMs && !had.has(Math.floor((first + index) / 20)) ? '' : name;
        const group = groups && tree[text]?.length;
        return `<div role="option" data-automation-id="menuItem" ${setup.off === first + index + 1 ? 'aria-disabled="true"' : ''} ${setup.sizes ? `aria-setsize="${names.length}" aria-posinset="${first + index + 1}"` : ''} style="position:absolute;height:${ROW}px;width:300px;top:${(first + index) * ROW}px"><div class="part" data-automation-id="${group ? 'promptGroup' : 'promptLeafNode'}">${setup.boxes && !group ? `<input type="radio" name="pick">` : ''}<div data-automation-id="promptOption">${text}</div></div></div>`;
      }).join('');
      for (const row of list.querySelectorAll('[role=option]')) {
        const text = row.querySelector('[data-automation-id=promptOption]').textContent;
        (setup.boxes ? row.querySelector('.part') : row).onclick = () => {
          if (groups && tree[text]?.length) later(setup.groupMs, () => show(tree[text], false));
          else {
            /** @type {any} */ (window).chosenGroup = Object.keys(tree).find((key) => tree[key] === names);
            choose(text);
          }
        };
      }
      if (setup.wordsMs) {
        [...list.querySelectorAll('[data-automation-id=promptOption]')].forEach((node, index) => {
          const now = node.textContent;
          node.textContent = old[index] ?? now;
          setTimeout(() => { node.textContent = now; }, setup.wordsMs);
        });
      }
    };
    list.onscroll = () => {
      /** @type {any} */ (window).scrolls++;
      if (setup.drawMs) setTimeout(paint, setup.drawMs); else paint();
    };
    paint();
  };
  const nothing = () => {
    if (setup.nothing === 'groups') show(top, true);
    else $('popup').innerHTML = `<div data-automation-widget="wd-popup"><div role="listbox" style="height:30px">${setup.nothing === 'message' ? 'No Items.' : ''}</div></div>`;
  };
  /** @type {any} */ (window).picked = [];
  /** @type {any} */ (window).scrolls = 0;
  $('source').onclick = () => { if (!$('popup').innerHTML) later(setup.openMs, () => show(top, true)); };
  $('source').onkeydown = (/** @type {KeyboardEvent} */ event) => {
    if (event.key === 'Escape') close();
    if (event.key !== 'Enter' || setup.searches === 'none') return;
    const as = (/** @type {string} */ text) => (setup.searches === 'same' ? text : text.toLowerCase());
    const query = as($('source').value);
    if (setup.waiting === 'gone') $('popup').innerHTML = '';
    if (setup.waiting === 'empty') $('popup').innerHTML = '<div role="listbox" style="height:30px"></div>';
    later(setup.searchMs, () => {
      const found = leaves.filter((text) => as(text).includes(query));
      if (setup.auto && found.length === 1) choose(found[0]);
      else if (found.length) {
        show(found, false);
        if (setup.searches === 'first') setTimeout(() => choose(found[0]), 150);
        if (setup.late) setTimeout(() => choose(found[0]), setup.late);
      }
      else nothing();
    });
  };
  if (setup.stays) {
    document.addEventListener('mousedown', (event) => {
      const at = /** @type {Element} */ (event.target);
      if (!at.closest('#popup, #box')) close();
    });
  } else $('source').onblur = () => setTimeout(close, 20);
  chosen = [...setup.chosen];
  draw();
}

/** @param {Prompt} [changes] */
export function promptPage(changes = {}) {
  const setup = {
    tree: SOURCES, openMs: 0, groupMs: 0, searchMs: 0, waiting: 'old', nothing: 'message', auto: true, late: 0, stays: false,
    rows: 0, sizes: true, typing: true, off: 0, fetchMs: 0, addMs: 0, drawMs: 0, wordsMs: 0, searches: 'any', boxes: false, several: false, points: false, chosen: [], ...changes,
  };
  return `<!doctype html><meta charset="utf-8"><title>Apply</title><h2>My Information</h2>
<div data-automation-id="formField-source"><label for="source"><span>How Did You Hear About Us?<abbr aria-hidden="true">*</abbr></span></label>
<div tabindex="-1" data-automation-id="multiSelectContainer" id="box" data-uxi-widget-type="multiselect"><div data-automation-id="multiselectInputContainer">
<div><input id="source" placeholder="Search" aria-required="true" autocomplete="off" data-uxi-widget-type="selectinput"${setup.typing ? '' : ' readonly'}${setup.points ? ' aria-controls="chosen"' : ''}></div>
<div><ul role="listbox" data-automation-id="selectedItemList" aria-label="items selected" id="chosen" style="min-height:10px"></ul></div></div></div></div>
<div><label for="name">First Name</label><input id="name"></div>
<div id="popup"></div><button type="button">Save and Continue</button>
<script>(${run})(${JSON.stringify(setup)})</script>`;
}
