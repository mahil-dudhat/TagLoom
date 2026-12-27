import { h, api, toast, attempt, dialog, newId, onSignedOut, fold, kept } from "./ui.js";
import { show, reason } from "./format.js";
import { openEditor } from "./editor.js";
import { openRuntime } from "./run.js";
import { useComponents } from "./symbols.js";
import { alarmsPage, componentsPage, deployPage, exportTags, importTags } from "./pages.js";
const app = document.getElementById("app"), LEVELS = ["operator", "supervisor", "engineer", "manager"];
const cap = s => s[0].toUpperCase() + s.slice(1), rank = l => LEVELS.indexOf(l);
// Operators, the /run address and runtime packages show the deployed version. The builder works on the draft.
let operating = location.pathname === "/run", packaged = false, mode = "design", alarms = [], me = null, page = "screens", editor = null, sources = [], sel = null, project = null, live = {}, ws = null, online = false, lastBeat = 0, poll = null, saving = Promise.resolve();
// ---------- values ----------
function paint(td, val, tag) {
  const q = !online ? "bad" : val?.q || "bad", why = !online ? "Gateway not answering" : reason(val?.e);
  td.className = "v" + (q === "good" ? "" : " bad");
  if (q === "good") return void td.replaceChildren(val.v === null ? "Empty" : show(val.v, tag));
  td.replaceChildren(h("i", {}, q === "uncertain" ? "Uncertain" : "Bad"), val && val.v !== null && val.v !== undefined ? `last ${show(val.v, tag)}. ${why}` : why);
}
const painters = new Map();
let simulated = [];
function banner() { const b = document.getElementById("simulating"); if (b) { b.hidden = !simulated.length; b.textContent = "Simulated values"; b.title = `Simulation is on for ${simulated.join(", ")}. Those values are not real.`; } editor?.simulated?.(); }
// The full area hides the header, so the drawing or the operator screen gets the whole window.
let full = false;
function setFull(v) {
  if (v === undefined) return full; if (v === full) return full; full = v; app.classList.toggle("full", v);
  if (editor && document.querySelector("main.run")) { if (v) document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen(); }
  return full;
}
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && full) { setFull(false); editor?.simulated?.(); } });
function repaint() { for (const [id, f] of painters) f(live[id]); }
function setOnline(o) { if (online === o) return; online = o; const b = document.getElementById("offline"); if (b) b.hidden = o; repaint(); if (project) editor?.values(project.tags.map(t => t.id)); }
function connect() {
  if (!me) return;
  const s = ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
  s.onopen = () => { lastBeat = Date.now(); s.send(JSON.stringify({ type: "watch", scope: scope() })); };
  s.onmessage = e => {
    if (s !== ws) return; lastBeat = Date.now(); const m = JSON.parse(e.data);
    if (m.type === "values") { if (m.full && m.scope !== scope()) return; live = m.full ? m.values : Object.assign(live, m.values); if (m.full) setOnline(true); repaint(); editor?.values(Object.keys(m.values)); }
    if (m.type === "done") { pending.get(m.ref)?.(m); pending.delete(m.ref); }
    if (m.type === "alarms") { alarms = m.list; editor?.alarms?.(alarms); }
    if (m.type === "deployed" && scope() === "live" && !(rank(me.level) >= 2 && page !== "screens")) start().then(() => toast("A new version was deployed"));
    if (m.type === "simulation") { simulated = m.names; banner(); }
    if (m.type === "source") { const x = sources.find(y => y.id === m.id); if (x) { x.status = m.status; x.error = m.error; editor?.sources?.(); sourceList(); if (m.id === sel && page === "sources") (m.status === "connected" ? tree() : sourceBody()); } }
  };
  s.onclose = async () => { if (s !== ws) return; setOnline(false); setTimeout(async () => { if (s !== ws || !me) return; try { const r = await api("me"); if (!r.user) { me = null; return start(); } me = r.user; } catch { } connect(); }, 1500); };
}
const pending = new Map(); let ref = 0;
const scope = () => operating || packaged || rank(me?.level) < 2 ? "live" : "draft";
const send = (tag, value) => request({ type: "write", tag, value }), act = (what, ids, extra) => request({ type: "alarm", do: what, ids, ...extra });
function request(body) {
  return new Promise((ok, no) => {
    if (!online || ws?.readyState !== 1) return no(new Error("The gateway is not answering, so nothing was sent."));
    const n = ++ref, t = setTimeout(() => { pending.delete(n); no(new Error("No answer came back. Check the value before trying again.")); }, 15000);
    pending.set(n, m => { clearTimeout(t); m.ok ? ok() : no(new Error(m.error)); }); ws.send(JSON.stringify({ ...body, ref: n }));
  });
}
setInterval(() => { if (me && online && Date.now() - lastBeat > 6000) { setOnline(false); ws?.close(); } }, 1000);

