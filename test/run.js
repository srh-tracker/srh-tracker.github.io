// Runs build.js against a fake feed and fake ntfy: node test/run.js
import http from 'node:http';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { teamIds, withFixtures } from '../lib.js';

const when = new Date(Date.now() + 864e5).toISOString().slice(0, 19);
const f = { teams: ['Jammu & Kashmir', 'Saurashtra'], dateTimeGMT: when, hours: 8 };
assert.deepEqual(teamIds(f, [{ id: 1, teams: ['Saurashtra'] }, { id: 2, teams: ['India'] }]), [1]);
assert.equal(withFixtures([], [f], Date.now()).length, 1);
assert.equal(withFixtures([{ teams: ['Saurashtra', 'Jammu and Kashmir'], dateTimeGMT: when }], [f], Date.now()).length, 1, 'feed match replaces the backup');
const run = promisify(execFile);

const m = { id: 'x', name: 'A v B', matchType: 't20', venue: 'MCG', status: 'Live', dateTimeGMT: new Date().toISOString().slice(0, 19), matchStarted: true, matchEnded: false, hasSquad: true };
const posted = [];
const fake = http.createServer(async (req, res) => {
  if (req.method === 'POST') { let s = ''; for await (const c of req) s += c; posted.push(JSON.parse(s)); return res.end('{}'); }
  const data = { currentMatches: [m], matches: [], match_squad: [{ players: [{ name: 'Pat Cummins' }] }],
    match_scorecard: { scorecard: [{ bowling: [{ bowler: { name: 'Pat Cummins' }, o: 2.3, r: 9, w: 1 }] }] } }[req.url.split('?')[0].slice(1)];
  res.end(JSON.stringify({ status: 'success', data }));
}).listen(4600);
const dir = await mkdtemp(tmpdir() + '/srh-');
await writeFile(dir + '/fixtures.json', '[]');
const env = { ...process.env, CRICKET_API_KEY: 'secret-test-key', NTFY_PREFIX: 'srh-test', DAILY_LIMIT: '1000', API_BASE: 'http://localhost:4600', NTFY_BASE: 'http://localhost:4600', STATE_FILE: dir + '/state.json', OUT: dir + '/dist', FIXTURES_FILE: dir + '/fixtures.json', SEED_FILE: dir + '/fixtures.json' };
try {
  await run('node', ['build.js'], { env });
  const data = JSON.parse(await readFile(dir + '/dist/data.json'));
  assert.equal(data.matches.length, 1);
  assert.equal(posted.length, 2);
  await run('node', ['build.js'], { env });
  assert.equal(posted.length, 2, 'no repeat alerts');
  for (const f of ['/state.json', '/dist/data.json']) assert.ok(!(await readFile(dir + f, 'utf8')).includes('secret-test-key'));
  console.log('all tests passed');
  if (process.env.SHOT) {
    const { chromium } = (await import(process.env.SHOT)).default;
    const files = http.createServer(async (req, res) => {
      const n = req.url.split('?')[0].replace('/repo/', '') || 'index.html';
      try { res.setHeader('content-type', n.endsWith('.html') ? 'text/html' : 'application/json'); res.end(await readFile(`${dir}/dist/${n}`)); } catch { res.statusCode = 404; res.end(); }
    }).listen(4601);
    const b = await chromium.launch(), p = await b.newPage(), errors = [];
    p.on('pageerror', e => errors.push(e.message));
    for (const h of ['home', 'players', 'index', 'matches', 'player-14', 'following']) { await p.goto('http://localhost:4601/repo/#' + h); await p.reload(); await p.waitForSelector('#app h1'); }
    await p.waitForSelector('text=srh-test-all');
    assert.deepEqual(errors, []); console.log('pages render'); await b.close(); files.close();
  }
} finally { fake.close(); }
