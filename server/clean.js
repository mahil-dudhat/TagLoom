// Everything that comes in from a browser or a file passes through here before it is kept.
const crypto = require("crypto"), { KINDS } = require("./alarms");
const uid = () => crypto.randomBytes(6).toString("hex");
const str = (v, n = 200) => typeof v === "string" ? v.slice(0, n) : "";
const num = v => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v))) ? null : Number(v);
const id = v => typeof v === "string" && /^\w{1,40}$/.test(v) ? v : "";
// A tag id, or in a faceplate a name with a placeholder, such as ~{unit}.Run
const ref = v => id(v) || (typeof v === "string" && /^~[^\u0000-\u001f]{1,150}$/.test(v) ? v : "");
const one = (v, list, other = list[0]) => list.includes(v) ? v : other;
const color = (v, other) => /^#[0-9a-f]{6}$/i.test(v) ? v : other;
const whole = (v, lo, hi) => { v = num(v); return v !== null && Number.isInteger(v) && v >= lo && v <= hi ? v : null; };
const EFFECTS = ["fill", "outline", "hide", "show", "blink", "turn", "right", "down"];

function element(e) {
  if (!e || !/^[a-z0-9]{1,30}$/i.test(e.type) || !id(e.id)) return null;
  const out = { id: e.id, type: e.type }, n = v => Math.min(1e5, Math.max(-1e5, Number(v) || 0));
  if (Array.isArray(e.pts)) {
    out.pts = e.pts.slice(0, 500).filter(Array.isArray).map(q => [n(q[0]), n(q[1])]); if (out.pts.length < 2) return null;
    for (const end of ["from", "to"]) if (e[end] && id(e[end].id)) out[end] = { id: e[end].id, port: Math.max(0, Math.trunc(n(e[end].port))) };
  } else Object.assign(out, { x: n(e.x), y: n(e.y), w: Math.max(1, n(e.w)), h: Math.max(1, n(e.h)), rot: n(e.rot) });
  if (e.locked === true) out.locked = true;
  if (id(e.group)) out.group = e.group;
  if (e.bind && typeof e.bind === "object") { const b = Object.entries(e.bind).filter(([k, v]) => /^\w{1,20}$/.test(k) && ref(v)).slice(0, 80); if (b.length) out.bind = Object.fromEntries(b); }
  if (Array.isArray(e.rules) && e.rules.length) out.rules = e.rules.slice(0, 12).filter(r => r && typeof r === "object").map(r => ({ tag: ref(r.tag), op: one(r.op, ["on", "off", "eq", "gt", "lt"]), value: num(r.value), then: one(r.then, EFFECTS), color: color(r.color, "#FFFFFF") }));
  out.props = props(e.props); return out;
}
function props(p) {
  const out = {};
  for (const [k, v] of Object.entries(p && typeof p === "object" ? p : {}).slice(0, 60)) if (/^\w{1,40}$/.test(k) && k !== "__proto__" && (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.length <= (k === "src" ? 4e6 : 2000)))) out[k] = v;
  return out;
}
function component(c) {
  if (!c || !id(c.id) || typeof c.svg !== "string" || c.svg.length > 1e6) return null;
  return { id: c.id, name: str(c.name, 80) || "Component", w: Math.max(4, num(c.w) || 100), h: Math.max(4, num(c.h) || 100), svg: c.svg,
    parts: (Array.isArray(c.parts) ? c.parts : []).slice(0, 60).map(p => ({ part: whole(p?.part, 0, 1e5) ?? 0, do: one(p?.do, ["fill", "color", "show", "hide", "spin", "turn", "right", "down", "text", "blink", "darken"]), tag: str(p?.tag, 120), on: color(p?.on, "#FFFFFF"), off: color(p?.off, "#7F8C93"), amount: num(p?.amount) })) };
}
function source(s) { return s && typeof s.nodeId === "string" && typeof s.connectionId === "string" ? { connectionId: str(s.connectionId, 40), nodeId: str(s.nodeId, 1000), nsUri: s.nsUri ? str(String(s.nsUri), 500) : undefined, dataType: str(s.dataType, 30), path: str(s.path, 400) } : null; }

