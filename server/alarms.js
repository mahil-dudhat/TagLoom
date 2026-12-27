// Alarm states after ISA-18.2: normal, active, acknowledged, cleared but not acknowledged,
// shelved, suppressed by design and out of service.
const { EventEmitter } = require("events");
const KINDS = ["hihi", "hi", "lo", "lolo", "on", "off", "bad", "lost"];

class Alarms extends EventEmitter {
  constructor(saved = {}) { super(); this.defs = []; this.state = new Map(Object.entries(saved)); this.outside = new Map(); this.timer = setInterval(() => this.check(), 1000); }
  close() { clearInterval(this.timer); }
  set(project, value, lost) { // value(tagId) and lost(sourceId) say how things are now
    this.value = value; this.lost = lost; this.defs = project?.alarms || []; const ids = new Set(this.defs.map(d => d.id)); for (const id of this.state.keys()) if (!ids.has(id)) this.state.delete(id);
    this.byTag = new Map(); for (const d of this.defs) for (const t of [d.tag, d.suppressTag]) if (t) { if (!this.byTag.has(t)) this.byTag.set(t, new Set()); this.byTag.get(t).add(d); }
    this.dirty = true; this.check();
  }
  of(id) { let s = this.state.get(id); if (!s) this.state.set(id, s = { on: false, unacked: false }); return s; }
  tell(d, s, event, who, extra) { this.dirty = true; this.emit("event", { at: Date.now(), alarm: d.id, tag: d.tag, source: d.source, message: d.message, priority: d.priority, event, ...(s.value !== undefined && { value: s.value }), ...(who && { who }), ...extra }); }
  // Is the condition true? undefined means it cannot be known, so nothing changes.
  test(d, s) {
    if (d.kind === "lost") return this.lost(d.source);
    const x = this.value(d.tag); if (!x) return undefined; if (d.kind === "bad") return x.q === "bad" ? x.e !== "Waiting for data" || undefined : x.q === "good" ? false : undefined;
    if (x.q === "bad" || x.q === "none" || x.v === null) return undefined; const v = Number(x.v), gap = s.on ? d.deadband || 0 : 0; s.value = x.v;
    return { hihi: () => v > d.limit - gap, hi: () => v > d.limit - gap, lo: () => v < d.limit + gap, lolo: () => v < d.limit + gap, on: () => !!x.v, off: () => !x.v }[d.kind]?.();
  }
  look(d) {
    const s = this.of(d.id), now = Date.now(), yes = this.test(d, s);
    const sup = d.suppressTag ? this.value(d.suppressTag) : null, hush = !!sup && sup.q === "good" && !!sup.v;
    if (hush !== !!s.suppressed) { s.suppressed = hush; this.tell(d, s, hush ? "suppressed" : "suppression ended"); if (hush) this.quiet(s); }
    if (s.shelved && s.shelved.until <= now) { delete s.shelved; this.tell(d, s, "shelving ended"); }
    const silent = s.suppressed || s.shelved || s.out;
    if (yes === undefined) { s.since = 0; return; }
    if (yes && !s.on) { if (d.delay > 0) { s.since ||= now; if (now - s.since < d.delay * 1000) return; } s.since = 0; s.on = true; s.at = now; if (!silent) { s.unacked = true; s.shown = true; this.tell(d, s, "active"); } }
    else if (yes && !silent && !s.shown) { s.at = now; s.unacked = true; s.shown = true; this.tell(d, s, "active"); } // it was hidden while active
    else if (!yes) { s.since = 0; if (s.on) { s.on = false; s.cleared = now; if (s.shown) this.tell(d, s, "cleared"); s.shown = false; } }
  }
  quiet(s) { s.unacked = false; s.shown = false; }
  update(changed) { const todo = new Set(); for (const t of Object.keys(changed)) for (const d of this.byTag?.get(t) || []) todo.add(d); for (const d of todo) this.look(d); this.send(); }
  check() { for (const d of this.defs) this.look(d); this.send(); }
  send() { if (this.dirty) { this.dirty = false; this.emit("changed", this.list()); } }
  list() {
    const out = [];
    for (const d of this.defs) {
      const s = this.of(d.id), state = s.out ? "out" : s.shelved ? "shelved" : s.suppressed ? "suppressed" : s.on && s.shown ? (s.unacked ? "new" : "acked") : s.unacked ? "gone" : null; if (!state) continue;
      out.push({ id: d.id, tag: d.tag, source: d.source, message: d.message, action: d.action, screen: d.screen, priority: d.priority, sound: d.sound, kind: d.kind, limit: d.limit, value: s.value, at: s.at, state, ...(s.shelved && { until: s.shelved.until, by: s.shelved.by, reason: s.shelved.reason }), ...(s.out && { by: s.out.by }), active: s.on });
    }
    return [...out, ...this.outside.values()];
  }
  act(id, what, who, extra = {}) {
    const d = this.defs.find(x => x.id === id); if (!d) throw new Error("That alarm is not in the project."); const s = this.of(id);
    if (what === "ack") { if (!s.unacked) return; s.unacked = false; this.tell(d, s, "acknowledged", who); }
    else if (what === "shelve") { const min = Math.min(1440, Math.max(1, Number(extra.minutes) || 30)); if (s.shelved || s.out) throw new Error("That alarm is already quiet."); s.shelved = { until: Date.now() + min * 60000, by: who, reason: String(extra.reason || "").slice(0, 200) }; this.quiet(s); this.tell(d, s, "shelved", who, { minutes: min, reason: s.shelved.reason }); }
    else if (what === "unshelve") { if (!s.shelved) return; delete s.shelved; this.tell(d, s, "unshelved", who); this.look(d); }
    else if (what === "out") { if (s.out) return; delete s.shelved; s.out = { by: who }; this.quiet(s); this.tell(d, s, "out of service", who); }
    else if (what === "in") { if (!s.out) return; delete s.out; this.tell(d, s, "back in service", who); this.look(d); }
    else throw new Error("That cannot be done to an alarm.");
    this.send();
  }
  // Alarms the control system raises itself. It owns their state, this only shows it.
  external(key, a) {
    const old = this.outside.get(key); if (a) this.outside.set(key, a); else this.outside.delete(key); if (!a && !old) return; const x = a || old;
    if (!a || !old || old.state !== a.state) this.emit("event", { at: Date.now(), alarm: x.id, source: x.source, message: x.message, priority: x.priority, event: !a ? "cleared" : { new: "active", acked: "acknowledged", gone: "cleared" }[a.state], from: "control system" });
    this.dirty = true; this.send();
  }
  dropSource(id) { for (const [k, a] of this.outside) if (a.source === id) { this.outside.delete(k); this.dirty = true; } this.send(); }
}
module.exports = { Alarms, KINDS };
