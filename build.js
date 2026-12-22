// One update run: read the feed, send ntfy alerts, write the site into dist/.
import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';
import { indexSquad, squadIds, events, form, norm, startMs, teamIds, withFixtures } from './lib.js';

const { CRICKET_API_KEY, NTFY_PREFIX = '', API_BASE = 'https://api.cricapi.com/v1', NTFY_BASE = 'https://ntfy.sh',
  STATE_FILE = 'state.json', FIXTURES_FILE = 'fixtures.json', SEED_FILE = 'form_seed.json', OUT = 'dist', DAILY_LIMIT = '100' } = process.env;
if (!CRICKET_API_KEY) throw new Error('Set the CRICKET_API_KEY secret');

const squad = JSON.parse(await readFile('squad.json'));
const idx = indexSquad(squad);
const fixtures = JSON.parse(await readFile(FIXTURES_FILE));
let state = { matches: {}, squads: {}, seen: {}, form: {}, day: '', hits: 0, currentAt: 0, listedAt: 0, updatedAt: 0 };
try { state = { ...state, ...JSON.parse(await readFile(STATE_FILE)) }; } catch (e) { if (e.code !== 'ENOENT') throw e; }

const now = Date.now();
const today = new Date(now).toISOString().slice(0, 10);
if (state.day !== today) { state.day = today; state.hits = 0; }
const limit = Number(DAILY_LIMIT);
// release the budget through the day (UTC) so the evening is not left with nothing
const allowed = Math.min(limit, Math.ceil(limit * (now % 864e5) / 864e5) + 25);
// squads and scorecards cost 10 credits each on the free plan
const cost = path => /^match_(squad|scorecard)$/.test(path) ? 10 : 1;
let blocked = false;

async function api(path, params = {}) {
  if (blocked || state.hits + cost(path) > allowed) return null;
  state.hits += cost(path);
  const url = `${API_BASE}/${path}?` + new URLSearchParams({ apikey: CRICKET_API_KEY, offset: 0, ...params });
  try {
    const body = await (await fetch(url, { signal: AbortSignal.timeout(15000) })).json();
    if (body.status !== 'success') throw new Error(body.reason ?? 'request failed');
    if (body.info?.hitsToday) state.hits = Math.max(state.hits, body.info.hitsToday);
    return body.data;
  } catch (e) { console.error(path, e.message); if (/limit|block/i.test(e.message)) blocked = true; return null; }
}
const merge = list => { for (const m of list ?? []) state.matches[m.id] = { ...state.matches[m.id], ...m }; };

if (now - state.currentAt >= 45 * 60e3) { const d = await api('currentMatches'); if (d) { merge(d); state.currentAt = now; } }
// the feed returns 25 fixtures a page; refetch once if an older version read only two pages
if (state.listVersion !== 2 || now - state.listedAt >= 24 * 3600e3) {
  const pages = [];
  for (let offset = 0; offset < 150; offset += 25) pages.push(await api('matches', { offset }));
  pages.forEach(merge);
  if (pages[0]) { state.listedAt = now; state.listVersion = 2; }
}

const isLive = m => m.matchStarted && !m.matchEnded;
// squads: live matches first, then the soonest; a few per run
const need = Object.values(state.matches)
  .filter(m => m.hasSquad && (isLive(m) || (startMs(m) > now && startMs(m) - now < 36 * 3600e3)) && !state.squads[m.id]?.ids.length && now - (state.squads[m.id]?.at ?? 0) > 12 * 3600e3)
  .sort((a, b) => isLive(b) - isLive(a) || startMs(a) - startMs(b));
for (const m of need.slice(0, 1)) {
  const d = await api('match_squad', { id: m.id });
  if (d) state.squads[m.id] = { at: now, ids: squadIds(d, idx) };
}
const all = withFixtures(Object.values(state.matches), fixtures, now);
// a published squad is used when there is one, otherwise the player's usual team
for (const m of all) m.players = state.squads[m.id]?.ids.length ? state.squads[m.id].ids : teamIds(m, squad);
const mine = all.filter(m => m.players.length);

// scorecards: the live match checked longest ago, two per run
const cards = {};
const due = mine.filter(m => isLive(m) || (m.matchEnded && m.cardAt && !m.final)).sort((a, b) => (a.cardAt ?? 0) - (b.cardAt ?? 0));
// finished matches that were never seen live, newest first; give up after two tries
const missed = mine.filter(m => m.matchEnded && !m.cardAt && !m.id.startsWith('seed-') && (m.cardTries ?? 0) < 2)
  .sort((a, b) => startMs(b) - startMs(a));
// one live scorecard, or else one missed one while at least 20 credits stay free for scores
const next = due[0] ?? (state.hits + 30 <= allowed ? missed[0] : undefined);
for (const m of next ? [next] : []) {
  const before = state.hits;
  const d = await api('match_scorecard', { id: m.id });
  if (state.hits > before && !blocked && !m.cardAt) m.cardTries = (m.cardTries ?? 0) + 1;
  if (!d) continue;
  cards[m.id] = d; m.cardAt = now; if (m.matchEnded) m.final = true;
  form(d, m, idx, state.form);
}

async function notify(a) {
  console.log('alert', squad[a.player].name, '|', a.body);
  if (!NTFY_PREFIX) return;
  for (const topic of [`${NTFY_PREFIX}-p${a.player}`, `${NTFY_PREFIX}-all`]) {
    try {
      const r = await fetch(NTFY_BASE, { method: 'POST', signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ topic, title: `${squad[a.player].name}: ${a.title}`, message: a.body }) });
      if (!r.ok) console.error('ntfy', r.status);
    } catch (e) { console.error('ntfy', e.message); }
  }
}
for (const m of mine) for (const a of events(m, cards[m.id], idx, state.seen, now)) await notify(a);

for (const [id, m] of Object.entries(state.matches)) if (now - startMs(m) > 21 * 864e5) { delete state.matches[id]; delete state.squads[id]; }
for (const [k, t] of Object.entries(state.seen)) if (now - t > 21 * 864e5) delete state.seen[k];
state.updatedAt = now;
await writeFile(STATE_FILE, JSON.stringify(state));
await mkdir(OUT, { recursive: true });
await cp('site', OUT, { recursive: true });
// hand-checked innings fill in until the feed has one from the same day or later
const shown = structuredClone(state.form);
for (const f of JSON.parse(await readFile(SEED_FILE))) {
  const id = idx.get(norm(f.name)), at = Date.parse(f.date + 'T00:00:00Z');
  if (id === undefined || shown[id]?.some(x => x.at >= at)) continue;
  (shown[id] ??= []).unshift({ kind: f.kind, line: f.line, match: f.match, at });
}
await writeFile(`${OUT}/data.json`, JSON.stringify({
  squad, form: shown, updatedAt: state.updatedAt, topic: NTFY_PREFIX,
  matches: mine.map(({ id, name, matchType, status, venue, dateTimeGMT, matchStarted, matchEnded, score, players }) =>
    ({ id, name, matchType, status, venue, dateTimeGMT, matchStarted, matchEnded, score, players })),
}));
console.log(`form: ${Object.keys(state.form).length} players, ${Object.keys(cards).length} scorecards read this run`);
console.log(`done: ${mine.length} matches, ${state.hits}/${limit} hits today`);