function project(p) {
  if (!p || !Array.isArray(p.screens) || !p.screens.length || !Array.isArray(p.tags)) throw new Error("That is not a TagLoom project.");
  const names = new Set(), levels = ["operator", "supervisor", "engineer", "manager"];
  const tags = p.tags.slice(0, 50000).map(t => {
    const name = str(t.name).trim(); if (!name) throw new Error("Every tag needs a name."); if (/[{}]/.test(name)) throw new Error("Tag names cannot contain braces.");
    if (names.has(name.toLowerCase())) throw new Error(`Two tags are called ${name}.`); names.add(name.toLowerCase());
    const calc = str(t.calc, 2000).trim();
    return { id: id(t.id) || uid(), name, description: str(t.description), unit: str(t.unit, 30), min: num(t.min), max: num(t.max), rawMin: num(t.rawMin), rawMax: num(t.rawMax), bit: whole(t.bit, 0, 31), index: whole(t.index, 0, 31), log: t.log !== false,
      writeLevel: calc ? "" : one(t.writeLevel, levels, ""), states: Array.isArray(t.states) ? t.states.slice(0, 200).filter(x => x && Number.isFinite(x.value)).map(x => ({ value: x.value, name: str(x.name, 60) })) : [], ...(calc && { calc }), source: calc ? null : source(t.source) };
  });
  const screens = p.screens.slice(0, 1000).map(s => ({ id: id(s.id) || uid(), name: str(s.name) || "Screen", width: num(s.width) || 1280, height: num(s.height) || 720, background: color(s.background, "#D3D6D8"), level: whole(s.level, 1, 4) || 2, ...(s.popup === true && { popup: true }), ...(s.faceplate === true && { faceplate: true, for: (Array.isArray(s.for) ? s.for : []).filter(t => /^[\w:]{1,60}$/.test(t)).slice(0, 60) }), ...(id(s.base) && s.base !== s.id && { base: s.base }), elements: Array.isArray(s.elements) ? s.elements.slice(0, 5000).map(element).filter(Boolean) : [] }));
  const known = new Set(tags.map(t => t.id));
  return {
    name: str(p.name, 80) || "Untitled", home: screens.some(s => s.id === p.home && !s.faceplate) ? p.home : (screens.find(s => !s.faceplate) || screens[0]).id, screens, tags,
    components: (Array.isArray(p.components) ? p.components : []).slice(0, 500).map(component).filter(Boolean),
    alarms: (Array.isArray(p.alarms) ? p.alarms : []).slice(0, 20000).filter(a => a && (a.kind === "lost" ? id(a.source) : known.has(a.tag))).map(a => ({ id: id(a.id) || uid(), kind: one(a.kind, KINDS, "hi"), ...(a.kind === "lost" ? { source: a.source } : { tag: a.tag }), limit: num(a.limit), priority: whole(a.priority, 1, 3) || 3, deadband: Math.max(0, num(a.deadband) || 0), delay: Math.min(3600, Math.max(0, num(a.delay) || 0)), message: str(a.message), action: str(a.action, 500), screen: id(a.screen), suppressTag: known.has(a.suppressTag) ? a.suppressTag : "", sound: a.sound !== false }))
  };
}
function connection(b, cid) {
  const endpointUrl = str(b.endpointUrl, 400).trim();
  if (!/^opc\.tcp:\/\/[^\s/]+/i.test(endpointUrl)) throw new Error("The address should look like opc.tcp://192.168.1.10:4840");
  const mode = one(b.securityMode, ["None", "Sign", "SignAndEncrypt"]), policy = mode === "None" ? "None" : str(b.securityPolicy, 60);
  if (mode !== "None" && (!policy || policy === "None")) throw new Error("Choose a security policy to go with that mode.");
  return { id: cid, name: str(b.name).trim() || endpointUrl, endpointUrl, securityMode: mode, securityPolicy: policy, userName: str(b.userName), publishingInterval: Math.min(10000, Math.max(100, num(b.publishingInterval) || 500)), ...(b.alarms === true && { alarms: true }) };
}
module.exports = { project, component, connection, uid, str, num };
