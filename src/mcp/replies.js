/**
 * Keeps replies short, because the Bot has to read and remember every one.
 *
 * A form the Bot asks for (open_application, read_form) lists everything. A form that
 * comes back with another command leaves out long options and help the Bot was already
 * given for that field, unless the field has an error to fix.
 */

/** Anything shorter than this isn't worth leaving out. */
const LONG = 80;
/** How much of a repeated description to keep, so it's still clear which one it is. */
const START = 40;

/** What the Bot was last told about each field, by tab. @type {Map<number, Map<string, {options: string, description?: string}>>} */
const told = new Map();

/** @param {any} item a field, or the result of filling one */
const optionsOf = (item) => (Array.isArray(item.options) ? JSON.stringify([item.options, item.optionsTotal]) : '');

/**
 * @param {any} form
 * @param {any[]} [results] what happened to each answer, when the form comes with that. Without it, everything is listed.
 */
function shortenForm(form, results) {
  const before = results ? told.get(form.tab) : undefined;
  const unmatched = new Set((results ?? []).filter((result) => result.status === 'no_match' && !result.options?.length).map((result) => result.field));
  const offered = new Map((results ?? []).map((result) => [result.field, optionsOf(result)]));
  /** @type {Map<string, {options: string, description?: string}>} */
  const now = new Map();
  /** The first field with each list of options. @type {Map<string, string>} */
  const lists = new Map();
  const descriptions = new Set();

  const fields = form.fields.map((/** @type {any} */ field) => {
    const { options, optionsTotal, description, ...rest } = field;
    const key = optionsOf(field);
    const known = before?.get(field.id);
    // The Bot has to act on this one now, so it gets everything again.
    const isFull = Boolean(before && (field.error || unmatched.has(field.id)));
    now.set(field.id, { options: key, description });

    /** @type {any} */
    let choices = { options, optionsTotal };
    if (key.length > LONG && !isFull) {
      const total = optionsTotal ?? options.length;
      if (known?.options === key || offered.get(field.id) === key) choices = { optionsTotal: total };
      else if (lists.has(key)) choices = { optionsTotal: total, optionsSameAs: lists.get(key) };
    }
    if (!lists.has(key)) lists.set(key, field.id);

    let help = description;
    if (description?.length > LONG) {
      if (!isFull && (known?.description === description || descriptions.has(description))) help = `${description.slice(0, START).trimEnd()}…`;
      descriptions.add(description);
    }
    return { ...rest, ...choices, description: help };
  });
  told.set(form.tab, now);

  const short = { ...form, fields };
  // Most pages have neither of these.
  for (const name of ['login', 'uploads']) if (Array.isArray(short[name]) && !short[name].length) delete short[name];
  return short;
}

/** @param {any} result what a command returned @returns {any} the same, without what the Bot doesn't need */
export function shorten(result) {
  if (Array.isArray(result?.fields)) return shortenForm(result);
  if (!Array.isArray(result?.form?.fields)) return result;
  if (!Array.isArray(result.results)) return { ...result, form: shortenForm(result.form, []) };
  // `before` is the extension's own note of what the field held.
  const results = result.results.map((/** @type {any} */ { before, ...rest }) => rest);
  return { ...result, results, form: shortenForm(result.form, results) };
}
