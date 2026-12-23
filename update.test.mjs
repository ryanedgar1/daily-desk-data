import test from "node:test";
import assert from "node:assert/strict";
import { build, dayEnd, readGame } from "./update.mjs";
const at = s => Date.parse(s) / 1000, quiet = () => {};
const ev = (id, date, home, away, st = "pre", hs, as, detail = "", done = false) => ({ id, date, competitions: [{ status: { type: { state: st, completed: done, shortDetail: detail } }, competitors: [{ homeAway: "home", team: { abbreviation: home }, score: hs }, { homeAway: "away", team: { abbreviation: away }, score: as }] }] });
const world = o => async url => {
  if (url.includes("usage.json")) { if (!o.usage) throw new Error("down"); return o.usage; }
  if (url.includes("/scoreboard")) { if (o.down) throw new Error("down"); return { events: o.board ?? [] }; }
  for (const [k, e] of Object.entries(o.next ?? {})) if (url.endsWith(k)) return { team: { nextEvent: e ? [e] : [] } };
  if (o.down) throw new Error("down"); return { team: { nextEvent: [] } };
};
const usage = (updated, ...days) => ({ updated, days: days.map(([d, t]) => ({ d, t, c: 1 })) });
const NOW = at("2026-12-23T23:00:00Z");
const bulls = ev("1", "2026-12-24T00:30Z", "MIA", "CHI"), bears = ev("2", "2026-12-25T18:00Z", "CHI", "GB"), hawks = ev("3", "2026-12-27T20:00Z", "CHI", "PHI");
const next = { "nba/teams/chi": bulls, "nfl/teams/chi": bears, "nhl/teams/chi": hawks };

test("two soonest games and today's tokens", async () => {
  const { watch } = await build({}, NOW, world({ usage: usage("2026-12-23T22:31:28Z", ["2026-12-22", 5], ["2026-12-23", 6701816]), next }), quiet);
  assert.equal(watch.date, "2026-12-23"); assert.equal(watch.t, 6701816); assert.equal(watch.tAt, at("2026-12-23T22:31:28Z")); assert.equal(watch.end, at("2026-12-24T06:00:00Z"));
  assert.deepEqual(watch.games.map(g => [g.n, g.o, g.h]), [["Bulls", "MIA", 0], ["Bears", "GB", 1]]);
});
test("Chicago's day, not UTC's, and yesterday's tokens are never today's", async () => {
  const u = usage("2026-12-24T05:50:00Z", ["2026-12-23", 9]);
  assert.equal((await build({}, at("2026-12-24T05:59:00Z"), world({ usage: u }), quiet)).watch.t, 9);
  const r = await build({}, at("2026-12-24T06:01:00Z"), world({ usage: u }), quiet); assert.equal(r.watch.date, "2026-12-24"); assert.equal(r.watch.t, null);
  const kept = await build({ tokens: { day: "2026-12-23", t: 9, at: 1 } }, at("2026-12-24T06:01:00Z"), world({}), quiet); assert.equal(kept.watch.t, null);
});
test("clock changes", () => { assert.equal(dayEnd(at("2026-03-08T12:00:00Z")), at("2026-03-09T05:00:00Z")); assert.equal(dayEnd(at("2026-11-01T12:00:00Z")), at("2026-11-02T06:00:00Z")); });
test("live, then final, then gone after 16 hours", async () => {
  const first = await build({}, NOW, world({ usage: usage("2026-12-23T22:31:28Z"), next }), quiet);
  const live = await build(first.state, at("2026-12-24T01:30:00Z"), world({ next, board: [ev("1", "2026-12-24T00:30Z", "MIA", "CHI", "in", "51", "54", "Halftime")] }), quiet);
  assert.deepEqual({ ...live.watch.games[0] }, { n: "Bulls", s: at("2026-12-24T00:30Z"), o: "MIA", h: 0, st: "in", me: 54, op: 51, done: 0, at: at("2026-12-24T01:30:00Z"), p: "Half" });
  const later = { "nba/teams/chi": ev("9", "2026-12-26T01:00Z", "CHI", "NY"), ...{ "nfl/teams/chi": bears } };
  const final = await build(live.state, at("2026-12-24T03:30:00Z"), world({ next: later, board: [ev("1", "2026-12-24T00:30Z", "MIA", "CHI", "post", "108", "112", "Final", true)] }), quiet);
  assert.equal(final.watch.games[0].me, 112); assert.equal(final.watch.games[0].done, 1); assert.equal(final.watch.games[0].at, undefined);
  const still = await build(final.state, at("2026-12-24T14:00:00Z"), world({ next: later }), quiet); assert.equal(still.watch.games[0].me, 112);
  const gone = await build(final.state, at("2026-12-24T17:00:00Z"), world({ next: later }), quiet); assert.deepEqual(gone.watch.games.map(g => g.n), ["Bears", "Bulls"]); assert.equal(gone.watch.games[1].o, "NY");
});
test("everything failing keeps the last good data", async () => {
  const a = await build({}, NOW, world({ usage: usage("2026-12-23T22:31:28Z", ["2026-12-23", 7]), next }), quiet);
  const b = await build(a.state, NOW + 900, world({ down: true }), quiet); assert.deepEqual(b.watch, a.watch);
});
test("an unchanged quarter hour gives identical output", async () => {
  const w = world({ usage: usage("2026-12-23T22:31:28Z", ["2026-12-23", 7]), next }), a = await build({}, NOW, w, quiet), b = await build(a.state, NOW + 900, w, quiet);
  assert.equal(JSON.stringify(a.watch), JSON.stringify(b.watch));
});
test("nothing at all", async () => { const { watch } = await build({}, NOW, world({ down: true }), quiet); assert.equal(watch.t, null); assert.equal(watch.tAt, null); assert.deepEqual(watch.games, []); });
test("period text", () => { const p = (d, st = "in") => readGame(ev("1", "2026-12-24T00:30Z", "CHI", "GB", st, "1", "2", d), "chi", 5).p; assert.equal(p("3:24 - 3rd"), "3rd"); assert.equal(p("Top 7th"), "Top 7th"); assert.equal(p("Postponed", "post"), "Postponed"); });
test("ESPN's next game skipping tonight's", async () => {
  const lal = ev("9", "2027-01-03T01:00Z", "CHI", "LAL"), wrong = { ...next, "nba/teams/chi": lal }, w = world({ next: wrong, board: [bulls] });
  const fresh = await build({}, NOW, w, quiet); assert.equal(fresh.watch.games[0].o, "MIA");
  const early = await build({}, NOW - 2 * 86400, world({ next }), quiet), kept = await build(early.state, NOW - 86400, w, quiet); assert.equal(kept.watch.games[0].o, "MIA");
  const healed = await build({ games: { Bulls: readGame(lal, "chi", NOW) } }, NOW, world({ next }), quiet); assert.equal(healed.watch.games[0].o, "MIA");
});
test("a postponed game gives way to the next one", async () => {
  const a = await build({}, NOW, world({ next }), quiet), off = ev("1", "2026-12-24T00:30Z", "MIA", "CHI", "post", "0", "0", "Postponed");
  const b = await build(a.state, NOW + 900, world({ next: { ...next, "nba/teams/chi": ev("9", "2026-12-26T01:00Z", "CHI", "NY") }, board: [off] }), quiet);
  assert.deepEqual(b.watch.games.map(g => g.o), ["GB", "NY"]);
});
