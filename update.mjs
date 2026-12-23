// Builds public/watch.json for the Daily Desk watch face: today's Claude Code tokens and the next two games.
// Ported from the iPhone widget. No dependencies, no secrets. Files are written only when something changed.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const ZONE = "America/Chicago";
const USAGE = "https://raw.githubusercontent.com/ryanedgar1/claude-usage/main/usage.json";
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/";
export const TEAMS = [["Bulls", "basketball/nba", "chi"], ["Bears", "football/nfl", "chi"], ["Hawks", "hockey/nhl", "chi"], ["Cubs", "baseball/mlb", "chc"], ["Sox", "baseball/mlb", "chw"]];
const RECENT = 16 * 3600;   // a game stays this long after its start
const LIMIT = 2048;

const secs = v => Math.floor(Date.parse(v) / 1000) || null;
const dayIn = (at, zone) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at * 1000));

// The next Chicago midnight. Days there are 23 to 25 hours long, so it is searched for.
export const dayEnd = now => { const d = dayIn(now, ZONE); let at = now - now % 900 + 900; while (dayIn(at, ZONE) === d) at += 900; return at; };

const getJson = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); };

export const readGame = (e, team, now) => {
  const c = e?.competitions?.[0], sides = c?.competitors ?? [], s = c?.status ?? e?.status, start = secs(e?.date);
  const me = sides.find(x => x.team?.abbreviation?.toLowerCase() === team), them = sides.find(x => x !== me);
  if (!me || !them || !start) return null;
  const st = s?.type?.state ?? "pre", num = x => +(x.score?.value ?? x.score ?? 0) || 0;
  const g = { id: String(e.id), s: start, o: String(them.team?.abbreviation ?? "").slice(0, 4), h: me.homeAway === "home" ? 1 : 0, st };
  if (st === "pre") return g;
  return { ...g, me: num(me), op: num(them), done: s?.type?.completed === true ? 1 : 0, at: now,
    p: String(s?.type?.shortDetail ?? "").split(" - ").pop().replace("Halftime", "Half").slice(0, 9) };
};

const isOn = (g, now) => !!g && g.s <= now && now - g.s < RECENT;
const board = async (league, at, get) => (await get(ESPN + league + "/scoreboard?dates=" + dayIn(at, "America/New_York").replace(/\D/g, ""))).events ?? [];
const onBoard = async (g, league, team, now, get) => readGame((await board(league, g.s, get)).find(x => String(x.id) === g.id), team, now);
const isOff = g => g.st === "post" && !g.done;   // postponed or cancelled

// ESPN's "next game" sometimes skips one, so today's scoreboard is asked too.
const gameToday = async (league, team, now, get) => {
  const all = (await board(league, now, get)).map(e => readGame(e, team, now)).filter(g => g && !isOff(g) && g.s > now - RECENT).sort((a, b) => a.s - b.s);
  return all.find(g => !g.done) ?? all.at(-1) ?? null;
};

// A game that has started is asked for its score until it has ended. Else the team's next game.
const gameOf = async (old, [, league, team], now, get) => {
  if (isOn(old, now)) { const g = old.done ? old : await onBoard(old, league, team, now, get) ?? old; if (!isOff(g)) return g; }
  let next = readGame((await get(ESPN + league + "/teams/" + team)).team?.nextEvent?.[0], team, now);
  // A later game replaces an upcoming one only when the scoreboard no longer has that one.
  if (old && old.s > now && !(next?.s <= old.s)) { const g = await onBoard(old, league, team, now, get); if (g && !isOff(g)) next = g; }
  const today = await gameToday(league, team, now, get).catch(() => null);
  if (today && !(next?.s <= today.s)) next = today;
  return isOn(next, now) ? await onBoard(next, league, team, now, get) ?? next : next;
};

// state holds the last good answer for every source, so a failure keeps it.
export const build = async (state, now, get = getJson, log = console.log) => {
  const next = { tokens: state.tokens ?? null, games: { ...state.games } };
  try {
    const j = await get(USAGE), day = dayIn(now, ZONE), at = secs(j?.updated);
    if (!Array.isArray(j?.days) || !at) throw new Error("unexpected shape");
    const row = j.days.find(x => x.d === day);
    next.tokens = { day, t: row ? +row.t || 0 : null, at };
  } catch (e) { log("tokens: " + e.message); }
  await Promise.all(TEAMS.map(async x => {
    try { next.games[x[0]] = await gameOf(next.games[x[0]], x, now, get); } catch (e) { log(x[0] + ": " + e.message); }
  }));
  const day = dayIn(now, ZONE), k = next.tokens;
  const games = TEAMS.map(([n]) => [n, next.games[n]]).filter(([, g]) => g && g.s > now - RECENT).sort((a, b) => a[1].s - b[1].s).slice(0, 2)
    .map(([n, { id, ...g }]) => { if (g.st !== "in") delete g.at; return { n, ...g }; });
  // t is null when today has no entry. end is when this day is over in Chicago.
  const watch = { v: 1, date: day, end: dayEnd(now), t: k?.day === day ? k.t : null, tAt: k?.at ?? null, games };
  const size = Buffer.byteLength(JSON.stringify(watch));
  if (size >= LIMIT) throw new Error("watch.json would be " + size + " bytes");
  next.games = Object.fromEntries(TEAMS.map(([n]) => [n, next.games[n] ?? null]));
  return { state: next, watch };
};

const load = async (f, other) => { try { return JSON.parse(await readFile(f, "utf8")); } catch { return other; } };
const main = async () => {
  const dir = new URL("./", import.meta.url), W = new URL("public/watch.json", dir), S = new URL("state.json", dir);
  const old = await load(W, null), state = await load(S, {});
  const r = await build(state, Math.floor(Date.now() / 1000));
  const text = x => JSON.stringify(x, (k, v) => (k === "at" ? undefined : v));   // fetch times alone are not a change
  const same = JSON.stringify(old) === JSON.stringify(r.watch) && text(state) === text(r.state);
  if (!same) { await mkdir(new URL("public/", dir), { recursive: true }); await writeFile(W, JSON.stringify(r.watch)); await writeFile(S, JSON.stringify(r.state, null, 1) + "\n"); }
  console.log(same ? "no change" : "changed", JSON.stringify(r.watch));
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
