// Builder pages: alarm setup, custom components, deploying and exporting.
import { h, toast, dialog, api, attempt, newId, download, pickFile, csvText, readCsv, fold } from "./ui.js";
import { isPattern } from "./faceplates.js";
import { PRIORITY, SYMBOLS, s, draw, tagsOf, slots } from "./symbols.js";
import { readSvg, template, drawComponent, nameFor } from "./components.js";
import { show } from "./format.js";

const field = (label, input, hint) => h("label", {}, label, input, hint && h("span.hint", { style: "font-weight:400" }, hint));
const table = (cols, rows, cls = "") => h("div.box", { className: "box " + cls }, h("table", {}, h("thead", {}, h("tr", {}, cols.map(c => h("th", { scope: "col" }, c)))), h("tbody", {}, rows)));
export const KINDS = { hihi: "rises above, very high", hi: "rises above, high", lo: "falls below, low", lolo: "falls below, very low", on: "turns on", off: "turns off", bad: "has a bad value", lost: "stops answering" };
const LIMIT = ["hihi", "hi", "lo", "lolo"];

// ---------- alarms ----------
export function alarmsPage(root, ctx) {
  const P = ctx.project; P.alarms ||= []; const tagOf = id => P.tags.find(t => t.id === id), what = a => a.kind === "lost" ? ctx.sources.find(x => x.id === a.source)?.name || "Unknown source" : tagOf(a.tag)?.name || "";
  const cond = a => LIMIT.includes(a.kind) ? `${a.kind.startsWith("h") ? "Above" : "Below"} ${show(a.limit, tagOf(a.tag))}` : { on: "On", off: "Off", bad: "Bad value", lost: "Stops answering" }[a.kind];
  const count = [1, 2, 3].map(p => P.alarms.filter(a => a.priority === p).length), n = P.alarms.length, list = [...P.alarms].sort((a, b) => a.priority - b.priority || what(a).localeCompare(what(b), "en", { numeric: true }));
  const swatch = p => h("b.pri", { style: `background:${PRIORITY[p].color};color:${PRIORITY[p].ink}` }, p);
  root.append(h("section.wide", {}, h("div.row.apart", {}, h("h1", {}, n ? `${n} alarm${n > 1 ? "s" : ""}` : "No alarms yet"), h("div.row", {}, h("button", { onclick: attempt(importAlarms) }, "Import list"), n > 0 && h("button", { onclick: exportAlarms }, "Export list"), h("button.main", { onclick: () => edit() }, "Add an alarm"))),
    n ? h("p", {}, `${count[0]} high, ${count[1]} medium, ${count[2]} low.`, n >= 20 && count[0] / n > .05 ? ` That is ${Math.round(count[0] / n * 100)} % high priority. ISA-18.2 guidance is about 5 % high, 15 % medium and 80 % low, so that the urgent ones stand out.` : "") : h("p", {}, "Set a limit on a tag and operators are told when it is passed. Give every alarm something the operator should do about it. If there is nothing to do, it should not be an alarm."),
    n > 0 && table(["Priority", "Tag or source", "Goes off when", "Message", "What the operator should do", ""], list.map(a => h("tr", {}, h("td", {}, swatch(a.priority), " ", PRIORITY[a.priority].name), h("th", { scope: "row", style: "font-weight:600" }, what(a)), h("td", {}, cond(a)), h("td.wrap", {}, a.message), h("td.wrap", {}, a.action || h("span.hint", {}, "Not written yet")), h("td", {}, h("button.plain", { "aria-label": `Edit ${a.message}`, onclick: () => edit(a) }, "Edit"))))),
    h("p.hint", {}, "Alarms a control system raises itself are switched on for each source, under Sources.")));

  function edit(a) {
    const v = a || { kind: "hi", priority: 3, limit: null, deadband: 0, delay: 0, message: "", action: "", screen: "", suppressTag: "", sound: true }, err = h("p.err", { hidden: true, role: "alert" });
    const names = h("datalist", { id: "alarmtags" }, P.tags.map(t => h("option", { value: t.name }))), tagIn = (id, hint) => h("input", { value: tagOf(id)?.name || "", placeholder: hint, onfocus: e => e.target.setAttribute("list", "alarmtags") });
    const kind = h("select", {}, Object.entries(KINDS).map(([k, t]) => h("option", { value: k, selected: k === v.kind }, k === "lost" ? "a source stops answering" : "a tag " + t))), tag = tagIn(v.tag, "TK101.Level"), src = h("select", {}, ctx.sources.map(x => h("option", { value: x.id, selected: x.id === v.source }, x.name))), sup = tagIn(v.suppressTag, "None");
    const num = (x, min) => h("input", { type: "number", step: "any", value: x ?? "", ...(min !== undefined && { min }) }), limit = num(v.limit), gap = num(v.deadband, 0), delay = num(v.delay, 0), pri = h("select", {}, [1, 2, 3].map(p => h("option", { value: p, selected: p === v.priority }, `${p}, ${PRIORITY[p].name.toLowerCase()}`)));
    const msg = h("input", { value: v.message, maxLength: 200, required: true }), act = h("input", { value: v.action, maxLength: 500 }), scr = h("select", {}, h("option", { value: "" }, "The first screen that shows the tag"), P.screens.map(x => h("option", { value: x.id, selected: x.id === v.screen }, x.name))), snd = h("input", { type: "checkbox", checked: v.sound !== false });
    const tagF = field("Tag", tag), srcF = field("Source", src), limits = h("div.two", {}, field("Limit", limit), field("Gap before it clears", gap, "Stops flickering around the limit.")), fit = () => { const k = kind.value; tagF.hidden = k === "lost"; srcF.hidden = k !== "lost"; limits.hidden = !LIMIT.includes(k); }; kind.onchange = fit; fit();
    const done = async list => { const old = P.alarms; P.alarms = list; try { await ctx.save(); d.close(); ctx.refresh(); } catch (x) { ctx.project.alarms = old; err.textContent = x.message; err.hidden = false; } };
    const d = dialog(h("form", { onsubmit: e => {
      e.preventDefault(); const k = kind.value, t = P.tags.find(q => q.name.toLowerCase() === tag.value.trim().toLowerCase()), st = P.tags.find(q => q.name.toLowerCase() === sup.value.trim().toLowerCase()), bad = m => { err.textContent = m; err.hidden = false; };
      if (k !== "lost" && !t) return bad("Choose a tag from the list."); if (LIMIT.includes(k) && limit.value === "") return bad("Enter a limit."); if (sup.value.trim() && !st) return bad("The tag that suppresses it is not in the list.");
      const x = { id: a?.id || newId(), kind: k, ...(k === "lost" ? { source: src.value } : { tag: t.id }), limit: LIMIT.includes(k) ? +limit.value : null, deadband: +gap.value || 0, delay: +delay.value || 0, priority: +pri.value, message: msg.value.trim(), action: act.value.trim(), screen: scr.value, suppressTag: st?.id || "", sound: snd.checked };
      done(a ? P.alarms.map(q => q === a ? x : q) : [...P.alarms, x]);
    } }, h("h2", {}, a ? "Edit alarm" : "Add an alarm"), names, field("Goes off when", kind), tagF, srcF, limits, h("div.two", {}, field("Wait before alarming (seconds)", delay), field("Priority", pri)), field("Message", msg), field("What the operator should do", act), field("Open this screen", scr), field("Suppress while this tag is on", sup, "For example, a low flow alarm while the pump is stopped on purpose."), h("label.tick", {}, snd, "Play a sound until acknowledged"), err,
      h("div.row", {}, h("button.main", {}, "Save alarm"), h("button", { type: "button", onclick: () => d.close() }, "Cancel"), a && h("button", { type: "button", style: "margin-left:auto", onclick: () => done(P.alarms.filter(q => q !== a)) }, "Remove alarm"))));
  }
  const COLS = ["tag", "source", "kind", "limit", "gap", "delay seconds", "priority", "message", "action", "screen", "suppress while on", "sound"];
  function exportAlarms() { download(`${P.name} alarms.csv`, csvText([COLS, ...list.map(a => [tagOf(a.tag)?.name, a.kind === "lost" ? what(a) : "", a.kind, a.limit, a.deadband, a.delay, a.priority, a.message, a.action, P.screens.find(x => x.id === a.screen)?.name, tagOf(a.suppressTag)?.name, a.sound === false ? "no" : "yes"])])); }
  async function importAlarms() {
    const f = await pickFile(".csv,text/csv"); if (!f) return; const rows = readCsv(f.text), byName = new Map(P.tags.map(t => [t.name.toLowerCase(), t.id])), next = [...P.alarms], skipped = []; let added = 0, changed = 0;
    rows.forEach((r, i) => {
      const k = r.kind?.toLowerCase(), tag = byName.get(r.tag?.toLowerCase()), src = ctx.sources.find(x => x.name === r.source)?.id; if (!KINDS[k] || (k === "lost" ? !src : !tag) || (LIMIT.includes(k) && (r.limit === "" || !Number.isFinite(+r.limit)))) return skipped.push(i + 2);
      const x = { kind: k, ...(k === "lost" ? { source: src } : { tag }), limit: LIMIT.includes(k) ? +r.limit : null, deadband: +r.gap || 0, delay: +r["delay seconds"] || 0, priority: [1, 2, 3].includes(+r.priority) ? +r.priority : 3, message: r.message || `${r.tag || r.source} ${k}`, action: r.action || "", screen: P.screens.find(q => q.name === r.screen)?.id || "", suppressTag: byName.get(r["suppress while on"]?.toLowerCase()) || "", sound: r.sound?.toLowerCase() !== "no" };
      const j = next.findIndex(a => a.kind === k && (k === "lost" ? a.source === src : a.tag === tag)); if (j >= 0) { next[j] = { ...x, id: next[j].id }; changed++; } else { next.push({ ...x, id: newId() }); added++; }
    });
    P.alarms = next; await ctx.save(); ctx.refresh(); toast(`${added} added, ${changed} changed${skipped.length ? `. Rows not used: ${skipped.slice(0, 10).join(", ")}` : ""}`);
  }
}

