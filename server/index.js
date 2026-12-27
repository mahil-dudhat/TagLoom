// TagLoom gateway: serves the browser app, stores projects, and is the only
// thing that talks OPC UA. Browsers never reach a controller directly.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), https = require("https"), crypto = require("crypto"), { fork } = require("child_process");
// Installs are sometimes cut short, or antivirus software removes a file. Say so plainly.
try { require("node-opcua"); } catch (e) {
  if (!/MODULE_NOT_FOUND/.test(e.code)) throw e;
  console.error("Some installed packages are missing or incomplete.\nDelete the node_modules folder, run \"npm ci\" in the project folder, then run \"npm start\" again.\n\nDetails: " + e.message.split("\n")[0]);
  process.exit(1);
}
try { require("node-opcua-debug").setWarningLogger(() => {}); } catch { /* only quietens routine notes from the OPC UA library */ }
const express = require("express"), { WebSocketServer } = require("ws"), { OPCUACertificateManager } = require("node-opcua");
const { identity, Connection, discover } = require("./connection"), { Simulated, Off } = require("./simulation"), { View, keyOf, unscale } = require("./view"), { Alarms } = require("./alarms");
const clean = require("./clean"), { uid } = clean, { parse } = require("./calc"), zip = require("./zip");

const ROOT = path.join(__dirname, ".."), PORT = Number(process.env.PORT || 8080), HOST = process.env.HOST || "127.0.0.1", SIM_PORT = Number(process.env.HMI_SIM_PORT || 48400);
const loopback = ["127.0.0.1", "localhost", "::1"].includes(HOST), KEEP_VERSIONS = 5;
// A runtime package is this same program with a project file beside it and the builder switched off.
const packaged = fs.existsSync(path.join(ROOT, "runtime.json")) ? JSON.parse(fs.readFileSync(path.join(ROOT, "runtime.json"), "utf8")) : null;
const DATA = process.env.HMI_DATA || (() => {
  const now = path.join(os.homedir(), packaged ? ".tagloom-runtime" : ".tagloom"), before = path.join(os.homedir(), packaged ? ".hmi-runtime" : ".hmi-graphics-builder"); // the folder used before the product was called TagLoom
  if (fs.existsSync(now) || !fs.existsSync(before)) return now;
  try { fs.renameSync(before, now); console.log(`Your projects and accounts moved to ${now}`); return now; } catch { return before; } // still open somewhere: carry on where it is
})();
if (!loopback && !process.env.HMI_TLS_CERT) console.warn("Warning: passwords and commands will cross the network unencrypted. Set HMI_TLS_CERT and HMI_TLS_KEY.");

