// Run mode: the screens as operators see them. The builder shows the draft here,
// the operator address shows the deployed version.
import { h, toast, dialog, api, attempt, download, csvText, win, kept } from "./ui.js";
import { faceplateFor, resolve, unitOf, isPattern } from "./faceplates.js";
import { SYMBOLS, PRIORITY, PALETTE, s, draw, slots, tagsOf, isPath, bounds } from "./symbols.js";
import { chart, PENS } from "./trend.js";
import { show, squash } from "./format.js";

const LEVELS = ["operator", "supervisor", "engineer", "manager"], rank = l => LEVELS.indexOf(l), cap = t => t[0].toUpperCase() + t.slice(1);
const time = t => t ? new Date(t).toLocaleTimeString([], { hour12: false }) : "", when = t => new Date(t).toLocaleString([], { dateStyle: "short", timeStyle: "medium", hour12: false });
const STATES = { new: "Active, not acknowledged", acked: "Active, acknowledged", gone: "Cleared, not acknowledged", shelved: "Shelved", suppressed: "Suppressed by design", out: "Out of service" }, ORDER = { new: 0, gone: 1, acked: 2, shelved: 3, suppressed: 4, out: 5 };
const byUrgency = (a, b) => ORDER[a.state] - ORDER[b.state] || a.priority - b.priority || (b.at || 0) - (a.at || 0), alive = a => ORDER[a.state] < 3, unacked = a => a.state === "new" || a.state === "gone";
let silenced = new Set(), place = null; // kept while moving between Design and Run