// ---------- components ----------
const DO = { fill: "fills with a level", color: "changes color when on", darken: "darkens as the value rises", show: "shows only while on", hide: "hides while on", spin: "spins while on", blink: "blinks while on", turn: "turns with the value", right: "moves right with the value", down: "moves down with the value", text: "shows the value as text" };
const ONOFF = ["color", "show", "hide", "spin", "blink"], SUFFIX = { fill: "Level", color: "Run", spin: "Run", text: "Text", show: "Run", hide: "Run", blink: "Alarm" };
export function componentsPage(root, ctx) {
  const P = ctx.project; P.components ||= [];
  const uses = c => P.screens.reduce((n, x) => n + x.elements.filter(e => e.type === "component" && e.props.component === c.id).length, 0);
  const picture = (c, w = 150, hh = 110) => { const k = Math.min(w / c.w, hh / c.h); return s("svg", { width: w, height: hh, "aria-hidden": "true" }, s("g", { transform: `translate(${(w - c.w * k) / 2} ${(hh - c.h * k) / 2})` }, drawComponent(c, c.w * k, c.h * k, null))); };
  function listPage() {
    root.replaceChildren(h("section.wide", {}, h("div.row.apart", {}, h("h1", {}, "My components"), h("div.row", {}, h("button", { onclick: attempt(importFile) }, "Open a component file"), P.components.length > 0 && h("button", { onclick: () => save(P.components, `${P.name} components`) }, "Export all"), h("button.main", { onclick: attempt(importSvg) }, "Import an SVG"))),
      P.components.length ? h("div.cards", {}, P.components.map(c => h("button.card", { onclick: () => editPage(c) }, h("span.pic", {}, picture(c)), h("b", {}, c.name), h("span.hint", {}, `${c.parts.length} behavior${c.parts.length === 1 ? "" : "s"}, used ${uses(c)} time${uses(c) === 1 ? "" : "s"}`)))) : h("p", {}, "Import an SVG drawing, give its parts something to do, and place it once for every unit you have. It appears with the other symbols when you draw.")));
  }
  const save = (list, name) => download(`${name}.tagloom-components.json`, JSON.stringify({ format: "tagloom-components/1", components: list }), "application/json");
  async function importSvg() { const f = await pickFile(".svg,image/svg+xml"); if (!f) return; const d = readSvg(f.text); editPage({ id: newId(), name: f.name.replace(/\.svg$/i, ""), parts: [], ...d }, true); }
  async function importFile() {
    const f = await pickFile(".json,application/json"); if (!f) return; let j; try { j = JSON.parse(f.text); } catch { /* handled below */ } if (!["tagloom-components/1", "hmi-components/1"].includes(j?.format) || !Array.isArray(j.components)) throw new Error("That is not a component file.");
    let n = 0; for (const c of j.components) { const d = readSvg(String(c.svg)); const x = { id: P.components.some(q => q.id === c.id) || !/^\w{1,40}$/.test(c.id) ? newId() : c.id, name: String(c.name || "Component").slice(0, 80), svg: d.svg, w: +c.w || d.w, h: +c.h || d.h, parts: Array.isArray(c.parts) ? c.parts : [] }; P.components.push(x); n++; }
    await ctx.save(); ctx.refresh(); toast(`Added ${n} component${n === 1 ? "" : "s"}`);
  }
  function editPage(orig, fresh) {
    const c = structuredClone(orig); let pick = null, trial = {}; const count = template(c).querySelectorAll("[data-part]").length;
    const view = h("div.partview"), side = h("div", { style: "display:grid;gap:14px" }), err = h("p.err", { hidden: true, role: "alert" });
    const sample = i => { const p = c.parts[i], v = trial[i] ?? .5; return ONOFF.includes(p.do) ? { ok: true, v: v > 0, part: +(v > 0), text: "On" } : { ok: true, v: v * 100, part: v, text: p.do === "text" ? "Text" : String(v * 100) }; };
    function paint() {
      const k = Math.min(520 / c.w, 480 / c.h), g = drawComponent(c, c.w * k, c.h * k, sample); g.setAttribute("style", "display:block;margin:auto;max-width:100%"); g.setAttribute("role", "img"); g.setAttribute("aria-label", `${c.name}. Part ${pick === null ? "none" : pick + 1} selected`);
      g.addEventListener("click", ev => { const e = ev.target.closest("[data-part]"); pick = e ? +e.dataset.part : null; paint(); parts(); }); view.replaceChildren(g);
      const e = pick !== null && g.querySelector(`[data-part="${pick}"]`); if (e) try { const b = e.getBBox(), m = g.getScreenCTM().inverse().multiply(e.getScreenCTM()), q = [[b.x, b.y], [b.x + b.width, b.y], [b.x + b.width, b.y + b.height], [b.x, b.y + b.height]].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]); g.append(s("polygon", { points: q.map(x => x.join(",")).join(" "), fill: "none", stroke: "#1D5FA8", "stroke-width": 2, "vector-effect": "non-scaling-stroke", "pointer-events": "none" })); } catch { /* nothing to outline */ }
    }
    const partName = n => { const e = template(c).querySelector(`[data-part="${n}"]`); return e ? `Part ${n + 1}, ${{ g: "group", path: "shape", rect: "rectangle", polyline: "line", polygon: "shape" }[e.localName] || e.localName}` : "Missing part"; };
    function parts() {
      const up = pick !== null && template(c).querySelector(`[data-part="${pick}"]`)?.parentElement?.closest("[data-part]");
      side.replaceChildren(h("h2", {}, "What each part does"), h("p", {}, pick === null ? "Click a part of the drawing, or step through them, to choose it." : `${partName(pick)} is selected.`),
        h("div.row", {}, h("button", { onclick: () => { pick = pick === null ? count - 1 : (pick + count - 1) % count; paint(); parts(); } }, "Previous part"), h("button", { onclick: () => { pick = pick === null ? 0 : (pick + 1) % count; paint(); parts(); } }, "Next part"), up && h("button", { onclick: () => { pick = +up.dataset.part; paint(); parts(); } }, "Select its group"), h("button.main", { disabled: pick === null, onclick: () => { c.parts.push({ part: pick, do: "color", tag: "{unit}.Run", on: "#FFFFFF", off: "#7F8C93", amount: null }); paint(); parts(); } }, "Add a behavior")),
        ...c.parts.map((p, i) => { const set = (k, v) => { p[k] = v; paint(); parts(); }, sel = h("select", { "aria-label": "Behavior", onchange: e => { const v = e.target.value; if (!p.tag || Object.values(SUFFIX).some(q => p.tag === `{unit}.${q}`) || p.tag === "{unit}.Value") p.tag = `{unit}.${SUFFIX[v] || "Value"}`; if (v === "fill") p.on = "#8FA3AE"; set("do", v); } }, Object.entries(DO).map(([k, t]) => h("option", { value: k, selected: k === p.do }, t)));
          const col = (k, t) => h("label.tick", {}, h("input", { type: "color", value: p[k], onchange: e => set(k, e.target.value) }), t);
          return h("div.part", { class: "part" + (p.part === pick ? " on" : "") }, h("div.row.apart", {}, h("button.plain", { onclick: () => { pick = p.part; paint(); parts(); } }, partName(p.part)), h("button.plain", { "aria-label": `Remove behavior ${i + 1}`, onclick: () => { c.parts.splice(i, 1); trial = {}; paint(); parts(); } }, "Remove")), h("div.two", {}, sel, h("input", { value: p.tag, "aria-label": "Tag it follows", placeholder: "{unit}.Level", maxLength: 120, onchange: e => set("tag", e.target.value.trim()) })),
            h("div.row", {}, p.do === "color" && [col("on", "On"), col("off", "Off")], p.do === "fill" && [col("on", "Filled"), col("off", "Empty")], ["turn", "right", "down"].includes(p.do) && h("label.tick", {}, "By up to", h("input", { type: "number", style: "width:90px", value: p.amount ?? (p.do === "turn" ? 270 : 50), onchange: e => set("amount", +e.target.value || 0) }), p.do === "turn" ? "degrees" : "pixels"),
              p.do !== "text" && h("label.tick", {}, "Try it", ONOFF.includes(p.do) ? h("input", { type: "checkbox", checked: (trial[i] ?? .5) > 0, onchange: e => { trial[i] = +e.target.checked; paint(); } }) : h("input", { type: "range", min: 0, max: 1, step: .05, value: trial[i] ?? .5, style: "width:120px", oninput: e => { trial[i] = +e.target.value; paint(); } })))); }));
    }
    const done = attempt(async () => {
      const i = P.components.findIndex(q => q.id === c.id); if (i >= 0) P.components[i] = c; else P.components.push(c);
      for (const x of P.screens) for (const e of x.elements) if (e.type === "component" && e.props.component === c.id) link(P, e, c); await ctx.save(); toast("Component saved"); ctx.refresh();
    });
    root.replaceChildren(h("section.wide", {}, h("div.row.apart", {}, h("h1", {}, fresh ? "New component" : c.name), h("div.row", {}, h("button.main", { onclick: done }, "Save component"), !fresh && h("button", { onclick: () => save([c], c.name) }, "Export"), !fresh && h("button", { onclick: attempt(async () => { const n = uses(c); if (n) return toast(`It is used ${n} time${n > 1 ? "s" : ""}. Delete those from your screens first.`); P.components = P.components.filter(q => q.id !== c.id); await ctx.save(); ctx.refresh(); }) }, "Delete"), h("button", { onclick: () => ctx.refresh() }, "Cancel"))), err,
      h("div.split", {}, h("div", { style: "display:grid;gap:14px;align-content:start" }, field("Name", h("input", { value: c.name, maxLength: 80, onchange: e => { c.name = e.target.value.trim() || c.name; } })), view, h("p.hint", {}, "{unit} stands for the name you give each copy. A copy called R201 looks for R201.Level.")), side)));
    paint(); parts();
  }
  listPage();
}
// Links a placed component to the tags its parts name, making placeholders for the missing ones.
export function link(P, e, c) {
  const bind = {}; c.parts.forEach((p, i) => {
    const name = nameFor(p.tag, e.props.unit || "").replace(/^\./, "").trim(); if (!name || (/\{unit\}/i.test(p.tag) && !e.props.unit)) return; let t = P.tags.find(q => q.name.toLowerCase() === name.toLowerCase());
    if (!t) { t = { id: newId(), name, unit: "", min: null, max: null, writeLevel: "", states: [], source: null }; P.tags.push(t); } bind["p" + i] = t.id;
  }); e.bind = bind;
}

