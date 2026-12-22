// Pure logic: no network, so it can be tested.
export const norm = s => String(s ?? '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

export function indexSquad(squad) {
  const m = new Map();
  for (const p of squad) for (const n of [p.name, ...p.aliases]) m.set(norm(n), p.id);
  return m;
}
export const startMs = m => Date.parse(String(m.dateTimeGMT).replace(/Z?$/, 'Z'));

export function squadIds(data, idx) {
  const names = (data ?? []).flatMap(t => t.players ?? []).map(p => norm(p.name));
  return [...new Set(names.map(n => idx.get(n)).filter(x => x !== undefined))];
}

// Returns alerts not yet sent. `seen` is a plain object that is updated in place.
export function events(match, card, idx, seen, now) {
  const out = [];
  const title = match.name ?? (match.teams ?? []).join(' v ');
  const emit = (player, key, body) => {
    const k = `${match.id}:${player}:${key}`;
    if (!seen[k]) { seen[k] = now; out.push({ player, title, body }); }
  };
  const t = startMs(match);
  for (const id of match.players ?? []) {
    if (!match.matchStarted && t - now <= 30 * 60e3 && t > now) emit(id, 'soon', 'Starts in under 30 minutes.');
    if (!match.matchEnded && /delay/i.test(match.status ?? '')) emit(id, 'delay', match.status);
  }
  if (!match.matchStarted || match.matchEnded) return out;
  for (const [i, inn] of (card?.scorecard ?? []).entries()) {
    for (const b of inn.batting ?? []) {
      const id = idx.get(norm(b.batsman?.name));
      if (id !== undefined) emit(id, `bat${i}`, `${b.batsman.name} is batting: ${b.r ?? 0} (${b.b ?? 0}).`);
    }
    for (const b of inn.bowling ?? []) {
      const id = idx.get(norm(b.bowler?.name));
      // overs 3.2 means the fourth over is under way
      if (id !== undefined) emit(id, `bowl${i}:${Math.ceil(Number(b.o) || 0)}`, `${b.bowler.name} bowling: ${b.w}/${b.r} from ${b.o} overs.`);
    }
  }
  return out;
}

export function form(card, match, idx, store) {
  for (const [i, inn] of (card?.scorecard ?? []).entries()) {
    const put = (name, kind, line) => {
      const id = idx.get(norm(name));
      if (id === undefined) return;
      const list = (store[id] ??= []);
      const key = `${match.id}:${i}:${kind}`;
      const row = { key, kind, line, match: match.name, at: startMs(match) };
      const at = list.findIndex(x => x.key === key);
      if (at < 0) list.push(row); else list[at] = row;
      list.sort((a, b) => b.at - a.at).splice(20);
    };
    for (const b of inn.batting ?? []) put(b.batsman?.name, 'Batting', `${b.r}(${b.b})`);
    for (const b of inn.bowling ?? []) put(b.bowler?.name, 'Bowling', `${b.w}-${b.r} (${b.o} ov)`);
  }
}

const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
export function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname) && s.endpoint.length < 1000
      && typeof s.keys?.p256dh === 'string' && typeof s.keys?.auth === 'string';
  } catch { return false; }
}

export function teamIds(match, squad) {
  const teams = (match.teams ?? []).map(norm);
  return squad.filter(p => p.teams.some(t => teams.includes(norm(t)))).map(p => p.id);
}

// Hand-checked fixtures fill gaps in the feed; a feed match with the same teams and day wins.
export function withFixtures(matches, fixtures, now) {
  const key = m => (m.teams ?? []).map(t => norm(t.replace('&', 'and'))).sort().join('|');
  const extra = fixtures.filter(f => (f.matchEnded ? now - startMs(f) < 7 * 864e5 : now < startMs(f) + f.hours * 36e5)
    && !matches.some(m => key(m) === key(f) && Math.abs(startMs(m) - startMs(f)) < 18 * 36e5));
  return [...matches, ...extra.map(f => ({ ...f }))];
}
