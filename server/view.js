// The tags of one project (the draft or the deployed one) and what they are worth right now.
// Sources deliver raw values. This turns them into tag values: scaling, bits, list items, formulas.
const { parse } = require("./calc");
const KEEP = 1200;
const WAITING = { v: null, q: "bad", t: null, e: "Waiting for data" }, NONE = { v: null, q: "none", t: null, e: "No source" };
const keyOf = s => `${s.connectionId}|${s.nsUri || ""}|${s.nsUri ? s.nodeId.replace(/^ns=\d+;/, "") : s.nodeId}`;
const scaled = t => t.rawMin !== null && t.rawMax !== null && t.min !== null && t.max !== null && t.rawMax !== t.rawMin;

function derive(t, raw) {
  if (!raw) return WAITING; let v = raw.v; if (raw.q === "bad" || v === null) return raw;
  if (t.index !== null) { if (typeof v !== "string") return { ...raw, v: null, q: "bad", e: "This point is not a list" }; v = v.split(", ")[t.index]; if (v === undefined) return { ...raw, v: null, q: "bad", e: "The list is shorter than that" }; if (v !== "" && Number.isFinite(Number(v))) v = Number(v); }
  if (t.bit !== null) { if (!Number.isInteger(v)) return { ...raw, v: null, q: "bad", e: "This point has no bits" }; v = Math.floor((v < 0 ? v + 2 ** 32 : v) / 2 ** t.bit) % 2 === 1; }
  if (typeof v === "number" && scaled(t)) v = t.min + (v - t.rawMin) / (t.rawMax - t.rawMin) * (t.max - t.min);
  return v === raw.v ? raw : { ...raw, v };
}
// The value to send for what someone asked for.
function unscale(t, v) {
  if (t.calc) throw new Error(`${t.name} is calculated, so it cannot be set.`);
  if (t.bit !== null || t.index !== null) throw new Error(`${t.name} is part of a shared word or list, so it is view only.`);
  if (!scaled(t) || typeof v === "boolean" || !Number.isFinite(Number(v)) || v === "") return v;
  const raw = t.rawMin + (Number(v) - t.min) / (t.max - t.min) * (t.rawMax - t.rawMin); return /Int|Byte/.test(t.source.dataType) ? Math.round(raw) : raw;
}

class View {
  constructor(raw) { this.raw = raw; this.values = new Map(); this.recent = new Map(); this.byKey = new Map(); this.tags = new Map(); this.calcs = []; }
  set(project) {
    this.project = project; this.byKey = new Map(); this.tags = new Map((project?.tags || []).map(t => [t.id, t])); this.calcs = [];
    const names = new Map(), compiled = new Map();
    for (const t of this.tags.values()) {
      names.set(t.name.toLowerCase(), t.id);
      if (t.calc) { try { compiled.set(t.id, parse(t.calc)); } catch (e) { compiled.set(t.id, { tags: [], error: e.message }); } }
      else if (t.source) { const k = keyOf(t.source); if (!this.byKey.has(k)) this.byKey.set(k, []); this.byKey.get(k).push(t); }
    }
    this.names = names; const done = new Set(), busy = new Set(); // formulas in the order they depend on each other
    const visit = id => { if (done.has(id) || !compiled.has(id)) return true; if (busy.has(id)) return false; busy.add(id); const c = compiled.get(id); for (const n of c.tags) if (names.has(n) && !visit(names.get(n))) c.error = "The formula refers back to itself"; busy.delete(id); done.add(id); this.calcs.push({ id, ...c }); return !c.error || !/itself/.test(c.error); };
    for (const id of compiled.keys()) visit(id);
    for (const m of [this.values, this.recent]) for (const id of m.keys()) if (!this.tags.has(id)) m.delete(id);
    return this.update(null);
  }
  // keys: the raw values that changed, or null for all. Returns the tags whose value changed.
  update(keys) {
    const changed = {}, now = Date.now(), all = keys === null;
    const put = (id, x) => { const old = this.values.get(id); if (old && old.v === x.v && old.q === x.q && old.e === x.e) return; this.values.set(id, x); changed[id] = x; this.remember(id, x, now); };
    for (const k of all ? this.byKey.keys() : keys) for (const t of this.byKey.get(k) || []) put(t.id, derive(t, this.raw.get(k)));
    if (all) for (const t of this.tags.values()) if (!t.source && !t.calc) put(t.id, NONE);
    for (const c of this.calcs) {
      const need = c.tags.map(n => this.names.get(n)); if (!all && !need.some(id => id in changed)) continue;
      let x;
      if (c.error) x = { v: null, q: "bad", t: now, e: c.error };
      else if (need.includes(undefined)) x = { v: null, q: "bad", t: now, e: `There is no tag called ${c.tags[need.indexOf(undefined)]}` };
      else { const from = need.map(id => this.values.get(id)); if (from.some(f => !f || f.v === null || f.q === "bad" || f.q === "none")) x = { v: null, q: "bad", t: now, e: "A tag it is calculated from is bad" }; else { const v = c.run(n => { const y = this.values.get(this.names.get(n)).v; return y; }); x = typeof v === "number" && !Number.isFinite(v) ? { v: null, q: "bad", t: now, e: "The formula has no answer, such as a division by zero" } : { v, q: from.some(f => f.q !== "good") ? "uncertain" : "good", t: now }; } }
      put(c.id, x);
    }
    return changed;
  }
  remember(id, x, now) {
    const v = x.q === "good" && (typeof x.v === "number" || typeof x.v === "boolean") ? Number(x.v) : null; let h = this.recent.get(id); if (!h) this.recent.set(id, h = []);
    const last = h[h.length - 1]; if (last && v !== null && last[1] !== null && now - last[0] < 400) return; if (last && last[1] === null && v === null) return;
    if (last && last[1] !== null && v !== null && v !== last[1] && now - last[0] > 1500) h.push([now - 1, last[1]]); // it held until now, so draw a step
    h.push([now, v]); if (h.length > KEEP) h.splice(0, h.length - KEEP);
  }
  snapshot() { return Object.fromEntries([...this.tags.keys()].map(id => [id, this.values.get(id) || WAITING])); }
}
module.exports = { View, keyOf, unscale };