export function openRuntime(root, ctx) {
  const P = () => ctx.project, tagMap = new Map(P().tags.map(t => [t.id, t])), may = l => rank(ctx.me.level) >= rank(l);
  let list = ctx.alarms(), page = "screen", screen = null, mounted = null, wins = [], closed = false, folded = kept("alarms") === true, menuOpen = false, pageUpdate = null, histories = new Map();
  const bar = h("section.banner", { "aria-label": "Alarms" }), nav = h("nav.runnav", { "aria-label": "Screens" }), area = h("div.runarea"), body = h("div.runbody", {}, area), foot = h("footer.runfoot");
  root.classList.add("run"); root.replaceChildren(bar, nav, body, foot);

  // ---------- values ----------
  const data = id => { const tag = tagMap.get(id); if (!tag) return null; if (!tag.source && !tag.calc) return { tag, q: "none" }; const x = ctx.value(id); return x ? { tag, q: x.q, v: x.v } : { tag, q: "bad", v: null }; };
  data.hist = id => histories.get(id) || [];
  // The faceplate a symbol opens, with its tags filled in. One made for the kind only opens when most of its tags exist.
  const byName = new Map(P().tags.map(t => [squash(t.name), t.id])), plates = new Map(), tagName = id => tagMap.get(id)?.name;
  function plateOf(e) {
    const fp = faceplateFor(e, P().screens), unit = fp && unitOf(e, tagName); if (!unit) return null; const key = `${fp.id} ${unit}`;
    if (!plates.has(key)) { const elements = resolve(fp.elements, unit, byName), all = new Set(elements.flatMap(tagsOf).filter(Boolean)), ids = [...all].filter(i => !isPattern(i)); plates.set(key, { key, fp, unit, elements, ids, fits: ids.length >= all.size * .6 }); }
    const p = plates.get(key); return p.fits || e.props.click === "faceplate" || e.type === "button" ? p : null;
  }
  const relatedTo = e => isPath(e) || SYMBOLS[e.type]?.plain ? tagsOf(e) : [...tagsOf(e), ...(plateOf(e)?.ids || [])], screenTags = new Map();
  const tagsOn = x => { if (!screenTags.has(x.id)) screenTags.set(x.id, new Set(x.elements.flatMap(relatedTo))); return screenTags.get(x.id); };
  const alarmsOf = id => list.filter(a => a.tag === id);
  async function loadHistory(scr, minutes) {
    const ids = [...new Set(scr.flatMap(x => x.elements).filter(e => e.type === "trend").flatMap(e => Object.values(e.bind || {})))]; const most = minutes || Math.max(10, ...scr.flatMap(x => x.elements).filter(e => e.type === "trend").map(e => +e.props.minutes || 10));
    for (let i = 0; i < ids.length; i += 8) try { const r = await api(`history?scope=${ctx.scope}&tags=${ids.slice(i, i + 8).join(",")}&from=${Date.now() - most * 60000}`); for (const [id, x] of Object.entries(r)) histories.set(id, x.points); } catch { /* the chart starts empty */ }
    mounted?.update(new Set(ids)); wins.forEach(p => p.view?.update(new Set(ids)));
  }
  function note(ids) { const now = Date.now(); for (const id of ids) { const x = ctx.value(id), l = histories.get(id); if (l) { const v = x?.q === "good" && (typeof x.v === "number" || typeof x.v === "boolean") ? Number(x.v) : null, z = l.at(-1); if (z && z[1] !== null && v !== null && now - z[0] > 1500) l.push([now - 1, z[1]]); l.push([now, v]); if (l.length > 5000) l.splice(0, 1000); } } }

  // ---------- a live picture of one screen ----------
  function mount(scr, box, filled) { // filled: the elements of a faceplate, with its tags in place
    const layers = []; for (let x = scr, seen = new Set(); x && !seen.has(x.id); x = P().screens.find(q => q.id === x.base)) { seen.add(x.id); layers.unshift(x); }
    const all = filled || layers.flatMap(x => x.elements), related = new Map(all.map(e => [e.id, relatedTo(e)])), byId = new Map(all.map(e => [e.id, e])), svg = s("svg", { class: "live", viewBox: `0 0 ${scr.width} ${scr.height}`, "aria-label": scr.name, role: "group" }, s("rect", { width: scr.width, height: scr.height, fill: scr.background })), users = new Map();
    for (const e of all) for (const t of tagsOf(e)) { if (!users.has(t)) users.set(t, new Set()); users.get(t).add(e.id); }
    const act = e => e.type === "button" || e.type === "setpoint" || ["screen", "faceplate"].includes(e.props.click) || (e.props.click !== "none" && !isPath(e) && Object.keys(e.bind || {}).length > 0);
    const make = e => { const g = draw(e, data, { alarms: alarmsOf, related: related.get(e.id) }); if (act(e)) { g.setAttribute("tabindex", 0); g.setAttribute("role", "button"); g.setAttribute("aria-label", nameOf(e)); g.classList.add("can"); const b = bounds(e); g.prepend(s("rect", { x: b.x - 6, y: b.y - 6, width: b.w + 12, height: b.h + (SYMBOLS[e.type]?.plain ? 12 : 60), fill: "transparent" })); if (e.type === "button" && !allowed(e)) g.setAttribute("opacity", .55); } return g; };
    const nodes = new Map(); for (const e of all) { const g = make(e); nodes.set(e.id, g); svg.append(g); }
    const redraw = ids => { for (const id of ids) { const old = nodes.get(id), g = make(byId.get(id)), had = document.activeElement === old; old.replaceWith(g); nodes.set(id, g); if (had) g.focus({ preventScroll: true }); } };
    let down = null; const at = ev => document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.("[data-id]")?.dataset.id;
    // Values can redraw a symbol between press and release, so compare which symbol it was, not which drawing.
    svg.addEventListener("pointerdown", ev => { down = ev.button === 0 ? at(ev) : null; }); svg.addEventListener("pointerup", ev => { const e = down && down === at(ev) && byId.get(down); down = null; if (e && act(e)) activate(e); });
    svg.addEventListener("keydown", ev => { if (ev.key !== "Enter" && ev.key !== " ") return; const e = byId.get(ev.target.closest("[data-id]")?.dataset.id); if (e && act(e)) { ev.preventDefault(); activate(e); } });
    box.append(svg);
    const trends = all.filter(e => e.type === "trend").map(e => e.id);
    return { scr, layers, alarms(tags) { redraw(all.filter(e => related.get(e.id).some(t => tags.has(t))).map(e => e.id)); }, update(tags) { const ids = new Set(); for (const t of tags) for (const id of users.get(t) || []) ids.add(id); redraw(ids); }, tick() { redraw(trends); }, box: id => nodes.get(id)?.getBoundingClientRect() };
  }
  const nameOf = e => e.props.label || e.props.text || (e.props.letters ? `${e.props.letters}-${e.props.loop}` : "") || tagMap.get(Object.values(e.bind || {})[0])?.name || SYMBOLS[e.type]?.name || "Symbol";
  const allowed = e => { if (["screen", "faceplate"].includes(e.props.action)) return true; const t = tagMap.get(e.bind?.command); return !!t?.writeLevel && may(t.writeLevel); };

  // ---------- moving around ----------
  const scr = id => P().screens.find(x => x.id === id);
  function go(id) {
    const x = scr(id); if (!x) return toast("That screen is not in this project."); if (x.popup) return openScreen(x);
    page = "screen"; screen = x; place = { page, screen: id }; pageUpdate = null; const box = h("div.runview"); area.replaceChildren(box); mounted = mount(x, box); tabs(); loadHistory(mounted.layers);
  }
  // ---------- windows over the screen: faceplates, pop-up screens and equipment panels ----------
  // near: the symbol that was clicked, so the window opens on the other side of the screen.
  function openWin(key, title, content, w, near, rest) {
    const old = wins.find(q => q.key === key); if (old) { old.win.raise(); return null; }
    const r = near && mounted?.box(near.id), side = r && r.left + r.width / 2 > innerWidth / 2 ? "left" : "right", p = { key, ...rest };
    p.win = win(body, title, content, { w, side, onclose: () => { wins = wins.filter(q => q !== p); } }); wins.push(p); return p;
  }
  function openScreen(x) { const box = h("div"), p = openWin(x.id, x.name, box, Math.min(x.width, body.clientWidth - 60)); if (!p) return; p.view = mount(x, box); loadHistory(p.view.layers); }
  function openPlate(e) {
    const q = plateOf(e); if (!q) return toast("That faceplate is not in this project."); const box = h("div"), alarmBox = h("div.winalarms"), k = Math.min(1.15, Math.max(.62, (body.clientHeight - 60) / q.fp.height));
    const p = openWin(q.key, q.unit, [box, alarmBox], q.fp.width * k, e, { tags: new Set(q.ids), marks: () => alarmRows(alarmBox, q.ids) }); if (!p) return;
    p.view = mount(q.fp, box, q.elements); p.marks(); loadHistory([{ elements: q.elements }]);
  }
  const escape = ev => { if (ev.key === "Escape" && wins.length && !document.querySelector("dialog[open]")) wins.reduce((a, b) => +a.win.el.style.zIndex > +b.win.el.style.zIndex ? a : b).win.close(); }; document.addEventListener("keydown", escape);
  function open(p, extra) { page = p; place = { page }; mounted = null; const box = h("div.runpage"); area.replaceChildren(box); tabs(); pageUpdate = { alarms: alarmPage, trends: trendPage, log: logPage }[p](box, extra) || null; }
  const strip = h("div.strip"), menu = h("div.menu"), right = h("div.navend"); nav.append(menu, strip, right);
  const listed = () => P().screens.filter(x => !x.popup && !x.faceplate).map((x, i) => ({ x, i })).sort((a, b) => (a.x.level || 2) - (b.x.level || 2) || a.i - b.i).map(q => q.x);
  function tabs() {
    const n = list.filter(unacked).length, b = (name, on, fn, extra) => h("button", { "aria-current": on && "page", onclick: fn }, name, extra), here = x => page === "screen" && screen === x, all = listed();
    menu.replaceChildren(b("Screens", false, () => { menuOpen = !menuOpen; tabs(); }), menuOpen ? h("div.menulist", {}, all.map(x => b(x.name, here(x), () => { menuOpen = false; go(x.id); }, mark(x)))) : ""); menu.firstChild.setAttribute("aria-expanded", menuOpen); menu.hidden = all.length < 5;
    const from = strip.scrollLeft; strip.replaceChildren(...all.map(x => b(x.name, here(x), () => go(x.id), mark(x)))); strip.scrollLeft = from; const cur = strip.querySelector("[aria-current]"); if (cur && (cur.offsetLeft < strip.scrollLeft || cur.offsetLeft + cur.offsetWidth > strip.scrollLeft + strip.clientWidth)) strip.scrollLeft = cur.offsetLeft - 60;
    right.replaceChildren(...[folded && chip(), ctx.full() && ctx.simulated().length > 0 && h("span.simchip", { title: `Simulated: ${ctx.simulated().join(", ")}` }, "Simulated values"), b("Trends", page === "trends", () => open("trends")), b(n ? `Alarms (${n})` : "Alarms", page === "alarms", () => open("alarms")), may("supervisor") && b("Log", page === "log", () => open("log")), b(ctx.full() ? "Exit full area" : "Full area", false, () => { ctx.full(!ctx.full()); tabs(); })].filter(Boolean));
  }
  const shut = ev => { if (menuOpen && !menu.contains(ev.target)) { menuOpen = false; tabs(); } }; document.addEventListener("pointerdown", shut);
  // The worst alarm on a screen shows on its button, so trouble elsewhere is not missed.
  function mark(x) { const ids = tagsOn(x), a = list.filter(q => alive(q) && ids.has(q.tag)).sort((p, q) => p.priority - q.priority)[0]; return a && num(a.priority); }
  const num = p => h("b.pri", { style: `background:${PRIORITY[p].color};color:${PRIORITY[p].ink}`, title: `${PRIORITY[p].name} priority` }, p);

  // ---------- commands ----------
  const literal = (t, v) => { if (t.source?.dataType === "Boolean" || t.bit !== null && t.bit !== undefined) return ["1", "true", "on"].includes(String(v).toLowerCase()); const n = Number(v); return v !== "" && Number.isFinite(n) ? n : v; };
  const blocked = t => !t ? "No tag is linked to this yet." : !t.writeLevel ? `${t.name} is view only.` : !may(t.writeLevel) ? `This needs the ${t.writeLevel} level or higher.` : "";
  function ask(title, text, yes, t, v, extra) {
    const err = h("p.err", { hidden: true, role: "alert" }), b = h("button.main", { onclick: async () => { b.disabled = true; err.hidden = true; try { await ctx.send(t.id, v()); d.close(); toast(`${yes}: sent`); } catch (e) { err.textContent = e.message; err.hidden = false; b.disabled = false; } } }, yes);
    const d = dialog(h("div", { style: "display:grid;gap:14px" }, h("h2", {}, title), text && h("p", {}, text), extra, err, h("div.row", {}, b, h("button", { onclick: () => d.close() }, "Cancel")))); return { d, b };
  }
  function setValue(t) {
    const no = blocked(t); if (no) return toast(no); const x = ctx.value(t.id), bool = t.source?.dataType === "Boolean", opts = t.states?.length ? t.states.map(q => [q.value, q.name]) : bool ? [[1, "On"], [0, "Off"]] : null, number = !opts && /^(U?Int|S?Byte|Float|Double)/.test(t.source?.dataType || "");
    const input = opts ? h("select", {}, opts.map(([v, n]) => h("option", { value: v, selected: Number(v) === Number(x?.v) }, n))) : h("input", { value: x?.v ?? "", ...(number && { type: "number", step: "any" }) });
    const { d, b } = ask(`Set ${t.name}`, `Now ${x?.q === "good" ? show(x.v, t) : "not known"}.`, "Set value", t, () => { if (number) { const v = input.value.trim(); if (v === "" || !Number.isFinite(Number(v))) throw new Error("Enter a number."); if (t.min !== null && +v < t.min || t.max !== null && +v > t.max) throw new Error(`Enter a value from ${t.min ?? "any"} to ${t.max ?? "any"}.`); } return literal(t, input.value); }, h("label", {}, `New value${t.unit ? ", " + t.unit : ""}`, input, number && t.min !== null && t.max !== null && h("span.hint", { style: "font-weight:400" }, `From ${t.min} to ${t.max}`)));
    input.addEventListener("keydown", e => { if (e.key === "Enter") b.click(); }); input.focus(); input.select?.(); return d;
  }
  function activate(e) {
    if (e.type === "setpoint") return setValue(tagMap.get(e.bind?.setpoint));
    if (e.type === "button") {
      if (e.props.action === "screen") return go(e.props.screen); if (e.props.action === "faceplate") return openPlate(e);
      const ready = e.bind?.permit && ctx.value(e.bind.permit); if (e.bind?.permit && !(ready?.q === "good" && ready.v)) return toast(`${e.props.text || "This"} is not available now: ${tagMap.get(e.bind.permit)?.name || "its condition"} is off.`);
      const t = tagMap.get(e.bind?.command), no = blocked(t); if (no) return toast(no); const x = ctx.value(t.id); if (e.props.action === "toggle" && x?.q !== "good") return toast(`${t.name} has no good value, so it cannot be switched.`);
      const v = e.props.action === "toggle" ? (typeof x.v === "boolean" ? !x.v : x.v ? 0 : 1) : literal(t, e.props.value), label = e.props.text || t.name;
      if (e.props.confirm === false) return ctx.send(t.id, v).then(() => toast(`${label}: sent`), q => toast(q.message)); return void ask(`${label}?`, `This sets ${t.name} to ${show(v, t)}.`, label, t, () => v);
    }
    if (e.props.click === "screen") return go(e.props.target); if (e.type === "trend") return open("trends", Object.values(e.bind)); if (e.props.click === "faceplate" || plateOf(e)) return openPlate(e); openPanel(e);
  }

  // ---------- equipment panel ----------
  function alarmRows(box, tags) { const ids = new Set(tags), a = list.filter(q => ids.has(q.tag)).sort(byUrgency); box.replaceChildren(...(a.length ? [h("h3", {}, "Alarms"), ...a.map(q => h("div.row", {}, num(q.priority), h("span", { style: "flex:1" }, q.message, h("span.hint", { style: "display:block" }, STATES[q.state])), unacked(q) && ackButton([q])))] : [])); }
  function openPanel(e) {
    const list0 = e.type === "component" ? Object.entries(e.bind || {}).map(([k]) => ({ id: k, name: tagMap.get(e.bind[k])?.name || k })) : slots(e.type).filter(q => e.bind?.[q.id] && q.id !== "command").map(q => ({ ...q, name: q.id.startsWith("value") ? tagMap.get(e.bind[q.id])?.name.split(".").pop() || q.name : q.name })), name = nameOf(e), kind = SYMBOLS[e.type]?.name;
    const box = h("div.panel"), rows = h("dl"), alarmBox = h("div", { style: "display:grid;gap:8px" }), mini = h("div"), first = list0.map(q => tagMap.get(e.bind[q.id])).find(t => t && !/String|DateTime|Boolean| list/.test(t.source?.dataType || "") && (t.source || t.calc));
    const words = SYMBOLS[e.type]?.cat === "Valves" || ["damper", "diverter"].includes(e.type) ? ["Open", "Close"] : e.type === "breaker" ? ["Close", "Open"] : ["Start", "Stop"], cmd = tagMap.get(e.bind?.command), sp = tagMap.get(e.bind?.setpoint), buttons = [];
    if (cmd) { const no = blocked(cmd), send = (v, w) => ask(`${w} ${name}?`, "", `${w} ${name}`, cmd, () => v); if (cmd.states?.length && cmd.source?.dataType !== "Boolean") buttons.push(h("button", { disabled: !!no, onclick: () => setValue(cmd) }, "Send a command")); else buttons.push(...words.map((w, i) => h("button", { disabled: !!no, onclick: () => send(cmd.source?.dataType === "Boolean" ? !i : i ? 0 : 1, w) }, w))); if (no) buttons.push(h("p.hint", {}, no)); }
    if (sp) { const no = blocked(sp); buttons.push(h("button", { disabled: !!no, onclick: () => setValue(sp) }, "Change setpoint"), no && no !== blocked(cmd) && h("p.hint", {}, no)); }
    box.append(kind && kind !== name ? h("p.hint", {}, kind) : "", rows, first ? h("div", {}, h("p.hint", {}, `${first.name}, last 10 minutes`), mini) : "", h("div.row", {}, buttons.filter(Boolean)), alarmBox);
    const fill = () => {
      rows.replaceChildren(...list0.flatMap(q => { const x = data(e.bind[q.id]); return [h("dt", {}, q.name), h("dd", { class: x?.q === "good" ? "" : "poor" }, x?.q === "good" ? show(x.v, x.tag, typeof x.v === "number" ? e.props.decimals ?? 1 : undefined) : x?.q === "none" ? "No source" : x?.q === "uncertain" ? `Uncertain, ${show(x.v, x.tag)}` : "Bad")]; }));
      if (first) { const now = Date.now(); mini.replaceChildren(s("svg", { viewBox: "0 0 270 90", style: "width:100%;display:block", role: "img", "aria-label": `Trend of ${first.name}` }, chart([{ tag: { ...first, min: null, max: null }, points: (histories.get(first.id) || []).filter((p, i, l) => (l[i + 1]?.[0] ?? now) > now - 600e3) }], { from: now - 600e3, to: now, w: 270, h: 90, small: true }))); }
    };
    const p = openWin("panel " + e.id, name, box, 320, e, { tags: new Set(Object.values(e.bind || {})), fill, marks: () => alarmRows(alarmBox, tagsOf(e)) }); if (!p) return; fill(); p.marks();
    if (first) api(`history?scope=${ctx.scope}&tags=${first.id}`).then(r => { histories.set(first.id, r[first.id]?.points || []); fill(); }, () => {});
  }

  // ---------- alarms ----------
  const act = (what, items, extra) => attempt(async () => { await ctx.act(what, items.map(a => a.id), extra); })();
  const ackButton = items => h("button", { onclick: () => act("ack", items), "aria-label": items.length === 1 ? `Acknowledge ${items[0].message}` : "Acknowledge all" }, items.length === 1 ? "Acknowledge" : `Acknowledge ${items.length}`);
  const worth = a => a.outside ? a.detail : a.kind === "lost" ? "" : [a.value !== undefined && ["hihi", "hi", "lo", "lolo"].includes(a.kind) ? `${show(a.value, tagMap.get(a.tag), 1)}, limit ${show(a.limit, tagMap.get(a.tag))}` : ""].join("");
  function findAlarm(a) { const x = a.screen || P().screens.find(q => !q.faceplate && !q.popup && tagsOn(q).has(a.tag))?.id; if (x) go(x); else open("alarms"); }
  // Folded, the alarms shrink to one line beside the screen names. The worst one always stays in sight.
  function setFolded(v) { folded = v; kept("alarms", v); banner(); tabs(); }
  const looks = a => { const c = PRIORITY[a.priority], hot = a.state === "new"; return { style: hot ? `background:${c.color};color:${c.ink}` : "", badge: h("b.pri", { class: "pri" + (hot ? " blink" : ""), style: `background:${hot ? c.ink : c.color};color:${hot ? c.color === "#B3261E" ? c.color : "#FFFFFF" : c.ink}` }, a.priority) }; };
  const counted = (live, wait) => live.length ? `${live.length} active, ${wait.length} to acknowledge` : "No active alarms", loudOf = wait => wait.filter(a => a.state === "new" && a.sound !== false && !silenced.has(a.id));
  const quiet = wait => loudOf(wait).length > 0 && h("button", { onclick: () => { wait.forEach(a => silenced.add(a.id)); banner(); tabs(); } }, "Silence");
  function chip() {
    const live = list.filter(alive).sort(byUrgency), wait = live.filter(unacked), a = live[0], l = a && looks(a);
    return h("div.chip", { role: "status", style: l?.style || "" }, l?.badge, a && h("button.link", { title: "Show where it is", onclick: () => findAlarm(a) }, a.message), a && unacked(a) && ackButton([a]), quiet(wait), h("button", { title: "Show the alarm list above the screen", onclick: () => setFolded(false) }, live.length > 1 ? `${live.length} alarms` : "Show alarms"));
  }
  function banner() {
    const live = list.filter(alive).sort(byUrgency), wait = live.filter(unacked), loud = loudOf(wait); bar.hidden = folded;
    bar.replaceChildren(h("div.alarms", {}, live.slice(0, 2).map(a => { const l = looks(a); return h("div.alarm", { style: l.style }, l.badge, h("span", {}, time(a.at)), h("button.link", { title: "Show where it is", onclick: () => findAlarm(a) }, a.message), h("span", {}, worth(a)), a.action && h("span.todo", {}, a.action), a.state !== "new" && h("span", {}, STATES[a.state]), h("span.gap"), unacked(a) && ackButton([a])); }),
      live.length < 1 && h("div.alarm.none", {}, "No active alarms")),
      h("div.count", {}, live.length > 0 && h("span", {}, counted(live, wait)), quiet(wait), live.length > 2 && h("button", { onclick: () => open("alarms") }, "Show all"), h("button", { "aria-label": "Fold the alarm panel", title: "Fold the alarms to one line", onclick: () => setFolded(true) }, "Fold")));
    for (const id of silenced) if (!wait.some(a => a.id === id)) silenced.delete(id); sound(loud);
  }
  let audio = null, beepT = null, urgent = 0;
  function sound(loud) { const p = loud.length ? Math.min(...loud.map(a => a.priority)) : 0; if (p === urgent) return; urgent = p; clearInterval(beepT); if (p) { beep(); beepT = setInterval(beep, { 1: 1200, 2: 2500, 3: 6000 }[p]); } }
  function beep() { // needs a click on the page first, which signing in or choosing Run already is
    try { audio ||= new AudioContext(); if (audio.state === "suspended") audio.resume(); const f = { 1: [880, 660, 880], 2: [660, 660], 3: [520] }[urgent] || []; f.forEach((q, i) => { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * .18; o.frequency.value = q; o.type = "triangle"; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.18, t + .02); g.gain.linearRampToValueAtTime(0, t + .15); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .16); }); } catch { /* no sound on this device */ }
  }
  function shelve(items) {
    const m = h("select", {}, [[5, "5 minutes"], [15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [240, "4 hours"], [480, "8 hours"], [1440, "24 hours"]].map(([v, n]) => h("option", { value: v, selected: v === 30 }, n))), r = h("input", { maxLength: 200, required: true });
    const d = dialog(h("form", { onsubmit: async e => { e.preventDefault(); try { await ctx.act("shelve", items.map(a => a.id), { minutes: +m.value, reason: r.value }); d.close(); } catch (x) { toast(x.message); } } }, h("h2", {}, items.length === 1 ? `Shelve "${items[0].message}"` : `Shelve ${items.length} alarms`), h("p", {}, "It leaves the banner and comes back by itself when the time is up."), h("label", {}, "For", m), h("label", {}, "Reason", r), h("div.row", {}, h("button.main", {}, "Shelve"), h("button", { type: "button", onclick: () => d.close() }, "Cancel"))));
  }
  function alarmPage(box) {
    let view = "now"; const head = h("div.row"), out = h("div", { style: "display:grid;gap:14px" }); box.append(h("h1", {}, "Alarms"), head, out);
    const table = (cols, rows) => h("div.box", {}, h("table", {}, h("thead", {}, h("tr", {}, cols.map(c => h("th", { scope: "col" }, c)))), h("tbody", {}, rows)));
    async function fill() {
      head.replaceChildren(...[["now", "Active"], ["quiet", "Shelved and out of service"], ["past", "History"]].map(([id, n]) => h("button", { "aria-pressed": view === id, onclick: () => { view = id; fill(); } }, n)));
      if (view === "past") {
        let r; try { r = await api("alarm-log"); } catch (e) { return out.replaceChildren(h("p.err", {}, e.message)); } if (view !== "past") return; const tell = v => v === undefined ? "" : show(v, {});
        const cells = e => [when(e.at), e.priority, e.message, cap(e.event), e.tag || e.source || "", tell(e.value), [e.who || e.from || "", e.reason].filter(Boolean).join(": ")];
        out.replaceChildren(h("p", {}, `${r.last10} in the last 10 minutes, ${r.hour} in the last hour, ${r.day} in the last day. ISA-18.2 guidance is about 1 every 10 minutes for each operator, and no more than 2.`), r.often.length && r.often[0][1] > 5 ? h("p", {}, `Most frequent today: ${r.often.map(([m, n]) => `${m} (${n})`).join(", ")}.`) : "", ctx.scope === "draft" ? h("p.hint", {}, "History is kept for the deployed version.") : "",
          r.events.length ? table(["Time", "Priority", "Alarm", "What happened", "Tag or source", "Value", "Who"], r.events.slice(0, 500).map(e => h("tr", {}, cells(e).map((c, i) => h("td", {}, i === 1 && c ? num(c) : c))))) : h("p", {}, "Nothing yet."), h("div.row", {}, h("button", { onclick: () => download("alarm-history.csv", csvText([["time", "priority", "alarm", "event", "tag or source", "value", "who"], ...r.events.map(e => [new Date(e.at).toISOString(), ...cells(e).slice(1)])])) }, "Export history"))); return;
      }
      const rows = list.filter(a => alive(a) === (view === "now")).sort(byUrgency), wait = rows.filter(unacked);
      out.replaceChildren(wait.length > 1 ? h("div.row", {}, ackButton(wait)) : "", rows.length ? table(view === "now" ? ["Priority", "Since", "Alarm", "Value", "What to do", "State", ""] : ["Priority", "Alarm", "State", "Until", "By", "Reason", ""], rows.map(a => {
        const own = !a.outside, shelfable = own && may("supervisor"), service = own && may("engineer");
        return h("tr", {}, h("td", {}, num(a.priority)), view === "now" ? [h("td", {}, time(a.at)), h("td.wrap", {}, h("button.link", { onclick: () => findAlarm(a) }, a.message)), h("td.wrap", {}, worth(a)), h("td.wrap", {}, a.action || ""), h("td", {}, STATES[a.state]), h("td", {}, h("div.row.nowrap", {}, unacked(a) && ackButton([a]), shelfable && h("button", { onclick: () => shelve([a]) }, "Shelve"), service && h("button", { onclick: () => act("out", [a]) }, "Out of service")))]
          : [h("td.wrap", {}, a.message), h("td", {}, STATES[a.state] + (a.active ? ", still active" : "")), h("td", {}, a.until ? time(a.until) : ""), h("td", {}, a.by || ""), h("td.wrap", {}, a.reason || ""), h("td", {}, a.state === "shelved" && may("supervisor") ? h("button", { onclick: () => act("unshelve", [a]) }, "Unshelve") : a.state === "out" && service ? h("button", { onclick: () => act("in", [a]) }, "Return to service") : "")]);
      })) : h("p", {}, view === "now" ? "No active alarms." : "Nothing is shelved, suppressed or out of service."));
    }
    fill(); return { alarms: () => view !== "past" && fill() };
  }

  // ---------- trends ----------
  function trendPage(box, start) {
    let pens = (start || []).filter(id => tagMap.has(id)).slice(0, 4), minutes = 60, fixed = null, result = {}, timer = null, asked = 0;
    const names = h("datalist", { id: "trendtags" }, P().tags.filter(t => t.source || t.calc).map(t => h("option", { value: t.name }))), add = h("input", { placeholder: "Add a tag", "aria-label": "Add a tag", style: "width:240px", onfocus: e => e.target.setAttribute("list", "trendtags"), onchange: e => { const t = P().tags.find(q => q.name.toLowerCase() === e.target.value.trim().toLowerCase()); if (!t) return toast("There is no tag with that name."); e.target.value = ""; if (pens.length > 3) return toast("Four tags fit on one trend. Remove one first."); if (!pens.includes(t.id)) pens.push(t.id); load(); } });
    const legend = h("div.row"), plot = h("div.plot"), local = t => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16), from = h("input", { type: "datetime-local", "aria-label": "From" }), to = h("input", { type: "datetime-local", "aria-label": "To" }), spans = h("div.row"), save = h("button", {}, "Export values"), sim = h("p.hint");
    save.onclick = () => { const [a, b] = range(); location.href = `/api/history.csv?tags=${pens.join(",")}&from=${a}&to=${b}`; };
    box.append(h("h1", {}, "Trends"), names, h("div.row", {}, add, legend), h("div.row", {}, spans, from, to, h("button", { onclick: () => { const a = Date.parse(from.value), b = Date.parse(to.value); if (!(a < b)) return toast("The start must be before the end."); fixed = [a, b]; load(); } }, "Show"), save), plot, sim);
    const range = () => fixed || [Date.now() - minutes * 60000, Date.now()];
    async function load() {
      clearTimeout(timer); const mine = ++asked, [a, b] = range(); if (pens.length) try { const r = await api(`history?scope=${ctx.scope}&tags=${pens.join(",")}&from=${Math.round(a)}&to=${Math.round(b)}`); if (mine !== asked) return; result = r; } catch (e) { if (mine === asked) sim.textContent = e.message; } if (closed || !plot.isConnected && mine > 1) return; paint(); if (!fixed) timer = setTimeout(load, minutes <= 60 ? 2000 : 20000);
    }
    function paint() {
      const [a, b] = range(), w = Math.max(320, plot.clientWidth || 900), H = Math.max(260, Math.min(560, innerHeight - 380)); save.disabled = !pens.length || ctx.scope !== "live";
      spans.replaceChildren(...[[10, "10 minutes"], [60, "1 hour"], [480, "8 hours"], [1440, "1 day"], [10080, "1 week"]].map(([m, n]) => h("button", { "aria-pressed": !fixed && minutes === m, onclick: () => { minutes = m; fixed = null; load(); } }, n)));
      if (!fixed && document.activeElement !== from && document.activeElement !== to) { from.value = local(a); to.value = local(b); }
      legend.replaceChildren(...pens.map((id, i) => { const t = tagMap.get(id), x = ctx.value(id); return h("span.pen", {}, s("svg", { width: 26, height: 10, "aria-hidden": "true" }, s("path", { d: "M0 5H26", stroke: PENS[i][0], "stroke-width": 3, "stroke-dasharray": PENS[i][1] })), `${t.name} ${x?.q === "good" ? show(x.v, t, typeof x.v === "number" ? 1 : undefined) : "Bad"}`, h("button.plain", { "aria-label": `Remove ${t.name}`, onclick: () => { pens = pens.filter(q => q !== id); load(); } }, "Remove")); }));
      plot.replaceChildren(pens.length ? s("svg", { width: w, height: H, role: "img", "aria-label": `Trend of ${pens.map(id => tagMap.get(id).name).join(", ")}` }, chart(pens.map(id => ({ tag: tagMap.get(id), points: result[id]?.points || [] })), { from: a, to: b, w, h: H })) : h("p", {}, "Add up to four tags to compare them."));
      sim.textContent = [pens.length > 1 && "With several tags, the scale shows each one as a share of its own range.", pens.some(id => result[id]?.simulated) && "Some of these values are simulated.", ctx.scope === "draft" && "The draft keeps only recent values. Long history is kept for the deployed version."].filter(Boolean).join(" ");
    }
    load(); return { close: () => { asked++; clearTimeout(timer); } };
  }

  // ---------- log ----------
  function logPage(box) {
    const out = h("div"); box.append(h("h1", {}, "Commands and changes"), out);
    api("log").then(r => { const cells = e => [when(e.at), `${e.who}, ${e.level}`, e.change || (e.simulation ? `Simulation ${e.simulation}` : e.tag), e.source || "", e.tag ? show(e.before ?? null, {}) : "", e.tag ? show(e.value ?? null, {}) : "", e.tag ? (e.result === "written" ? "Sent" : e.result) + (e.simulated ? ", simulated" : "") : ""], cols = ["Time", "Who", "Tag or change", "Source", "Before", "After", "Result"];
      out.replaceChildren(r.length ? h("div", { style: "display:grid;gap:14px" }, h("div.box", {}, h("table", {}, h("thead", {}, h("tr", {}, cols.map(c => h("th", { scope: "col" }, c)))), h("tbody", {}, r.slice(0, 500).map(e => h("tr", {}, cells(e).map(c => h("td.wrap", {}, c))))))), h("div.row", {}, h("button", { onclick: () => download("command-log.csv", csvText([cols, ...r.map(e => [e.at, ...cells(e).slice(1)])])) }, "Export log"))) : h("p", {}, "Nothing yet.")); }, e => out.replaceChildren(h("p.err", {}, e.message)));
  }

  // ---------- running ----------
  const clock = h("span"), srcs = h("span.row"); foot.append(srcs, h("span.gap"), ctx.release && h("span", {}, `Version ${ctx.release}`), h("span", {}, `${ctx.me.name}, ${ctx.me.level}`), clock);
  function sources() { srcs.replaceChildren(...ctx.sources().filter(x => P().tags.some(t => t.source?.connectionId === x.id)).map(x => h("span", { class: "source" + (x.status === "connected" ? "" : " off") }, `${x.name}: ${{ connected: "connected", simulated: "simulated", off: "off", connecting: "connecting" }[x.status] || "not connected"}`))); }
  const second = setInterval(() => { clock.textContent = new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "medium", hour12: false }); mounted?.tick(); wins.forEach(p => { p.view?.tick(); p.fill?.(); }); }, 1000);
  banner(); tabs(); sources(); const was = place; if (was && was.page !== "screen") open(was.page); else go(scr(was?.screen) && !scr(was.screen).popup && !scr(was.screen).faceplate ? was.screen : P().home);
  return {
    dirty: () => false, sources,
    values(ids) { note(ids); mounted?.update(ids); wins.forEach(p => { p.view?.update(ids); if (p.fill && ids.some(i => p.tags.has(i))) p.fill(); }); }, simulated: () => tabs(),
    alarms(next) { const ids = new Set([...list, ...next].map(a => a.tag)); list = next; banner(); tabs(); mounted?.alarms(ids); wins.forEach(p => { p.view?.alarms(ids); p.marks?.(); }); pageUpdate?.alarms?.(); },
    close() { closed = true; clearInterval(second); clearInterval(beepT); audio?.close(); pageUpdate?.close?.(); wins = []; document.removeEventListener("keydown", escape); document.removeEventListener("pointerdown", shut); document.querySelectorAll("dialog").forEach(d => d.close()); root.classList.remove("run"); }
  };
}