// ---------- start and sign in ----------
async function start() {
  clearInterval(poll); painters.clear(); editor?.close(); editor = null;
  let r; try { r = await api("me"); } catch (e) { app.replaceChildren(h("div.login", {}, h("h1", {}, "TagLoom"), h("p.err", {}, e.message), h("button.main", { onclick: start }, "Try again"))); return; }
  me = r.user; if (!me) { const old = ws; ws = null; old?.close(); return login(r.setup); }
  packaged = r.runtime; sources = await api("sources"); sel ||= sources[0]?.id; alarms = [];
  try { project = scope() === "live" ? await api("live") : (await api("project")).project; } catch (e) { project = null; }
  frame(); if (ws?.readyState === 1) ws.send(JSON.stringify({ type: "watch", scope: scope() })); else connect();
}
const field = (label, props, hint) => h("label", {}, label, h("input", props), hint && h("span.hint", { style: "font-weight:400" }, hint));
function login(setup) {
  const err = h("p.err", { hidden: true, role: "alert" });
  app.replaceChildren(h("form.login", { onsubmit: async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector("button"); b.disabled = true;
    try { await api(setup ? "setup" : "login", { name: f.get("name"), password: f.get("password") }); await start(); }
    catch (x) { err.textContent = x.message; err.hidden = false; b.disabled = false; }
  } }, brand(), setup ? h("h1", {}, "Create the first manager") : h("p", {}, "Vendor-independent HMI graphics builder, based on standard OPC UA communication."),
    setup && h("p", {}, "This person can do everything, including adding other people and setting their security level."),
    field("Name", { name: "name", required: true, autocomplete: "username", autofocus: true }),
    field("Password", { name: "password", type: "password", required: true, autocomplete: setup ? "new-password" : "current-password" }, setup && "At least 10 characters."),
    err, h("button.main", {}, setup ? "Create manager" : "Sign in")));
}
const brand = () => h("div.brand", {}, h("img", { src: "/logo.svg", alt: "", width: 30, height: 30 }), "TagLoom");
function frame() {
  document.title = project ? `${project.name}, TagLoom` : "TagLoom";
  editor?.close(); editor = null; useComponents(project?.components); const engineer = rank(me.level) >= 2, build = scope() === "draft";
  const tabs = build ? (mode === "run" ? [] : [["screens", "Screens"], ["components", "Components"], ["tags", "Tags"], ["alarms", "Alarms"], ["sources", "Sources"], ["deploy", "Deploy"], rank(me.level) > 2 && ["people", "People"]]) : packaged && engineer ? [["screens", "Operate"], ["sources", "Sources"], rank(me.level) > 2 && ["people", "People"]] : [];
  if (!tabs.some(t => t && t[0] === page)) page = "screens";
  const flip = m => h("button", { "aria-pressed": mode === m, onclick: () => setMode(m) }, m === "design" ? "Design" : "Run");
  app.replaceChildren(h("header", {}, brand(), project && h("strong", {}, project.name), build && h("div.modes", { role: "group", "aria-label": "Mode" }, flip("design"), flip("run")),
    h("nav", { "aria-label": "Project" }, tabs.filter(Boolean).map(([id, name]) => h("button", { "aria-current": page === id && "page", onclick: () => go(id) }, name))), build && mode === "run" && h("span", { style: "color:#CBD4D9" }, "Trying the draft. Commands are sent to the sources."), !build && operating && engineer && !packaged && h("a", { href: "/", style: "color:#fff" }, "Back to the builder"),
    h("div.me", {}, h("span.simulating", { id: "simulating", hidden: true, role: "status" }), `${me.name}, ${me.level}`, h("button", { onclick: attempt(async () => { await api("logout", {}); await start(); }) }, "Sign out"))),
    h("div.offline", { id: "offline", hidden: online, role: "alert" }, "The gateway is not answering. Values are not current."), h("main", { id: "main" }));
  clearInterval(poll); painters.clear(); banner(); const main = document.getElementById("main");
  if (page === "screens" && !project) return main.append(h("div.wide", {}, h("h1", {}, "Nothing is deployed yet"), h("p", {}, "An engineer deploys the screens from the builder. This page then shows them by itself.")));
  if (page === "screens" && (!build || mode === "run")) return void (editor = openRuntime(main, { project, me, scope: scope(), value: id => online ? live[id] : null, alarms: () => alarms, send, act, sources: () => sources, full: setFull, simulated: () => simulated, release: scope() === "live" ? project.release : "" }));
  if (page !== "screens") setFull(false);
  const ctx = { get project() { return project; }, me, get sources() { return sources; }, value: id => online ? live[id] : null, save, go, refresh: frame, reload: async () => { [sources, { project }] = await Promise.all([api("sources"), api("project")]); frame(); } };
  ({ screens: screensPage, sources: sourcesPage, tags: tagsPage, people: peoplePage, alarms: () => alarmsPage(main, ctx), components: () => componentsPage(main, ctx), deploy: () => deployPage(main, ctx) })[page]();
}
// Design keeps the drawing still. Run shows it as operators will see it, with live values and working controls.
function setMode(m) { if (mode === m) return; setFull(false); mode = m; page = "screens"; frame(); }

// ---------- screens ----------
function go(id) { page = id; frame(); }
function screensPage() {
  editor = openEditor(document.getElementById("main"), {
    get project() { return project; }, save: () => save(true), go, full: setFull,
    async takeTheirs() { project = (await api("project")).project; frame(); },
    async keepMine() { project.rev = (await api("project")).project.rev; await save(true); }
  });
}
window.addEventListener("beforeunload", e => { if (editor?.dirty()) e.preventDefault(); });