fs.mkdirSync(path.join(DATA, "versions"), { recursive: true });
const file = n => path.join(DATA, n);
const load = (n, d) => { try { return JSON.parse(fs.readFileSync(file(n), "utf8")); } catch (e) { if (e.code === "ENOENT") return d; throw new Error(`${file(n)} is damaged: ${e.message}`); } };
const save = (n, o) => { const t = file(n) + ".tmp"; fs.writeFileSync(t, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(t, file(n)); };
const EXAMPLES = path.join(__dirname, "examples"), example = id => JSON.parse(fs.readFileSync(path.join(EXAMPLES, id + ".json"), "utf8"));
const users = require("./users")({ load, save }), rank = u => users.rank(u?.level);
const history = require("./history")(path.join(DATA, "history"), Math.max(1, Number(process.env.HMI_HISTORY_DAYS) || 30));

let live = load("deployed.json", null), versions = load("versions.json", []), connections = load("connections.json", null) || [], secrets = load("secrets.json", {}), settings = load("settings.json", { plant: true });
if (packaged) {
  if (settings.package !== packaged.made) { live = { ...clean.project(packaged.project), version: packaged.version, release: packaged.release, rev: 1, deployedAt: packaged.made }; save("deployed.json", live); for (const c of packaged.connections) if (!connections.some(x => x.id === c.id)) connections.push(c.builtin ? c : { ...clean.connection(c, c.id) }); settings.package = packaged.made; settings.plant = packaged.plant === true; save("settings.json", settings); save("connections.json", connections); }
}
let draft = packaged ? live : (() => { const d = load("draft.json", null); return d ? { ...clean.project(d), rev: d.rev || 1 } : { ...clean.project(example("products-terminal")), rev: 1 }; })();
if (live && !packaged) live = { ...live, ...clean.project(live) };

// ---------- the simulated plant: a real OPC UA server of our own, on or off as needed ----------
const PLANT = { name: "Simulated plant", endpointUrl: `opc.tcp://127.0.0.1:${SIM_PORT}`, securityMode: "None", securityPolicy: "None", userName: "", publishingInterval: 500, builtin: true };
{
  const old = connections.find(c => c.builtin) || connections.find(c => c.id === "sim" && c.endpointUrl === "opc.tcp://127.0.0.1:4840");
  if (old) Object.assign(old, PLANT); else connections.push({ id: connections.some(c => c.id === "sim") ? "plant" : "sim", ...PLANT });
}
let plant = null, plantTimer;
function runPlant() {
  clearTimeout(plantTimer);
  if (!settings.plant) { plant?.kill(); plant = null; return; }
  if (plant) return;
  const p = plant = fork(path.join(ROOT, "simulator", "plant.js"), [], { env: { ...process.env, HMI_DATA: DATA, HMI_SIM_PORT: SIM_PORT }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
  p.on("exit", () => { if (plant === p) { plant = null; plantTimer = setTimeout(runPlant, 5000); } });
}

// ---------- journals ----------
const journal = (name, keep) => {
  const recent = []; try { const f = fs.openSync(file(name), "r"), size = fs.fstatSync(f).size, b = Buffer.alloc(Math.min(size, 2e6)); fs.readSync(f, b, 0, b.length, size - b.length); fs.closeSync(f); for (const l of b.toString().split("\n")) try { if (l) recent.push(JSON.parse(l)); } catch { /* a line cut in half */ } } catch { /* none yet */ }
  recent.splice(0, recent.length - keep); let queue = Promise.resolve();
  return { recent, add(x) { recent.push(x); if (recent.length > keep) recent.shift(); queue = queue.then(async () => { const s = await fs.promises.stat(file(name)).catch(() => null); if (s?.size > 2e7) await fs.promises.rename(file(name), file(name + ".old")); await fs.promises.appendFile(file(name), JSON.stringify(x) + "\n"); }).catch(e => console.error(`${name} could not be saved: ${e.message}`)); }, done: () => queue };
};
const writes = journal("write-log.jsonl", 2000), alarmLog = journal("alarm-log.jsonl", 10000), log = x => writes.add({ at: new Date().toISOString(), ...x });

// ---------- live values ----------
let alarmSaver;
const raw = new Map(), dirty = new Set(), running = new Map(); let cm;
const views = { draft: new View(raw), live: new View(raw) }, alarms = { draft: new Alarms(), live: new Alarms(load("alarm-state.json", {})) };
const isSimulated = t => { const c = connections.find(x => x.id === t.source?.connectionId); return !!(c && (c.simulate || c.builtin)); };
const lost = id => { const c = running.get(id); return !c ? true : c.status === "error" || (c.status === "connecting" && !!c.error) ? true : c.status === "connecting" ? undefined : false; };
alarms.live.on("event", e => alarmLog.add({ ...e, tag: live?.tags.find(t => t.id === e.tag)?.name, source: connections.find(c => c.id === e.source)?.name }));
alarms.live.on("changed", () => { clearTimeout(alarmSaver); alarmSaver = setTimeout(() => save("alarm-state.json", Object.fromEntries(alarms.live.state)), 500); });
for (const scope of ["draft", "live"]) alarms[scope].on("changed", list => { const s = JSON.stringify({ type: "alarms", list }); for (const c of wss.clients) if (c.readyState === 1 && c.ready && c.scope === scope) c.send(s); });

function publish(scope, changed) {
  if (!Object.keys(changed).length) return; const v = views[scope];
  if (scope === "live") for (const [id, x] of Object.entries(changed)) { const t = v.tags.get(id); if (t) history.add(t, x, isSimulated(t)); }
  const s = JSON.stringify({ type: "values", values: changed }); for (const c of wss.clients) if (c.readyState === 1 && c.ready && c.scope === scope) c.send(s);
  alarms[scope].update(changed);
}
function reindex(which = ["draft", "live"]) {
  for (const scope of which) { const p = scope === "draft" ? draft : live; publish(scope, views[scope].set(p)); alarms[scope].set(p, id => views[scope].values.get(id), lost); }
  const wanted = new Map(connections.map(c => [c.id, new Map()]));
  for (const v of Object.values(views)) for (const [k, tags] of v.byKey) { const t = tags[0], w = wanted.get(t.source.connectionId); if (w && !w.has(k)) w.set(k, { ...t.source, tag: t }); }
  for (const [id, m] of wanted) running.get(id)?.want(m);
  const used = new Set([...views.draft.byKey.keys(), ...views.live.byKey.keys()]); for (const k of raw.keys()) if (!used.has(k)) raw.delete(k);
}
function startConnection(cfg) {
  const c = cfg.builtin && !settings.plant ? new Off(cfg) : cfg.simulate ? new Simulated(cfg) : new Connection(cfg, secrets[cfg.id], cm);
  running.set(cfg.id, c);
  const put = (k, v) => { raw.set(k, v); dirty.add(k); };
  c.on("status", s => { broadcast({ type: "source", ...s }); if (s.status !== "connected") for (const a of Object.values(alarms)) a.dropSource(cfg.id); });
  c.on("value", put);
  c.on("allbad", () => { for (const k of raw.keys()) if (k.startsWith(cfg.id + "|")) put(k, { ...raw.get(k), q: "bad", e: "Source not connected" }); });
  c.on("condition", (key, a) => { for (const x of Object.values(alarms)) x.external(`${cfg.id}|${key}`, a && { ...a, id: `ext:${cfg.id}:${key}`, source: cfg.id, outside: true }); });
  c.start();
}
async function stopConnection(id) { const c = running.get(id); running.delete(id); if (c) { c.removeAllListeners(); await c.stop(); } for (const a of Object.values(alarms)) a.dropSource(id); }
// Swap a source between real, simulated and off. Old values must not carry over.
async function restart(cfg) { await stopConnection(cfg.id); for (const k of raw.keys()) if (k.startsWith(cfg.id + "|")) { raw.delete(k); dirty.add(k); } startConnection(cfg); reindex(); broadcast(simulating()); }
const simulating = () => ({ type: "simulation", names: connections.filter(c => c.simulate || (c.builtin && settings.plant && [...draft.tags, ...(live?.tags || [])].some(t => t.source?.connectionId === c.id))).map(c => c.name) });

// ---------- http ----------
const app = express(); app.disable("x-powered-by");
const cookie = req => /(?:^|;\s*)hmi=([a-f0-9]+)/.exec(req.headers.cookie || "")?.[1], isLocal = req => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
// Stops other web pages open in the same browser from driving this gateway.
function sameSite(req) {
  const host = req.headers.host || ""; if (loopback && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return false;
  const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === host; } catch { return false; }
}
app.use((req, res, next) => {
  if (!sameSite(req)) return res.status(403).json({ error: "Request came from another site." });
  res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:" }); next();
});
app.use(express.json({ limit: "60mb" }));
const signedIn = (res, { token, user }) => { res.set("Set-Cookie", `hmi=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${process.env.HMI_TLS_CERT ? "; Secure" : ""}`); res.json(user); };
const fail = (res, e) => { if (!res.headersSent) res.status([401, 403, 409, 429].includes(e.code) ? e.code : 400).json({ error: e.message }); else res.destroy(); };
let settingUp = false;
app.get("/api/me", (req, res) => res.json({ user: users.who(cookie(req)), setup: users.empty(), runtime: !!packaged }));
app.post("/api/setup", async (req, res) => {
  if (!users.empty() || settingUp) return res.status(403).json({ error: "This gateway already has a manager. Sign in instead." });
  if (!isLocal(req)) return res.status(403).json({ error: "Create the first manager on the computer that runs the gateway." });
  settingUp = true;
  try { await users.create(req.body?.name, "manager", req.body?.password); signedIn(res, await users.signIn(req.body.name, req.body.password, "setup")); } catch (e) { fail(res, e); } finally { settingUp = false; }
});
app.post("/api/login", async (req, res) => { try { signedIn(res, await users.signIn(req.body?.name || "", req.body?.password, req.socket.remoteAddress)); } catch (e) { fail(res, e); } });
app.post("/api/logout", (req, res) => { users.signOut(cookie(req)); dropStaleSockets(); res.set("Set-Cookie", "hmi=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"); res.json({ ok: true }); });
app.get("/run", (req, res) => res.sendFile(path.join(ROOT, "public", "index.html")));
app.use(express.static(path.join(ROOT, "public")));
app.use("/api", (req, res, next) => { req.user = users.who(cookie(req)); req.user ? next() : res.status(401).json({ error: "Sign in first." }); });
const atLeast = l => (req, res, next) => rank(req.user) >= users.rank(l) ? next() : res.status(403).json({ error: `This needs the ${l} level or higher.` }), eng = atLeast("engineer"), mgr = atLeast("manager");
const builder = (req, res, next) => packaged ? res.status(403).json({ error: "This is a runtime package. Change the project in the builder and export it again." }) : eng(req, res, next);
const h = fn => async (req, res) => { try { res.json(await fn(req) ?? { ok: true }); } catch (e) { fail(res, e); } };
const conn = id => { const c = running.get(id); if (!c) throw new Error("That source does not exist."); return c; }, byId = id => { const c = connections.find(x => x.id === id); if (!c) throw new Error("That source does not exist."); return c; };
const publicConnection = c => ({ ...c, hasPassword: !!secrets[c.id], status: running.get(c.id)?.status || "stopped", error: running.get(c.id)?.error || null }), note = (req, x) => log({ who: req.user.name, level: req.user.level, from: req.socket.remoteAddress, ...x });

app.get("/api/users", mgr, h(() => users.list()));
app.post("/api/users", mgr, h(async req => { await users.create(req.body.name, req.body.level, req.body.password); note(req, { change: `Added ${req.body.name} as ${req.body.level}` }); return users.list(); }));
app.post("/api/users/change", mgr, h(async req => { await users.change(req.body.name, { level: req.body.level, password: req.body.password }); note(req, { change: req.body.level ? `Made ${req.body.name} ${req.body.level}` : `New password for ${req.body.name}` }); dropStaleSockets(); return users.list(); }));
app.post("/api/users/remove", mgr, h(req => { users.remove(req.body.name); note(req, { change: `Removed ${req.body.name}` }); dropStaleSockets(); return users.list(); }));

app.get("/api/live", h(() => { if (!live) throw new Error("Nothing has been deployed yet."); return live; }));
app.get("/api/sources", h(req => connections.map(c => rank(req.user) >= users.rank("engineer") ? publicConnection(c) : { id: c.id, name: c.name, status: running.get(c.id)?.status || "stopped", simulate: c.simulate, builtin: c.builtin })));
app.get("/api/log", atLeast("supervisor"), h(() => writes.recent.slice(-1000).reverse()));
app.get("/api/alarm-log", h(() => {
  const now = Date.now(), act = alarmLog.recent.filter(e => e.event === "active"), hour = act.filter(e => now - e.at < 3600e3).length, day = act.filter(e => now - e.at < 86400e3), often = new Map(); for (const e of day) often.set(e.message, (often.get(e.message) || 0) + 1);
  return { events: alarmLog.recent.slice(-1000).reverse(), last10: act.filter(e => now - e.at < 600e3).length, hour, day: day.length, often: [...often].sort((a, b) => b[1] - a[1]).slice(0, 5) };
}));
// Trends: recent values from memory, older ones from disk.
const span = req => { const to = Math.min(Number(req.query.to) || Date.now(), Date.now()), from = Math.max(Number(req.query.from) || to - 600e3, to - 366 * 86400e3); if (!(from < to)) throw new Error("The start must be before the end."); return { from, to }; };
app.get("/api/history", h(async req => {
  const scope = req.query.scope === "draft" && rank(req.user) >= users.rank("engineer") ? "draft" : "live", { from, to } = span(req), out = {};
  for (const id of String(req.query.tags || "").split(",").slice(0, 8)) {
    if (!views[scope].tags.has(id)) continue; const near = views[scope].recent.get(id) || [];
    if (scope === "draft" || (near.length && near[0][0] <= from)) { const i = Math.max(0, near.findIndex(p => p[0] >= from) - 1); out[id] = { points: near.slice(near.at(-1)?.[0] < from ? -1 : i).filter(p => p[0] <= to).map(([t, v]) => [Math.max(t, from), v]), simulated: isSimulated(views[scope].tags.get(id)) }; }
    else out[id] = await history.trend(id, from, to);
  }
  return out;
}));
const csv = v => { v = v === null || v === undefined ? "" : String(v); if (/^[=+@\t\r]|^-(?!\d)/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
app.get("/api/history.csv", async (req, res) => {
  try {
    const { from, to } = span(req), tags = String(req.query.tags || "").split(",").slice(0, 8).map(id => views.live.tags.get(id)).filter(Boolean); if (!tags.length) throw new Error("Choose at least one tag.");
    res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="trend.csv"' }); res.write("\ufefftime,tag,value,unit,simulated\r\n");
    for (const t of tags) await history.read(t.id, from, to, ([at, v, s]) => res.write([new Date(at).toISOString(), t.name, v, t.unit, s ? "yes" : "no"].map(csv).join(",") + "\r\n"));
    res.end();
  } catch (e) { fail(res, e); }
});

app.get("/api/project", builder, h(() => ({ project: draft })));
app.put("/api/project", builder, h(req => {
  if (req.body.rev !== draft.rev) throw Object.assign(new Error("Someone else saved this project after you opened it. Reload to get their version."), { code: 409 });
  draft = { ...clean.project(req.body), rev: draft.rev + 1 }; save("draft.json", draft); reindex(["draft"]); broadcast(simulating()); return { rev: draft.rev };
}));
app.post("/api/formula", builder, h(req => { const { tags } = parse(req.body.calc), names = new Set(draft.tags.map(t => t.name.toLowerCase())); return { missing: tags.filter(t => !names.has(t)) }; }));

// ---------- deploying and versions ----------
// n is the gateway's own count. People see the number and name they gave the version.
const labelOf = v => v.label || String(v.n), spoken = v => labelOf(v) + (v.name ? ` ${v.name}` : "");
const nextLabel = () => { const last = versions.at(-1); if (!last) return "1.0"; let l = labelOf(last), bump; const used = new Set(versions.map(v => labelOf(v).toLowerCase())); do { bump = /^(.*?)(\d+)(\D*)$/.exec(l); l = bump ? bump[1] + (Number(bump[2]) + 1) + bump[3] : l + " 2"; } while (used.has(l.toLowerCase())); return l; };
app.get("/api/deploy", builder, h(() => ({ versions: [...versions].reverse().map(v => ({ ...v, label: labelOf(v) })), next: nextLabel(), keep: KEEP_VERSIONS, current: live?.version || null, changed: !live || live.rev !== draft.rev })));
function goLive(p, v) { live = { ...p, version: v.n, release: spoken(v), deployedAt: Date.now() }; save("deployed.json", live); reindex(["live"]); broadcast({ type: "deployed" }); broadcast(simulating()); }
app.post("/api/deploy", builder, h(req => {
  const n = Math.max(0, ...versions.map(v => v.n)) + 1, label = clean.str(req.body.version, 20).trim() || nextLabel(), v = { n, label, name: clean.str(req.body.name, 60).trim(), note: clean.str(req.body.note, 2000).trim(), at: Date.now(), by: req.user.name };
  if (versions.some(x => labelOf(x).toLowerCase() === label.toLowerCase())) throw new Error(`There is already a version ${label}. Choose another number.`);
  save(`versions/${n}.json`, draft); versions.push(v);
  while (versions.length > KEEP_VERSIONS) { const i = versions.findIndex(x => x.n !== live?.version && x !== v); const [old] = versions.splice(i, 1); fs.rmSync(file(`versions/${old.n}.json`), { force: true }); }
  save("versions.json", versions); goLive(structuredClone(draft), v); note(req, { change: `Deployed version ${spoken(v)}` }); return { version: n, label };
}));
app.post("/api/deploy/back", builder, h(req => { const v = versions.find(x => x.n === req.body.n), p = v && load(`versions/${v.n}.json`, null); if (!p) throw new Error("That version is no longer kept."); const back = clean.project(p);
  if (req.body.draft === true) { save("draft-before-import.json", draft); draft = { ...structuredClone(back), rev: draft.rev + 1 }; save("draft.json", draft); reindex(["draft"]); }
  goLive({ ...back, rev: req.body.draft === true ? draft.rev : p.rev }, v); note(req, { change: `Went back to version ${spoken(v)}${req.body.draft === true ? ", and loaded it into the builder" : ""}` }); return { version: v.n, label: labelOf(v) }; }));

// ---------- export and import ----------
const fileName = p => p.name.replace(/[^\w -]/g, "").trim() || "project", shareable = () => connections.map(c => ({ ...c, userName: c.userName || "" })); // never includes passwords
app.get("/api/export", builder, (req, res) => { res.set("Content-Disposition", `attachment; filename="${fileName(draft)}.tagloom.json"`); res.json({ format: "tagloom/1", project: draft, connections: shareable() }); });
app.get("/api/examples", builder, h(() => fs.readdirSync(EXAMPLES).filter(f => f.endsWith(".json")).map(f => { const id = f.slice(0, -5), p = example(id); return { id, name: p.name, about: p.about, screens: p.screens.length, tags: p.tags.length }; })));
app.post("/api/examples", builder, h(req => {
  const id = String(req.body.id); if (!/^[a-z-]+$/.test(id) || !fs.existsSync(path.join(EXAMPLES, id + ".json"))) throw new Error("There is no example with that name."); const p = clean.project(example(id)), mine = connections.find(c => c.builtin);
  for (const t of p.tags) if (t.source) t.source.connectionId = mine.id;
  save("draft-before-import.json", draft); draft = { ...p, rev: draft.rev + 1 }; save("draft.json", draft); reindex(["draft"]); broadcast(simulating()); note(req, { change: `Opened the example ${p.name}` });
}));
app.post("/api/import", builder, h(req => {
  if (!["tagloom/1", "hmi-builder/1"].includes(req.body.format)) throw new Error("That is not a TagLoom project file.");
  const p = clean.project(req.body.project), mine = connections.find(c => c.builtin), theirs = (req.body.connections || []).filter(c => c && typeof c.id === "string" && /^\w{1,40}$/.test(c.id)), their = theirs.find(c => c.builtin);
  if (their && their.id !== mine.id) for (const t of p.tags) if (t.source?.connectionId === their.id) t.source.connectionId = mine.id;
  const added = theirs.filter(c => !c.builtin && !connections.some(x => x.id === c.id)).map(c => clean.connection(c, c.id));
  connections.push(...added); save("connections.json", connections); added.forEach(startConnection);
  save("draft-before-import.json", draft); draft = { ...p, rev: draft.rev + 1 }; save("draft.json", draft); reindex(); broadcast(simulating()); note(req, { change: `Opened project file ${p.name}` }); return { added: added.map(c => c.name) };
}));
let packing = false;
app.get("/api/export/runtime", builder, async (req, res) => {
  if (!live) return fail(res, new Error("Deploy a version first. The package holds the deployed version.")); if (packing) return fail(res, new Error("A package is already being made."));
  packing = true; const top = fileName(live).replace(/ /g, "-") + "-runtime";
  try {
    res.set({ "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${top}.zip"` });
    async function* files() {
      yield [`${top}/runtime.json`, Buffer.from(JSON.stringify({ made: Date.now(), version: live.version, release: live.release, plant: settings.plant && live.tags.some(t => connections.find(c => c.id === t.source?.connectionId)?.builtin), project: live, connections: shareable().map(({ simulate, ...c }) => c) }))];
      yield [`${top}/START HERE.txt`, Buffer.from(`${live.name}, version ${live.release || live.version}\r\n\r\n1. Install Node.js 20 or newer on this computer (nodejs.org).\r\n2. On Windows, double-click start.cmd. Elsewhere, run: npm start\r\n3. Open http://localhost:8080 and create the first manager.\r\n4. Under Sources, enter the passwords for your controllers. They are never put in a package.\r\n\r\nThis package holds the operator screens only. Nothing needs to be downloaded.\r\n`)];
      yield [`${top}/start.cmd`, Buffer.from("@echo off\r\ncd /d \"%~dp0\"\r\nnode server\r\npause\r\n")];
      const walk = async function* (dir) { for (const e of await fs.promises.readdir(path.join(ROOT, dir), { withFileTypes: true })) { const f = path.posix.join(dir, e.name); if (e.isDirectory()) yield* walk(f); else if (e.isFile() && !/\.(map|d\.ts|d\.mts|d\.cts)$/.test(e.name)) yield [`${top}/${f}`, await fs.promises.readFile(path.join(ROOT, f))]; } };
      for (const d of ["server", "public", "simulator", "node_modules"]) yield* walk(d); for (const f of ["package.json", "package-lock.json", "LICENSE"]) if (fs.existsSync(path.join(ROOT, f))) yield [`${top}/${f}`, fs.readFileSync(path.join(ROOT, f))];
    }
    await zip(files(), b => { if (res.destroyed) throw new Error("The download was stopped."); return res.write(b) ? null : new Promise((ok, no) => { const gone = () => no(new Error("The download was stopped.")); res.once("close", gone); res.once("drain", () => { res.off("close", gone); ok(); }); }); }); res.end(); note(req, { change: `Exported a runtime package of version ${live.release || live.version}` });
  } catch (e) { fail(res, e); } finally { packing = false; }
});

// ---------- sources ----------
app.post("/api/sources", eng, h(async req => {
  const id = req.body.id && connections.some(c => c.id === req.body.id) ? req.body.id : uid(), old = connections.find(c => c.id === id), c = clean.connection(req.body, id);
  if (old?.builtin) throw new Error("The simulated plant looks after its own settings. Turn it on or off instead."); if (old?.simulate) c.simulate = true; if (old?.alarms) c.alarms = true;
  if (old) connections[connections.indexOf(old)] = c; else connections.push(c);
  if (typeof req.body.password === "string" && req.body.password) secrets[id] = req.body.password;
  // A saved password must not follow an edited address to a different server.
  else if (!c.userName || (old && (old.endpointUrl !== c.endpointUrl || old.userName !== c.userName))) delete secrets[id];
  save("connections.json", connections); save("secrets.json", secrets); await restart(c); return publicConnection(c);
}));
app.post("/api/sources/:id/simulate", eng, h(async req => {
  const c = byId(req.params.id), on = req.body.on === true;
  if (c.builtin) { settings.plant = on; save("settings.json", settings); runPlant(); } else { if (on) c.simulate = true; else delete c.simulate; save("connections.json", connections); }
  note(req, { source: c.name, simulation: on ? "on" : "off" }); await restart(c); return publicConnection(c);
}));
app.post("/api/sources/:id/alarms", eng, h(async req => { const c = byId(req.params.id); if (req.body.on === true) c.alarms = true; else delete c.alarms; save("connections.json", connections); await restart(c); return publicConnection(c); }));
app.delete("/api/sources/:id", eng, h(async req => {
  const c = byId(req.params.id); if (c.builtin) throw new Error("The simulated plant cannot be removed. Turn it off instead.");
  if ([...draft.tags, ...(live?.tags || [])].some(t => t.source?.connectionId === c.id)) throw new Error("Tags in the draft or the deployed project still use this source. Remap them and deploy first.");
  await stopConnection(c.id); connections = connections.filter(x => x !== c); delete secrets[c.id]; save("connections.json", connections); save("secrets.json", secrets);
}));
const print = c => crypto.createHash("sha256").update(c).digest("hex").toUpperCase().match(/../g).join(":"), address = req => clean.connection({ endpointUrl: req.body.endpointUrl }, "x").endpointUrl;
app.post("/api/discover", eng, h(async req => { const d = await discover(address(req), cm); return { server: d.server, options: d.options, certificate: d.certificate ? { fingerprint: print(d.certificate), trusted: (await cm.isCertificateTrusted(d.certificate)) === "Good" } : null }; }));
app.post("/api/trust", eng, h(async req => {
  const d = await discover(address(req), cm); if (!d.certificate) throw new Error("This server did not present a certificate.");
  if (print(d.certificate) !== req.body.fingerprint) throw new Error("The server's certificate changed since you checked it. Check the server again."); await cm.trustCertificate(d.certificate);
}));
app.get("/api/certificate", eng, (req, res) => res.download(file("pki/own/certs/client_certificate.pem"), "tagloom-gateway-certificate.pem", { dotfiles: "allow" }, e => { if (e && !res.headersSent) res.status(404).json({ error: "The gateway certificate has not been created yet." }); }));
app.get("/api/sources/:id/browse", eng, h(req => conn(req.params.id).browse(req.query.node ? String(req.query.node) : undefined)));
app.post("/api/sources/:id/read", eng, h(req => conn(req.params.id).readNow((Array.isArray(req.body.nodes) ? req.body.nodes : []).slice(0, 300).map(String))));
app.get("/api/sources/:id/type", eng, h(req => conn(req.params.id).typeOf(String(req.query.node))));
app.get("/api/sources/:id/meta", eng, h(req => conn(req.params.id).meta(String(req.query.node))));
app.post("/api/sources/:id/match", eng, h(async req => {
  const vars = await conn(req.params.id).crawl(), norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, ""), names = new Map(), out = {};
  for (const v of vars) for (let n = 1; n <= Math.min(3, v.path.length); n++) for (const k of ["=" + v.path.slice(-n).join(".").toLowerCase(), norm(v.path.slice(-n).join(""))]) { if (!names.has(k)) names.set(k, new Set()); names.get(k).add(v); }
  // The very same name wins over one that only looks alike, such as TK101 and TK-101.
  for (const n of (req.body.names || []).slice(0, 5000)) { const same = names.get("=" + String(n).toLowerCase()), hit = same?.size === 1 ? same : names.get(norm(String(n))); if (hit?.size === 1) { const [v] = hit; out[n] = { nodeId: v.nodeId, nsUri: v.nsUri, path: v.path.join("/") }; } }
  return { searched: vars.length, matches: out };
}));
app.use("/api", (req, res) => res.status(404).json({ error: "There is nothing at that address." }));

// ---------- commands ----------
async function writeTag(scope, tagId, value, user, addr) {
  // Operators act on what is deployed. Engineers can also try the tags they are working on.
  if (!user) throw new Error("Sign in again.");
  if (scope === "draft" && rank(user) < users.rank("engineer")) throw new Error("This needs the engineer level or higher.");
  const t = views[scope].tags.get(tagId); if (!t) throw new Error("That tag is not in the project.");
  const entry = { who: user.name, level: user.level, from: addr, tag: t.name, value, source: connections.find(c => c.id === t.source?.connectionId)?.name };
  try {
    if (!t.writeLevel) throw new Error(`${t.name} is view only. An engineer can allow commands under Tags.`);
    if (rank(user) < users.rank(t.writeLevel)) throw new Error(`Changing ${t.name} needs the ${t.writeLevel} level or higher.`);
    if (!t.source) throw new Error(`${t.name} is not mapped to a source yet.`);
    const n = Number(value); if (typeof value !== "boolean" && value !== "" && Number.isFinite(n)) { if (t.min !== null && n < t.min) throw new Error(`${t.name} cannot go below ${t.min}.`); if (t.max !== null && n > t.max) throw new Error(`${t.name} cannot go above ${t.max}.`); }
    entry.before = views[scope].values.get(t.id)?.v; const r = await conn(t.source.connectionId).write(t.source, unscale(t, value), keyOf(t.source));
    if (r.simulated || isSimulated(t)) entry.simulated = true; entry.result = "written";
  } catch (e) { entry.result = e.message; throw e; } finally { log(entry); }
}
const NEED = { ack: "operator", shelve: "supervisor", unshelve: "supervisor", out: "engineer", in: "engineer" };
async function alarmAct(scope, m, user) {
  if (!user) throw new Error("Sign in again."); if (!Object.hasOwn(NEED, m.do)) throw new Error("That cannot be done to an alarm."); if (rank(user) < users.rank(NEED[m.do])) throw new Error(`This needs the ${NEED[m.do]} level or higher.`);
  for (const id of (Array.isArray(m.ids) ? m.ids : []).slice(0, 500).map(String)) {
    const x = /^ext:(\w+):(.+)$/.exec(id); if (!x) { alarms[scope].act(id, m.do, user.name, m); continue; }
    if (m.do !== "ack") throw new Error("The control system looks after this alarm. It can only be acknowledged here."); await conn(x[1]).acknowledge(x[2], user.name); log({ who: user.name, level: user.level, change: "Acknowledged an alarm in the control system", source: connections.find(c => c.id === x[1])?.name });
  }
}

// ---------- websocket ----------
const tls = process.env.HMI_TLS_CERT && { cert: fs.readFileSync(process.env.HMI_TLS_CERT), key: fs.readFileSync(process.env.HMI_TLS_KEY) };
const server = tls ? https.createServer(tls, app) : http.createServer(app);
server.on("upgrade", (req, sock, head) => {
  const token = cookie(req); if (!sameSite(req) || !users.who(token) || req.url !== "/ws") { sock.write("HTTP/1.1 403 Forbidden\r\n\r\n"); return sock.destroy(); }
  wss.handleUpgrade(req, sock, head, ws => { ws.token = token; ws.addr = req.socket.remoteAddress; wss.emit("connection", ws); });
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 65536 });
// Signing out, or losing an account, also ends any screen that person left open.
function dropStaleSockets() { for (const c of wss.clients) if (!users.who(c.token)) c.close(4001, "signed out"); }
setInterval(dropStaleSockets, 30000);
function broadcast(m) { const s = JSON.stringify(m); for (const c of wss.clients) if (c.readyState === 1) c.send(s); }
wss.on("connection", ws => {
  ws.scope = "live"; const send = m => ws.readyState === 1 && ws.send(JSON.stringify(m));
  ws.on("error", () => {});
  ws.on("message", async buf => {
    let m; try { m = JSON.parse(buf); } catch { return; } const user = users.who(ws.token);
    if (m.type === "watch") { ws.scope = m.scope === "draft" && rank(user) >= users.rank("engineer") ? "draft" : "live"; ws.ready = true; send({ type: "values", full: true, scope: ws.scope, values: views[ws.scope].snapshot() }); send({ type: "alarms", list: alarms[ws.scope].list() }); send(simulating()); }
    if (m.type === "write" || m.type === "alarm") { const reply = { type: "done", ref: m.ref }; try { await (m.type === "write" ? writeTag(ws.scope, m.tag, m.value, user, ws.addr) : alarmAct(ws.scope, m, user)); reply.ok = true; } catch (e) { reply.error = e.message; } send(reply); }
  });
});
setInterval(() => { if (!dirty.size) return; const keys = [...dirty]; dirty.clear(); for (const scope of ["draft", "live"]) publish(scope, views[scope].update(keys)); }, 200);
// Heartbeat: a screen that stops hearing this marks every value as not current.
setInterval(() => broadcast({ type: "beat" }), 2000);

(async () => {
  // Servers already trust a certificate made under the earlier name, so keep using that name with it.
  if (!settings.identity) { settings.identity = fs.existsSync(file("pki/own/certs/client_certificate.pem")) ? "HMI Builder Gateway" : identity.name; save("settings.json", settings); }
  identity.name = settings.identity;
  cm = new OPCUACertificateManager({ rootFolder: file("pki"), automaticallyAcceptUnknownCertificate: false }); await cm.initialize();
  runPlant(); connections.forEach(startConnection); reindex();
  server.on("error", e => { console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is already in use. Set PORT to another number.` : e.message); process.exit(1); });
  server.listen(PORT, HOST, () => { const at = `http${tls ? "s" : ""}://${loopback ? "localhost" : HOST}:${PORT}/`; console.log(packaged ? `${live.name}, version ${live.version}\n  Operator screens: ${at}` : `TagLoom\n  Builder:          ${at}\n  Operator screens: ${at}run`); });
})();
const quit = async () => { settings.plant = false; clearTimeout(plantTimer); plant?.kill(); clearTimeout(alarmSaver); if (live) save("alarm-state.json", Object.fromEntries(alarms.live.state)); await Promise.all([history.close(), writes.done(), alarmLog.done(), ...[...running.keys()].map(stopConnection)]); process.exit(0); };
process.on("SIGINT", quit); process.on("SIGTERM", quit);
