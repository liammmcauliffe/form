/** The careful edits Form makes to ChatGPT's settings file. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addServer, readServer, removeServer } from '../src/install/settings.js';

const entry = { command: '/opt/homebrew/bin/node', args: ['/Users/ada/form/src/mcp/server.js'] };
const block = `[mcp_servers.form]
command = "/opt/homebrew/bin/node"
args = ["/Users/ada/form/src/mcp/server.js"]
tool_timeout_sec = 180
`;

test('an empty file gets just the entry, and removing it leaves the file empty', () => {
  assert.equal(addServer('', entry), block);
  assert.equal(removeServer(block), '');
});

test('everything already in the file stays exactly as it was', () => {
  const before = `# my settings
model   =  'gpt'   # keep the odd spacing

[mcp_servers.other]
command = "x"
args = [
  "a", # ] not the end
  "[mcp_servers.form]",
]

[projects."/Users/ada/a.b"]
note = """
[mcp_servers.form]
command = "not real"
"""
`;
  const after = addServer(before, entry);
  assert.equal(after, `${before}\n${block}`);
  assert.equal(removeServer(after), before);
  assert.equal(readServer(before), null);
});

test('a missing final newline does not glue two lines together', () => {
  assert.equal(addServer('model = "gpt"', entry), `model = "gpt"\n\n${block}`);
});

test('an existing entry is corrected in place and keeps choices made in ChatGPT', () => {
  const before = `[ mcp_servers . "form" ] # added earlier
enabled = false
command = '/old/node' # old
args = [
  "/old/server.js",
]
tool_timeout_sec = 300

[mcp_servers.form.tools.fill_form]
approval_mode = "approve"

[other]
a = 1
`;
  const after = addServer(before, entry);
  assert.equal(
    after,
    `[ mcp_servers . "form" ] # added earlier
enabled = false
command = "/opt/homebrew/bin/node" # old
args = ["/Users/ada/form/src/mcp/server.js"]
tool_timeout_sec = 300

[mcp_servers.form.tools.fill_form]
approval_mode = "approve"

[other]
a = 1
`,
  );
  assert.equal(addServer(after, entry), after);
  assert.deepEqual(readServer(after), {
    command: '/opt/homebrew/bin/node',
    args: ['/Users/ada/form/src/mcp/server.js'],
    enabled: false,
  });
  assert.equal(removeServer(after), '[other]\na = 1\n');
});

test('keys missing from an existing entry are added to it', () => {
  assert.equal(
    addServer('[mcp_servers.form]\nenabled = true\n[other]\na = 1\n', entry),
    `${block}enabled = true\n[other]\na = 1\n`,
  );
  assert.equal(addServer('[mcp_servers.form]', entry), block);
});

test('removing the entry works when its parts are scattered between other tables', () => {
  const text = `[a]
x = 1

[mcp_servers.form]
command = "n"
args = []

# about b
[b]
y = 2

[mcp_servers.form.env]
K = "v"

[mcp_servers.former]
command = "keep"
`;
  assert.equal(removeServer(text), `[a]
x = 1

# about b
[b]
y = 2

[mcp_servers.former]
command = "keep"
`);
});

test('unusual paths survive being written and read back', () => {
  const odd = { command: '/a "b"/no\\de', args: ["/it's/ünï/src/mcp/server.js"] };
  assert.deepEqual(readServer(addServer('', odd)), { ...odd, enabled: true });
});

test('settings written another way are refused, not damaged', () => {
  for (const text of [
    'mcp_servers = { form = { command = "x" } }\n',
    'mcp_servers = {}\n',
    'mcp_servers.form.command = "x"\n',
    '[mcp_servers]\nform = { command = "x" }\n',
    '[mcp_servers]\n"form".command = "x"\n',
  ]) {
    assert.throws(() => addServer(text, entry), { code: 'settings_unusual' }, text);
    assert.throws(() => readServer(text), { code: 'settings_unusual' }, text);
  }
});

test('a broken settings file is refused and the line is named', () => {
  for (const text of ['a = 1\nb = "open\n', 'a = 1\nb = [1,\n', 'a = 1\n[oops\n', 'a = 1\njust words\n', 'a = 1\nb = """x\n']) {
    assert.throws(() => addServer(text, entry), { code: 'settings_broken', message: /line 2/ }, text);
  }
});