// ---------- sources ----------
const STATUS = { connected: "Connected", connecting: "Connecting", error: "Not connected", simulated: "Simulated", off: "Off" };
function sourcesPage() {
  document.getElementById("main").append(
    fold(h("section.side", {}, h("h1", {}, "Sources"), h("p.hint", {}, "One project can read from and write to all of these at once."), h("div", { id: "srcs", style: "display:grid;gap:8px" }), h("div.row", {}, h("button", { onclick: () => editSource() }, "Add a source"))), "sources", "Sources").el,
    h("section.wide", { id: "body" }));
  sourceList(); tree();
}
function sourceList() {
  document.getElementById("srcs")?.replaceChildren(...sources.map(s => h("button.src", { "aria-current": s.id === sel, onclick: () => { sel = s.id; sourceList(); tree(); } },
    h("b", {}, s.name), h("span", {}, s.builtin ? "Built in" : s.endpointUrl), h("span", {}, `${STATUS[s.status] || "Not connected"}, ${pointsUsed(s)} point${pointsUsed(s) === 1 ? "" : "s"} in use`))));
}
// Some controllers limit how many points can be read, so show how many this project takes.
const pointsUsed = s => new Set((project?.tags || []).filter(t => t.source?.connectionId === s.id).map(t => t.source.nodeId)).size;
const current = () => sources.find(s => s.id === sel);
async function simulate(s, on) {
  const r = await api(`sources/${s.id}/simulate`, { on }); sources = sources.map(x => x.id === r.id ? r : x); sourceList(); tree();
}
function sourceHead(s) {
  const sim = s.builtin ? s.status !== "off" : s.simulate;
  const flip = attempt(async () => { if (!s.builtin && !sim && !confirm(`Simulate ${s.name}? The gateway disconnects from it. Screens get made-up values and commands do not reach the controller, for everyone using this project.`)) return; await simulate(s, !sim); });
  return h("div.row.apart", {}, h("h1", {}, s.name), h("div.row", {}, h("button", { role: "switch", "aria-checked": String(!!sim), onclick: flip }, s.builtin ? (sim ? "Turn off" : "Turn on") : sim ? "Stop simulating" : "Simulate"),
    sim && !s.builtin ? null : s.status !== "off" && h("label.tick", { title: "Alarms the server raises itself, over OPC UA" }, h("input", { type: "checkbox", checked: !!s.alarms, onchange: attempt(async e => { const r = await api(`sources/${s.id}/alarms`, { on: e.target.checked }); sources = sources.map(x => x.id === r.id ? r : x); sourceList(); tree(); }) }), "Show its own alarms"),
    !s.builtin && h("button", { onclick: () => editSource(s) }, "Edit"),
    !s.builtin && h("button", { onclick: attempt(async () => { if (!confirm(`Remove ${s.name}?`)) return; await api("sources/" + s.id, {}, "DELETE"); sources = sources.filter(x => x !== s); sel = sources[0]?.id; sourceList(); tree(); }) }, "Remove")));
}
function sourceBody() {
  clearInterval(poll); const b = document.getElementById("body"), s = current(); if (!b) return;
  if (!s) return b.replaceChildren(h("h1", {}, "No sources yet"), h("p", {}, "Add the address of an OPC UA server to see its points and values."));
  const text = { connecting: `Connecting to ${s.builtin ? "the simulated plant" : s.endpointUrl}.`, off: "Turn this on to draw and check screens without a controller. It stays off until you turn it on again.",
    simulated: "The gateway makes up values for every tag mapped to this source, inside each tag's range. A value you set stays put. Commands do not reach the controller." }[s.status];
  b.replaceChildren(sourceHead(s), text ? h("p", {}, text) : h("p.err", {}, (s.error || "Not connected.") + " Trying again automatically."));
}
function tree() {
  const s = current(), b = document.getElementById("body"); clearInterval(poll);
  if (!b) return; if (!s || s.status !== "connected") return sourceBody();
  const add = h("button.main", { disabled: true, onclick: attempt(async () => { await addTags(s, [...t.picked.values()]); }) }, "Add as tags");
  const t = points(s, { onpick: n => { add.disabled = !n; add.textContent = n ? `Add ${n} as tags` : "Add as tags"; } });
  b.replaceChildren(sourceHead(s), h("p", {}, "Open a folder to see its points. Values update while you look."), t.box, h("div.row", {}, add));
}
// The points on a server. With "choose", each row has a button that picks that one point.
function points(s, { onpick, choose }) {
  const cells = new Map(), tb = h("tbody"), picked = new Map(), scroll = { style: "flex-direction:row;align-items:center;gap:8px;font-weight:400" };
  const box = h("div.box", {}, h("table", {}, h("thead", {}, h("tr", {}, ["Point", "Type", "Value now", "Access", choose && ""].filter(x => x !== undefined && x !== null && x !== false).map(x => h("th", { scope: "col" }, x)))), tb));
  async function load(node, after, depth, path) {
    const kids = await api(`sources/${s.id}/browse` + (node ? "?node=" + encodeURIComponent(node) : "")), rows = [];
    for (const k of kids) {
      if (!node && k.browseName !== "Objects") continue;
      const p = [...path, k.browseName], v = h("td.v"), isVar = k.kind === "variable";
      let open = false;
      const toggle = h("button", { type: "button", "aria-expanded": "false", "aria-label": `Open ${k.name}`, onclick: attempt(async () => {
        if (open) { const drop = r => r.forEach(x => { drop(x._kids || []); x.remove(); cells.delete(x._node); }); drop(row._kids); row._kids = []; }
        else row._kids = await load(k.nodeId, row, depth + 1, p);
        open = !open; toggle.textContent = open ? "−" : "+"; toggle.setAttribute("aria-expanded", open);
      }) }, "+");
      const usable = isVar && !["Unknown", "ExtensionObject", "ByteString"].includes(k.dataType), found = { ...k, path: p };
      const row = h("tr", {}, h("td", {}, h("div.tw", { style: `padding-left:${depth * 22}px` }, toggle,
        usable && !choose ? h("label", scroll, h("input", { type: "checkbox", style: "width:18px;height:18px", onchange: e => { e.target.checked ? picked.set(k.nodeId, found) : picked.delete(k.nodeId); onpick(picked.size); } }), k.name) : k.name)),
        h("td", {}, isVar ? (usable ? k.dataType + (k.array ? " list" : "") : "Not supported yet") : ""), v, h("td", {}, isVar ? (k.writable ? "Read and write" : "Read") : ""),
        choose && h("td", {}, usable && h("button.plain", { type: "button", "aria-label": `Use ${k.name}`, onclick: () => choose(found) }, "Use")));
      row._kids = []; row._node = k.nodeId;
      if (usable) { cells.set(k.nodeId, v); paint(v, { v: k.value, q: "good" }); }
      rows.push(row); if (!node || (depth === 1 && k.browseName === "Plant" && s.builtin)) setTimeout(() => toggle.click());
    }
    after ? after.after(...rows) : tb.append(...rows);
    return rows;
  }
  load(null, null, 0, []).catch(e => toast(e.message));
  let busy = false; clearInterval(poll);
  const mine = poll = setInterval(async () => {
    if (!box.isConnected) return clearInterval(mine); if (busy || !cells.size || document.hidden) return; busy = true;
    try { const r = await api(`sources/${s.id}/read`, { nodes: [...cells.keys()].slice(0, 300) }); for (const [n, x] of Object.entries(r)) if (cells.has(n)) paint(cells.get(n), x); } catch { for (const c of cells.values()) paint(c, { v: null, q: "bad", e: "Source not connected" }); } busy = false;
  }, 1000);
  return { box, picked };
}
// keep: leave the local copy alone when someone else saved first, so the editor can ask.
async function save(keep) {
  // One save at a time, so quick edits do not collide with each other.
  saving = saving.catch(() => {}).then(async () => { try { project.rev = (await api("project", project, "PUT")).rev; } catch (e) { if (keep) throw e; project = (await api("project")).project; if (page !== "screens") frame(); throw e; } });
  return saving;
}
async function addTags(s, points) {
  const names = new Set(project.tags.map(t => t.name.toLowerCase())); let n = 0;
  for (const k of points) {
    if (project.tags.some(t => t.source?.connectionId === s.id && t.source.nodeId === k.nodeId)) continue;
    const base = k.path.filter(x => x !== "Objects").slice(-2).join("."); let name = base, i = 2; while (names.has(name.toLowerCase())) name = `${base} ${i++}`; names.add(name.toLowerCase());
    const meta = await api(`sources/${s.id}/meta?node=` + encodeURIComponent(k.nodeId));
    project.tags.push({ id: newId(), name, unit: "", min: null, max: null, writeLevel: "", states: [], ...meta, source: pointSource(s, k) }); n++;
  }
  if (n) await save();
  go("tags"); toast(n ? `Added ${n} tag${n > 1 ? "s" : ""}` : "Those points are already tags");
}
function editSource(s) {
  const msg = h("div"), err = h("p.err", { hidden: true, role: "alert" }), say = e => { err.textContent = e.message; err.hidden = false; };
  const url = h("input", { name: "endpointUrl", required: true, value: s?.endpointUrl || "opc.tcp://", placeholder: "opc.tcp://192.168.1.10:4840" });
  const opt = (mode, pol) => h("option", { value: mode + "|" + pol }, mode === "None" ? "None (test networks only)" : `${mode === "Sign" ? "Sign" : "Sign and encrypt"}, ${pol}`);
  const sec = h("select", { name: "sec" }, opt("None", "None"), opt("Sign", "Basic256Sha256"), opt("SignAndEncrypt", "Basic256Sha256"));
  const want = s ? s.securityMode + "|" + s.securityPolicy : ""; if (s) { if (![...sec.options].some(o => o.value === want)) sec.append(opt(s.securityMode, s.securityPolicy)); sec.value = want; }
  async function check() {
    err.hidden = true; msg.replaceChildren("Checking");
    try {
      const r = await api("discover", { endpointUrl: url.value }), keep = sec.value;
      const opts = [...new Map(r.options.filter(o => o.securityPolicy && o.securityMode !== "Invalid").map(o => [o.securityMode + "|" + o.securityPolicy, o])).values()];
      if (opts.length) { sec.replaceChildren(...opts.map(o => opt(o.securityMode, o.securityPolicy))); if (opts.some(o => o.securityMode + "|" + o.securityPolicy === keep)) sec.value = keep; else sec.selectedIndex = 0; }
      msg.replaceChildren(h("p", { style: "background:var(--pick);padding:10px 14px" }, h("b", {}, "The server answered. "), `It offers ${opts.length} way${opts.length === 1 ? "" : "s"} to connect.`),
        r.certificate && !r.certificate.trusted ? h("div.err", { style: "border-width:1px;margin-top:10px" }, h("p", {}, "An encrypted connection needs you to trust this server's certificate. Compare its SHA-256 fingerprint with the server first:"), h("code", {}, r.certificate.fingerprint), h("div", { style: "margin-top:8px" }, h("button", { type: "button", onclick: async () => { try { await api("trust", { endpointUrl: url.value, fingerprint: r.certificate.fingerprint }); await check(); toast("Certificate trusted"); } catch (e) { say(e); } } }, "Trust this server")))
          : r.certificate ? h("p.hint", { style: "margin-top:8px" }, "You already trust this server's certificate.") : "");
    } catch (e) { msg.replaceChildren(); say(e); }
  }
  const d = dialog(h("form", { onsubmit: async e => {
    e.preventDefault(); const f = new FormData(e.target), [securityMode, securityPolicy] = f.get("sec").split("|");
    try {
      const r = await api("sources", { id: s?.id, name: f.get("name"), endpointUrl: f.get("endpointUrl"), securityMode, securityPolicy, userName: f.get("userName"), password: f.get("password"), publishingInterval: f.get("rate") });
      sources = s ? sources.map(x => x.id === r.id ? r : x) : [...sources, r]; sel = r.id; d.close(); sourceList(); tree();
    } catch (x) { say(x); }
  } }, h("h2", {}, s ? "Edit source" : "Add a source"), field("Name", { name: "name", value: s?.name || "", required: true }),
    h("label", {}, "Address", url), h("div.row", {}, h("button", { type: "button", onclick: check }, "Check server")), msg,
    h("label", {}, "Security", sec),
    h("div.two", {}, field("User name", { name: "userName", value: s?.userName || "", autocomplete: "off" }, "Leave empty to sign in anonymously."), field("Password", { name: "password", type: "password", autocomplete: "new-password" }, s?.hasPassword ? "Saved. Type to replace it." : "")),
    field("Update every (milliseconds)", { name: "rate", type: "number", min: 100, max: 10000, value: s?.publishingInterval || 500 }),
    h("p.hint", {}, "For an encrypted connection the server must also trust this gateway. ", h("a", { href: "/api/certificate" }, "Download the gateway certificate")),
    err, h("div.row", {}, h("button.main", {}, s ? "Save source" : "Add source"), h("button", { type: "button", onclick: () => d.close() }, "Cancel"))));
}

