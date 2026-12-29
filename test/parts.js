/**
 * Lets a long test file run as several parts at once. `npm test` starts the file once for each
 * part, with a browser of its own, and every start runs only its share. Started by itself, the
 * file runs all of its tests.
 *
 * A test can't count on an earlier one having run, unless both are in the same `group`, which
 * always stays together. What has to hold for everything a browser did is checked with
 * `testEveryPart`, at the end of the file.
 */
import { test as nodeTest } from 'node:test';

const [part, parts] = (process.argv.find((value) => /^--part=\d+\/\d+$/.test(value))?.slice('--part='.length) ?? '1/1').split('/').map(Number);
let count = 0;
/** The part each group went to. @type {Map<string, number>} */
const groups = new Map();

/**
 * Like Node's own, with a `group` among its options.
 * @typedef {() => any} Run
 * @param {string} name @param {Run | {group?: string, timeout?: number}} options @param {Run} [run]
 */
export function test(name, options, run) {
  const [{ group, ...rest }, work] = typeof options === 'function' ? [/** @type {{group?: string}} */ ({}), options] : [options, run];
  const mine = (group !== undefined ? groups.get(group) : undefined) ?? count++ % parts;
  if (group !== undefined) groups.set(group, mine);
  if (mine === part - 1) void nodeTest(name, rest, work);
}

/** @param {string} name @param {Run} run */
export const testEveryPart = (name, run) => void nodeTest(parts > 1 ? `${name} (part ${part} of ${parts})` : name, run);
