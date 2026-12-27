// Stand-ins for a real connection. They offer the same calls as Connection, so the rest of
// the gateway does not care whether a source is real, simulated or switched off.
const { EventEmitter } = require("events");

const hash = t => { let h = 7; for (const c of t) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const INTEGER = /^(U?Int\d+|S?Byte)$/;

class Simulated extends EventEmitter {
  // Makes up values for the tags mapped to a source. Nothing reaches the controller.
  constructor(config) { super(); this.config = config; this.status = "simulated"; this.error = null; this.wanted = new Map(); this.held = new Map(); this.sent = new Map(); }
  start() { this.emit("status", { id: this.config.id, status: this.status, error: null }); this.timer = setInterval(() => this.tick(), Math.max(500, this.config.publishingInterval || 500)); }
  async stop() { clearInterval(this.timer); }
  want(map) { this.wanted = map; for (const k of this.held.keys()) if (!map.has(k)) this.held.delete(k); this.sent.clear(); this.tick(); }
  value(key, { tag, dataType = "" }) {
    if (this.held.has(key)) return this.held.get(key); // a value someone set stays put
    const t = Date.now() / 1000, seed = hash(key), wave = p => (Math.sin(t * 2 * Math.PI / p + seed % 7) + 1) / 2;
    const lo = tag.min ?? 0, hi = tag.max ?? (tag.min === null ? 100 : lo + 100), number = i => lo + (hi - lo) * (.2 + .6 * wave(60 + (seed + i * 13) % 90));
    if (dataType === "Boolean") return wave(80 + seed % 60) > .25;
    if (dataType === "String" || dataType === "LocalizedText") return "Simulated";
    if (dataType === "DateTime") return new Date(Math.floor(t / 60) * 60000).toISOString();
    if (tag.states?.length) return tag.states[Math.floor(t / 20 + seed) % tag.states.length].value;
    if (dataType.endsWith(" list")) return [0, 1, 2, 3].map(i => number(i).toFixed(1)).join(", ");
    return INTEGER.test(dataType) ? Math.round(number(0)) : Number(number(0).toFixed(2));
  }
  tick() { for (const [key, ref] of this.wanted) { const v = this.value(key, ref); if (this.sent.get(key) === v) continue; this.sent.set(key, v); this.emit("value", key, { v, q: "good", t: Date.now() }); } }
  async write(ref, raw, key) {
    const { tag, dataType = "" } = this.wanted.get(key) || ref, before = this.value(key, { tag, dataType });
    let v = raw;
    if (dataType === "Boolean") { if (![true, false, 0, 1, "true", "false", "0", "1"].includes(raw)) throw new Error("This tag only accepts on or off."); v = [true, 1, "true", "1"].includes(raw); }
    else if (dataType === "String" || dataType === "LocalizedText") v = String(raw);
    else if (dataType.endsWith(" list")) throw new Error("Writing to array tags is not supported.");
    else { v = Number(raw); if (raw === "" || raw === null || typeof raw === "boolean" || !Number.isFinite(v)) throw new Error("Enter a number."); if (INTEGER.test(dataType) && !Number.isInteger(v)) throw new Error("Enter a whole number."); }
    this.held.set(key, v); this.tick(); return { before, simulated: true };
  }
  async acknowledge() { this.no(); }
  no() { throw new Error("This source is being simulated. Turn simulation off to look at the real server."); }
  async browse() { this.no(); } async meta() { this.no(); } async crawl() { this.no(); } async readNow() { this.no(); }
}

class Off extends EventEmitter {
  constructor(config) { super(); this.config = config; this.status = "off"; this.error = null; }
  start() { this.emit("status", { id: this.config.id, status: "off", error: null }); }
  async stop() {}
  want(map) { for (const key of map.keys()) this.emit("value", key, { v: null, q: "bad", t: Date.now(), e: "Simulation is off" }); }
  async acknowledge() { this.no(); }
  no() { throw new Error("The simulated plant is turned off."); }
  async write() { this.no(); } async browse() { this.no(); } async meta() { this.no(); } async crawl() { this.no(); } async readNow() { this.no(); }
}
module.exports = { Simulated, Off };