// ---------- tags ----------
let find = "";
const sourceOf = t => sources.find(s => s.id === t.source?.connectionId);
const pointSource = (s, k) => ({ connectionId: s.id, nodeId: k.nodeId, nsUri: k.nsUri, dataType: k.dataType + (k.array ? " list" : ""), path: k.path.join("/") });
function tagsPage() {
  const tags = project.tags, open = tags.filter(t => !t.source && !t.calc).length, tb = h("tbody"), used = new Map();
  for (const x of project.screens) for (const e of x.elements) for (const id of new Set([...Object.values(e.bind || {}), ...(e.rules || []).map(r => r.tag)])) if (id) used.set(id, (used.get(id) || 0) + 1);
  const rows = () => {
    painters.clear(); const q = find.trim().toLowerCase(), list = tags.filter(t => !q || `${t.name} ${sourceOf(t)?.name || ""} ${t.source?.path || ""}`.toLowerCase().includes(q)).sort((a, b) => !!(a.source || a.calc) - !!(b.source || b.calc) || a.name.localeCompare(b.name, "en", { numeric: true }));
    tb.replaceChildren(...list.map(t => {
      const v = h("td.v"); if (t.source || t.calc) { painters.set(t.id, x => paint(v, x, t)); paint(v, live[t.id], t); }
      const may = t.source && t.writeLevel && t.bit == null && t.index == null && rank(me.level) >= rank(t.writeLevel);
      return h("tr", {}, h("th", { scope: "row", style: "font-weight:600" }, t.name), h("td", {}, t.calc ? "Calculated" : sourceOf(t)?.name || h("button", { "aria-label": `Choose a point for ${t.name}`, onclick: () => mapTag(t) }, "Choose a point")), h("td", {}, (t.source?.dataType || "") + (t.bit != null ? `, bit ${t.bit}` : t.index != null ? `, item ${t.index + 1}` : "")), v,
        h("td", {}, t.writeLevel ? cap(t.writeLevel) + (t.writeLevel === "manager" ? "" : " and above") : "View only"), h("td", {}, used.get(t.id) || "Not used"),
        h("td", {}, may && h("button.plain", { "aria-label": `Set ${t.name}`, onclick: () => setValue(t) }, "Set"), h("button.plain", { "aria-label": `Edit ${t.name}`, onclick: () => editTag(t) }, "Edit")));
    }));
  };
  document.getElementById("main").append(h("section.wide", {}, h("div.row.apart", {}, h("h1", {}, open ? `${open} of ${tags.length} tags need a source` : tags.length ? `${tags.length} tags` : "No tags yet"),
    h("div.row", {}, open > 0 && h("button.main", { onclick: attempt(matchNames) }, "Match by name"), h("button", { onclick: attempt(() => importTags({ project, sources, save, refresh: frame })) }, "Import list"), h("button", { onclick: () => exportTags({ project, sources }) }, "Export list"), h("button", { onclick: newTag }, "New tag"), h("button", { onclick: () => go("sources") }, "Add from a source"))),
    tags.length ? h("label", { style: "max-width:340px" }, "Find", h("input", { type: "search", value: find, placeholder: "Tag, source or point", oninput: e => { find = e.target.value; rows(); } })) : h("p", {}, "Name tags while you draw, or open a source and add its points."),
    tags.length > 0 && h("div.box", {}, h("table", {}, h("thead", {}, h("tr", {}, ["Tag", "Source", "Type", "Value now", "Commands", "Places used", ""].map(x => h("th", { scope: "col" }, x)))), tb))));
  rows();
}
async function matchNames(e) {
  const b = e.target; b.disabled = true; b.textContent = "Looking"; let n = 0; const open = project.tags.filter(t => !t.source && !t.calc), hits = new Map(), skipped = [];
  try {
    for (const s of sources) {
      if (s.status !== "connected") { if (s.status !== "off") skipped.push(s.name); continue; }
      const r = await api(`sources/${s.id}/match`, { names: open.map(t => t.name) });
      for (const [name, k] of Object.entries(r.matches)) hits.set(name, [...(hits.get(name) || []), { s, k }]);
    }
    const twice = [];
    for (const t of open) {
      const x = hits.get(t.name); if (!x) continue; if (x.length > 1) { twice.push(t.name); continue; } // the same name on two controllers: a person decides
      const { s, k } = x[0], [now, meta] = await Promise.all([api(`sources/${s.id}/type?node=` + encodeURIComponent(k.nodeId)), api(`sources/${s.id}/meta?node=` + encodeURIComponent(k.nodeId))]);
      adopt(t, meta); t.source = { connectionId: s.id, nodeId: k.nodeId, nsUri: k.nsUri, dataType: now.dataType, path: k.path }; n++;
    }
    if (n) await save(); frame();
    toast([n ? `Matched ${n} tag${n > 1 ? "s" : ""}.` : !twice.length && "No point has one of those names.", twice.length && `${twice.join(", ")} exist${twice.length > 1 ? "" : "s"} on more than one source, so choose the point yourself.`, skipped.length && `Not searched: ${skipped.join(", ")}.`].filter(Boolean).join(" "));
  } finally { b.disabled = false; b.textContent = "Match by name"; }
}
// Take the unit, range and state names from the server where the tag has none yet.
function adopt(t, m) { if (m.unit && !t.unit) t.unit = m.unit; if (m.min !== undefined && t.min == null && t.max == null) { t.min = m.min; t.max = m.max; } if (m.states && !t.states?.length) t.states = m.states; }
function mapTag(t) {
  const body = h("div", { style: "min-height:200px" }), pickS = h("select", { "aria-label": "Source", onchange: () => load() }, sources.map(s => h("option", { value: s.id, selected: s.id === (t.source?.connectionId || sel) }, `${s.name} (${(STATUS[s.status] || "Not connected").toLowerCase()})`)));
  const load = () => { const s = sources.find(x => x.id === pickS.value); if (!s) return body.replaceChildren(h("p", {}, "Add a source first.")); if (s.status !== "connected") return body.replaceChildren(h("p", {}, s.status === "simulated" ? "Stop simulating this source to browse its points." : "This source is not connected, so its points cannot be listed."));
    body.replaceChildren(points(s, { choose: attempt(async k => { const m = await api(`sources/${s.id}/meta?node=` + encodeURIComponent(k.nodeId)); adopt(t, m); t.source = pointSource(s, k); delete t.calc; await save(); d.close(); frame(); toast(`${t.name} now reads from ${s.name}`); }) }).box); };
  const d = dialog(h("div", { style: "display:grid;gap:14px" }, h("h2", {}, `Choose a point for ${t.name}`), h("label", {}, "Source", pickS), body, h("div.row", {}, h("button", { onclick: () => d.close() }, "Cancel")))); d.classList.add("big"); load();
}
function newTag() {
  const d = dialog(h("form", { onsubmit: e => { e.preventDefault(); const name = new FormData(e.target).get("name").trim(); if (!name) return; if (project.tags.some(t => t.name.toLowerCase() === name.toLowerCase())) return toast(`There is already a tag called ${name}.`);
    attempt(async () => { const t = { id: newId(), name, unit: "", min: null, max: null, writeLevel: "", states: [], source: null }; project.tags.push(t); await save(); d.close(); frame(); mapTag(t); })(); } },
    h("h2", {}, "New tag"), field("Name", { name: "name", required: true, maxLength: 120, placeholder: "TK101.Level" }), h("div.row", {}, h("button.main", {}, "Create tag"), h("button", { type: "button", onclick: () => d.close() }, "Cancel"))));
}
function setValue(t) {
  const now = h("td.v", { style: "border:0;padding:0" }), err = h("p.err", { hidden: true, role: "alert" }), src = sourceOf(t), sim = src?.simulate || src?.builtin, bool = t.source.dataType === "Boolean", opts = t.states?.length ? t.states.map(x => [bool ? !!x.value : x.value, x.name]) : bool ? [[true, "On"], [false, "Off"]] : null;
  const input = opts ? h("select", { name: "v" }, opts.map(([v, n]) => h("option", { value: String(v), selected: v === live[t.id]?.v }, n))) : h("input", { name: "v", required: true, value: live[t.id]?.v ?? "", ...(/^(U?Int|S?Byte|Float|Double)/.test(t.source.dataType) ? { type: "number", step: "any", min: t.min ?? undefined, max: t.max ?? undefined } : {}) });
  const keep = painters.get(t.id), both = x => { keep?.(x); paint(now, x, t); }; painters.set(t.id, both); both(live[t.id]);
  const d = dialog(h("form", { onsubmit: async e => { e.preventDefault(); const b = e.target.querySelector("button.main"); b.disabled = true; err.hidden = true; const v = input.value; try { await send(t.id, bool ? v === "true" : opts || input.type === "number" ? Number(v) : v); d.close(); toast(`${t.name} set to ${opts ? opts.find(o => String(o[0]) === v)[1] : v} on ${src.name}`); } catch (x) { err.textContent = x.message; err.hidden = false; b.disabled = false; } } },
    h("h2", {}, `Set ${t.name}`), h("p", {}, sim ? `${src.name} is simulated, so no controller is affected.` : `This changes the value on ${src.name}, the real controller or server.`), h("table", {}, h("tbody", {}, h("tr", {}, h("td", { style: "border:0;padding:0 14px 0 0" }, "Value now"), now))),
    h("label", {}, `New value${t.unit ? ", " + t.unit : ""}`, input, t.min !== null && t.min !== undefined && !opts && h("span.hint", { style: "font-weight:400" }, `From ${t.min} to ${t.max}`)), err, h("div.row", {}, h("button.main", {}, `Send to ${src.name}`), h("button", { type: "button", onclick: () => d.close() }, "Cancel"))));
  d.addEventListener("close", () => { if (painters.get(t.id) === both) keep ? painters.set(t.id, keep) : painters.delete(t.id); });
}
function editTag(t) {
  const err = h("p.err", { hidden: true, role: "alert" }), used = project.screens.some(x => x.elements.some(e => [...Object.values(e.bind || {}), ...(e.rules || []).map(r => r.tag)].includes(t.id)));
  const commit = async change => { const back = structuredClone(project); change(); try { await save(); d.close(); frame(); } catch (x) { project = { ...back, rev: project.rev }; err.textContent = x.message; err.hidden = false; } };
  const d = dialog(h("form", { onsubmit: async e => {
    e.preventDefault(); const f = new FormData(e.target);
    if (f.get("min") !== "" && f.get("max") !== "" && +f.get("min") >= +f.get("max")) { err.textContent = "The lowest value must be below the highest."; err.hidden = false; return; }
    const n = k => f.get(k) === "" || f.get(k) === null ? null : +f.get(k), calc = f.get("calc").trim(); if ((n("rawMin") === null) !== (n("rawMax") === null)) { err.textContent = "Enter both ends of the raw range, or neither."; err.hidden = false; return; }
    if (calc) try { const r = await api("formula", { calc }); if (r.missing.length) throw new Error(`There is no tag called ${r.missing.join(" or ")}.`); } catch (x) { err.textContent = x.message; err.hidden = false; return; }
    commit(() => { project.tags = project.tags.map(x => x.id === t.id ? { ...x, calc, ...(calc && { source: null }), rawMin: n("rawMin"), rawMax: n("rawMax"), bit: n("bit"), index: n("item") === null ? null : n("item") - 1, log: f.get("log") === "on", description: f.get("description"), name: f.get("name").trim(), unit: f.get("unit"), min: f.get("min") === "" ? null : +f.get("min"), max: f.get("max") === "" ? null : +f.get("max"), writeLevel: f.get("writeLevel") } : x); });
  } }, h("h2", {}, t.name), h("div.row", {}, h("span.hint", {}, t.calc ? "Calculated from other tags" : t.source ? `${sourceOf(t)?.name || "Unknown source"}, ${t.source.path || t.source.nodeId}` : "No source yet"), h("button.plain", { type: "button", onclick: () => { d.close(); mapTag(t); } }, t.source ? "Change" : "Choose a point")), field("Name", { name: "name", value: t.name, required: true }),
    h("div.two", {}, field("Unit", { name: "unit", value: t.unit || "" }), field("Lowest value", { name: "min", type: "number", step: "any", value: t.min ?? "" }), field("Highest value", { name: "max", type: "number", step: "any", value: t.max ?? "" })),
    h("label", {}, "Who can send commands", h("select", { name: "writeLevel" }, h("option", { value: "" }, "Nobody, view only"), LEVELS.map(l => h("option", { value: l, selected: t.writeLevel === l }, l === "manager" ? "Manager" : cap(l) + " and above")))),
    h("p.hint", {}, "Levels and bars fill from the lowest to the highest value. Commands outside them are refused."),
    h("details", { open: !!(t.calc || t.rawMin != null || t.bit != null || t.index != null) }, h("summary", {}, "Formula, scaling and history"), h("div", { style: "display:grid;gap:14px;padding-top:10px" }, field("Formula", { name: "calc", value: t.calc || "", placeholder: "({TK101.Level} + {TK102.Level}) / 2", maxLength: 2000 }, "Instead of a source. Tag names go in braces. You can use + - * / %, comparisons, and, or, not, min, max, abs, round, sqrt and if(test, yes, no)."),
      h("div.two", {}, field("Raw value at the lowest", { name: "rawMin", type: "number", step: "any", value: t.rawMin ?? "" }), field("Raw value at the highest", { name: "rawMax", type: "number", step: "any", value: t.rawMax ?? "" }, "For example 4 to 20 for a 4 to 20 mA signal.")), h("div.two", {}, field("One bit of a word", { name: "bit", type: "number", min: 0, max: 31, value: t.bit ?? "" }, "0 is the lowest bit."), field("One item of a list", { name: "item", type: "number", min: 1, max: 32, value: t.index != null ? t.index + 1 : "" })),
      field("Description", { name: "description", value: t.description || "" }), h("label.tick", {}, h("input", { type: "checkbox", name: "log", checked: t.log !== false }), "Keep history for trends once deployed"))), err,
    h("div.row", {}, h("button.main", {}, "Save tag"), h("button", { type: "button", onclick: () => d.close() }, "Cancel"), h("button", { type: "button", style: "margin-left:auto", onclick: () => confirm(`Remove ${t.name}?${used ? " Symbols on your screens use it and will lose their value, and its alarms are removed." : ""}`) && commit(() => { project.tags = project.tags.filter(x => x.id !== t.id); project.alarms = (project.alarms || []).filter(a => a.tag !== t.id); }) }, "Remove tag"))));
}