// ---------- deploy and export ----------
export async function deployPage(root, ctx) {
  const P = ctx.project, box = h("section.side", { style: "width:470px" }), out = h("section.wide"); root.append(fold(box, "deploy", "Deploy").el, out); let info; try { info = await api("deploy"); } catch (e) { return box.append(h("p.err", {}, e.message)); }
  const used = new Set(P.screens.flatMap(x => x.elements.flatMap(tagsOf)).filter(t => t && !isPattern(t))), open = P.tags.filter(t => used.has(t.id) && !t.source && !t.calc), poor = P.tags.filter(t => used.has(t.id) && (t.source || t.calc) && ctx.value(t.id)?.q === "bad"), names = l => l.slice(0, 6).map(t => t.name).join(", ") + (l.length > 6 ? ` and ${l.length - 6} more` : "");
  const srcs = ctx.sources.filter(x => P.tags.some(t => t.source?.connectionId === x.id)), down = srcs.filter(x => x.status !== "connected" && x.status !== "simulated"), fake = srcs.filter(x => x.builtin || x.simulate), dead = P.screens.flatMap(x => x.elements.filter(e => (e.type === "button" && (e.props.action === "screen" ? !P.screens.some(q => q.id === e.props.screen) : e.props.action === "faceplate" ? !P.screens.some(q => q.id === e.props.faceplate) : !e.bind?.command)) || (e.type === "setpoint" && !e.bind?.setpoint)).map(e => `${e.props.text || "Setpoint entry"} on ${x.name}`)), quiet = P.alarms?.filter(a => !a.action) || [];
  const checks = [[!open.length, open.length ? `${open.length} tag${open.length > 1 ? "s have" : " has"} no source: ${names(open)}` : "Every tag on a screen has a source"], [!poor.length, poor.length ? `${poor.length} tag${poor.length > 1 ? "s have" : " has"} a bad value now: ${names(poor)}` : "Every tag on a screen has a good value now"], [!down.length, down.length ? `Not connected: ${down.map(x => x.name).join(", ")}` : `${srcs.length} source${srcs.length === 1 ? "" : "s"} connected`], [!fake.length, fake.length ? `Simulated: ${fake.map(x => x.name).join(", ")}. Operators will see values that are not real` : "Nothing is simulated"], [!dead.length, dead.length ? `Controls that do nothing yet: ${dead.slice(0, 5).join(", ")}` : "Every button and setpoint is linked"], [!quiet.length, quiet.length ? `${quiet.length} alarm${quiet.length > 1 ? "s do" : " does"} not say what the operator should do` : `${P.alarms?.length || 0} alarms, each with an instruction`]];
  const live = info.versions.find(v => v.n === info.current), spoken = v => v.label + (v.name ? `, ${v.name}` : ""), going = info.versions.length >= info.keep ? [...info.versions].reverse().find(v => v.n !== info.current) : null;
  const number = h("input", { maxLength: 20, required: true, value: info.next }), title = h("input", { maxLength: 60, placeholder: "Dock loading update" }), note = h("textarea", { rows: 3, maxLength: 2000, placeholder: "Added the second loading arm and its alarms" }), go = h("button.main", {}, "Deploy");
  box.append(h("h1", {}, "Deploy"), h("p", {}, live ? `Operators are using version ${spoken(live)}. ${info.changed ? "The draft is different." : "The draft is the same."}` : info.current ? "Operators are using a version that is no longer in the list." : "Nothing is deployed yet. Operators see screens once you deploy."),
    h("form", { onsubmit: attempt(async e => { e.preventDefault(); if (checks.some(c => !c[0]) && !confirm(`Some checks need a look. Deploy version ${number.value} anyway?`)) return; go.disabled = true; try { const r = await api("deploy", { version: number.value, name: title.value, note: note.value }); toast(`Version ${r.label} is live`); ctx.refresh(); } finally { go.disabled = false; } }) },
      h("div.two", { style: "grid-template-columns:110px 1fr" }, field("Version", number), field("Name", title)), field("What changed", note),
      h("h2", {}, "Checks"), h("ul.checks", {}, checks.map(([ok, t]) => h("li", { class: ok ? "" : "look" }, h("b", {}, ok ? "OK" : "Look"), h("span", {}, t)))),
      going && h("p.hint", {}, `The last ${info.keep} versions are kept. Deploying removes version ${spoken(going)}.`), h("div.row", {}, go, h("a.btn", { href: "/run", target: "_blank" }, "Open the operator screens"))),
    info.versions.length ? h("h2", {}, "Versions") : "", h("div.versions", {}, info.versions.map(v => h("div.version", {}, h("div.row.apart", {}, h("div", {}, h("b", {}, v.label), v.name && ` ${v.name}`, v.n === info.current && h("span.hint", {}, " in use")), h("button", { "aria-label": `${v.n === info.current ? "Load" : "Go back to"} version ${v.label}`, onclick: () => revert(v) }, v.n === info.current ? "Load into builder" : "Go back to this")), v.note && h("p", {}, v.note), h("p.hint", {}, `${new Date(v.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}, ${v.by}`)))));
  // Going back changes what operators see. The builder's draft only changes when asked.
  function revert(v) {
    const same = v.n === info.current, both = h("input", { type: "checkbox", checked: same }), err = h("p.err", { hidden: true, role: "alert" });
    const d = dialog(h("div", { style: "display:grid;gap:14px" }, h("h2", {}, same ? `Load version ${spoken(v)}?` : `Go back to version ${spoken(v)}?`), h("p", {}, same ? "The builder shows this version again. Changes you made in the draft since then are replaced." : "Every operator screen switches to it at once."), !same && h("label.tick", {}, both, "Also load it into the builder, replacing my draft"), err,
      h("div.row", {}, h("button.main", { onclick: async e => { e.target.disabled = true; try { await api("deploy/back", { n: v.n, draft: both.checked }); d.close(); toast(same ? `Version ${v.label} is in the builder` : `Version ${v.label} is live`); await (both.checked ? ctx.reload() : ctx.refresh()); } catch (x) { err.textContent = x.message; err.hidden = false; e.target.disabled = false; } } }, same ? "Load version" : "Go back"), h("button", { onclick: () => d.close() }, "Cancel"))));
  }

  const row = (t, d, ...b) => h("div.export", {}, h("div", {}, h("b", {}, t), d), h("div.row", {}, b)), art = x => { const g = s("svg", { xmlns: "http://www.w3.org/2000/svg", viewBox: `0 0 ${x.width} ${x.height}`, width: x.width, height: x.height, "font-family": "Barlow, 'Segoe UI', sans-serif" }, s("rect", { width: x.width, height: x.height, fill: x.background })); const layers = []; for (let q = x, seen = new Set(); q && !seen.has(q.id); q = P.screens.find(z => z.id === q.base)) { seen.add(q.id); layers.unshift(q); } for (const q of layers) for (const e of q.elements) g.append(draw(e)); return g; };
  const pick = h("select", { "aria-label": "Screen", style: "width:auto;max-width:200px" }, P.screens.map(x => h("option", { value: x.id }, x.name)));
  out.append(h("h1", {}, "Export and import"),
    row("Whole project", "Screens, tags, alarms, components and source addresses in one file.", h("a.btn", { href: "/api/export" }, "Export project"), h("button", { onclick: attempt(async () => { const f = await pickFile(".json,application/json"); if (!f) return; let j; try { j = JSON.parse(f.text); } catch { throw new Error("That is not a TagLoom project file."); } if (!confirm(`Open ${j?.project?.name || "this project"}? It replaces your draft. What operators see does not change until you deploy.`)) return; const r = await api("import", j); await ctx.reload(); toast(r.added.length ? `Project opened. New sources: ${r.added.join(", ")}. Enter their passwords under Sources.` : "Project opened"); }) }, "Open a project")),
    ...(await api("examples").catch(() => [])).map(x => row(`Example: ${x.name}`, x.about, h("button", { onclick: attempt(async () => { if (!confirm(`Open ${x.name}? It replaces your draft, so export your project first if you want to keep it. What operators see does not change until you deploy.`)) return; await api("examples", { id: x.id }); await ctx.reload(); ctx.go("screens"); toast(`${x.name} opened`); }) }, "Open example"))),
    row("Runtime package", "The deployed screens and the gateway, to run on a plant computer without the builder and without the internet. The other computer needs Node.js.", h("button", { disabled: !info.current, onclick: e => { location.href = "/api/export/runtime"; e.target.disabled = true; toast("Making the package. The download starts in a moment."); setTimeout(() => e.target.disabled = false, 15000); } }, info.current ? "Export package" : "Deploy first")),
    row("Tag list", "One row for each tag, to edit in a spreadsheet and bring back.", h("button", { onclick: () => exportTags(ctx) }, "Export tags"), h("button", { onclick: attempt(() => importTags(ctx)) }, "Import tags")),
    row("Alarm list", "Export and import are on the Alarms page.", h("button", { onclick: () => ctx.go("alarms") }, "Go to alarms")),
    row("Screen pictures", "As drawn, for manuals and design reviews.", pick, h("button", { onclick: () => { const x = P.screens.find(q => q.id === pick.value); download(`${x.name}.svg`, new XMLSerializer().serializeToString(art(x)), "image/svg+xml"); } }, "Export SVG"), h("button", { onclick: () => { document.getElementById("print")?.remove(); document.body.append(h("div", { id: "print" }, P.screens.map(x => h("section", {}, h("h1", {}, `${P.name}, ${x.name}`), art(x))))); window.print(); } }, "Print or save all as PDF")),
    row("Components", "Your own symbols, to use in other projects.", h("button", { onclick: () => ctx.go("components") }, "Go to components")),
    h("p.hint", {}, "Passwords, people and certificates are never part of an export."));
}
const TAGCOLS = ["name", "source", "node id", "namespace", "type", "unit", "min", "max", "raw min", "raw max", "bit", "item", "formula", "commands", "states", "history", "description"];
export function exportTags(ctx) { const P = ctx.project; download(`${P.name} tags.csv`, csvText([TAGCOLS, ...P.tags.map(t => [t.name, ctx.sources.find(x => x.id === t.source?.connectionId)?.name, t.source?.nodeId, t.source?.nsUri, t.source?.dataType, t.unit, t.min, t.max, t.rawMin, t.rawMax, t.bit, t.index, t.calc, t.writeLevel, (t.states || []).map(q => `${q.value}=${q.name}`).join("; "), t.log === false ? "no" : "yes", t.description])])); }
export async function importTags(ctx) {
  const f = await pickFile(".csv,text/csv"); if (!f) return; const P = ctx.project, rows = readCsv(f.text), next = structuredClone(P.tags), at = new Map(next.map((t, i) => [t.name.toLowerCase(), i])), skipped = [], seen = new Set(); let added = 0, changed = 0; const n = v => v === undefined || v === "" || !Number.isFinite(+v) ? null : +v;
  if (!rows.length || !("name" in rows[0])) throw new Error('The first row needs a column called "name".');
  rows.forEach((r, i) => {
    const key = r.name.toLowerCase(), src = r.source ? ctx.sources.find(x => x.name.toLowerCase() === r.source.toLowerCase()) : null; if (!key || seen.has(key) || (r.source && !src) || /[{}]/.test(r.name)) return skipped.push(i + 2); seen.add(key);
    const old = at.has(key) ? next[at.get(key)] : { id: newId(), name: r.name, unit: "", min: null, max: null, writeLevel: "", states: [], source: null }, has = k => k in r, t = { ...old };
    for (const [c, k] of [["unit", "unit"], ["description", "description"]]) if (has(c)) t[k] = r[c]; for (const [c, k] of [["min", "min"], ["max", "max"], ["raw min", "rawMin"], ["raw max", "rawMax"], ["bit", "bit"], ["item", "index"]]) if (has(c)) t[k] = n(r[c]);
    if (has("formula")) t.calc = r.formula; if (has("commands")) t.writeLevel = r.commands.toLowerCase(); if (has("history")) t.log = r.history.toLowerCase() !== "no"; if (has("states")) t.states = r.states.split(";").map(q => q.split("=")).filter(q => q[1] && Number.isFinite(+q[0])).map(([v, name]) => ({ value: +v, name: name.trim() }));
    if (has("source")) t.source = src && r["node id"] ? { connectionId: src.id, nodeId: r["node id"], nsUri: r.namespace || undefined, dataType: r.type || old.source?.dataType || "", path: old.source?.nodeId === r["node id"] ? old.source.path : r["node id"] } : null;
    if (at.has(key)) { next[at.get(key)] = t; changed++; } else { next.push(t); added++; }
  });
  P.tags = next; await ctx.save(); ctx.refresh(); toast(`${added} added, ${changed} changed${skipped.length ? `. Rows not used: ${skipped.slice(0, 10).join(", ")}` : ""}`);
}