// ---------- people ----------
const CAN = { operator: "Sees the deployed screens, acknowledges alarms, sends operator commands", supervisor: "Also changes supervisor setpoints, shelves alarms and sees the log", engineer: "Also builds and deploys, and takes alarms out of service", manager: "Also adds people and sets security levels" };
async function peoplePage() {
  const main = document.getElementById("main"); let list; try { list = await api("users"); } catch (e) { return toast(e.message); }
  if (page !== "people") return;
  const levels = v => LEVELS.map(l => h("option", { value: l, selected: l === v }, cap(l)));
  const run = (path, body, done) => attempt(async () => { try { await api(path, body()); toast(done); } finally { const r = await api("me"); if (!r.user || r.user.level !== me.level) start(); else frame(); } });
  main.append(h("section.wide", {}, h("h1", {}, "People"), h("div.box", {}, h("table", {}, h("thead", {}, h("tr", {}, ["Name", "Security level", ""].map(x => h("th", { scope: "col" }, x)))), h("tbody", {}, list.map(u => {
    const s = h("select", { "aria-label": `Security level for ${u.name}`, style: "max-width:200px", onchange: () => run("users/change", () => ({ name: u.name, level: s.value }), `${u.name} is now ${s.value}`)() }, levels(u.level));
    return h("tr", {}, h("th", { scope: "row", style: "font-weight:600" }, u.name), h("td", {}, s), h("td", {}, h("button.plain", { onclick: () => confirm(`Remove ${u.name}?`) && run("users/remove", () => ({ name: u.name }), `Removed ${u.name}`)() }, "Remove")));
  })))), h("h2", {}, "What each level can do"), h("div.box", {}, h("table", {}, h("tbody", {}, LEVELS.map(l => h("tr", {}, h("th", { scope: "row", style: "font-weight:600" }, cap(l)), h("td", {}, CAN[l]))))))),
    fold(h("section.side", {}, h("h2", {}, "Add a person"), h("form", { onsubmit: e => { e.preventDefault(); const f = new FormData(e.target); attempt(async () => { await api("users", { name: f.get("name"), level: f.get("level"), password: f.get("password") }); toast(`Added ${f.get("name")}`); frame(); })(); } },
      field("Name", { name: "name", required: true, autocomplete: "off" }), h("label", {}, "Security level", h("select", { name: "level" }, levels("operator"))), field("Password", { name: "password", type: "password", required: true, autocomplete: "new-password" }, "At least 10 characters."), h("button.main", {}, "Add person"))), "people", "Add a person", "right").el);
}
onSignedOut(() => { if (me) { me = null; start(); } });
start().catch(e => toast(e.message));
