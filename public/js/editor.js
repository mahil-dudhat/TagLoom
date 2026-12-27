// The drawing canvas: symbols, pipes, selection, undo and several screens.
import { h, toast, dialog, newId, fold } from "./ui.js";
import { TEMPLATES, fromTemplate, faceplateFor, unitOf, isPattern } from "./faceplates.js";
import { squash } from "./format.js";
import { drawComponent } from "./components.js";
import { link } from "./pages.js";
import { SYMBOLS, CATEGORIES, PALETTE, s, draw, defaults, bounds, union, ports, leaves, turn, center, isPath, slots, componentOf } from "./symbols.js";

const AMOUNT = ["turn", "right", "down"], GRID = 10, clone = v => structuredClone(v), round = v => Math.round(v * 10) / 10;
let clipboard = null, lastScreen = null; // kept while moving between pages

export function openEditor(root, ctx) {
  let screen = ctx.project.screens.find(x => x.id === lastScreen) || ctx.project.screens[0];
  let picked = new Set(), tool = "select", zoom = 1, snap = true, grid = true, drawing = null, drag = null, dirty = false, saveTimer = null, closed = false, asking = false, frameReq = 0;
  let undo = [], redo = [];
  const els = () => screen.elements, byId = id => els().find(e => e.id === id), chosen = () => els().filter(e => picked.has(e.id));

  // ---------- layout ----------
  const under = s("g", { opacity: .55, "pointer-events": "none" }), gLayer = s("g"), over = s("g"), gridRect = s("rect", { fill: "url(#grid)", "pointer-events": "none" }), paper = s("rect");
  const svg = s("svg", { class: "canvas", tabindex: 0, role: "application", "aria-label": "Drawing canvas" },
    s("defs", {}, s("pattern", { id: "grid", width: GRID * 2, height: GRID * 2, patternUnits: "userSpaceOnUse" }, s("path", { d: `M${GRID * 2} 0H0V${GRID * 2}`, fill: "none", stroke: "#1F2A30", "stroke-opacity": .13 }))), paper, under, gridRect, gLayer, over);
  const view = h("div.view", {}, svg), tools = h("div.tools"), left = h("aside.palette"), right = h("aside.props"), state = h("span", { role: "status" }), tip = h("span");
  const sides = [fold(left, "palette", "Screens and symbols"), fold(right, "props", "Settings", "right")];
  root.classList.add("editor"); root.replaceChildren(sides[0].el, h("section.stage", {}, tools, view, h("div.foot", {}, state, tip)), sides[1].el);
  let fitted = true; new ResizeObserver(() => { if (!closed && fitted && view.clientWidth) fit(); }).observe(view); // more room, larger drawing
  let before = null; // which side panels were open before the full area
  function fullArea(v) { ctx.full(v); if (v) { before = sides.map(q => q.open); sides.forEach(q => q.set(false, false)); } else if (before) { sides.forEach((q, i) => q.set(before[i], false)); before = null; } toolbar(); }

  // ---------- changes, undo and saving ----------
  const shot = () => ({ screens: clone(ctx.project.screens), tags: [...ctx.project.tags], home: ctx.project.home, at: screen.id });
  function change(fn, opts = {}) { const before = opts.before || shot(); fn(); glue(); undo.push(before); if (undo.length > 100) undo.shift(); redo = []; touched(); if (!opts.quiet) refresh(); }
  function touched() { dirty = true; state.textContent = "Not saved yet"; clearTimeout(saveTimer); saveTimer = setTimeout(flush, 700); }
  let stamp = 0;
  async function flush() {
    clearTimeout(saveTimer); if (!dirty || asking) return;
    const mine = ++stamp; dirty = false; state.textContent = "Saving";
    try { await ctx.save(); if (mine === stamp && !dirty) state.textContent = "Saved"; }
    catch (e) {
      dirty = true; state.textContent = "Not saved";
      if (e.status === 409) return conflict();
      if (e.status !== 401 && !closed) { toast(e.message + " Trying again."); saveTimer = setTimeout(flush, 4000); } else if (closed) toast("Your last change was not saved. " + e.message);
    }
  }
  function conflict() {
    if (asking) return; asking = true;
    const act = fn => async () => { try { await fn(); dirty = false; asking = false; state.textContent = "Saved"; d.close(); } catch (e) { toast(e.message); } };
    const d = dialog(h("h2", {}, "Someone else saved this project"), h("p", { style: "margin:12px 0 18px" }, "They saved after you opened it. Keep your version and replace theirs, or load theirs and lose your changes since then."),
      h("div.row", {}, h("button.main", { onclick: act(ctx.keepMine) }, "Keep mine"), h("button", { onclick: act(ctx.takeTheirs) }, "Load theirs")));
    d.addEventListener("cancel", e => e.preventDefault());
  }
  function step(from, to) {
    if (!from.length) return; to.push(shot()); const x = from.pop();
    ctx.project.screens = x.screens; ctx.project.tags = x.tags; ctx.project.home = x.home; screen = x.screens.find(q => q.id === (x.screens.some(z => z.id === screen.id) ? screen.id : x.at)) || x.screens[0]; lastScreen = screen.id;
    picked = new Set([...picked].filter(byId)); drawing = null; touched(); refresh();
  }

  // ---------- pipes that follow the symbols they are joined to ----------
  function glue() {
    for (const p of els()) if (isPath(p)) for (const end of ["from", "to"]) {
      if (!p[end]) continue;
      const e = byId(p[end].id), at = e && !isPath(e) && ports(e)[p[end].port];
      if (!at) { delete p[end]; continue; }
      const q = p.pts, i = end === "from" ? 0 : q.length - 1, n = end === "from" ? 1 : q.length - 2, [ox, oy] = q[i], x = round(at[0]), y = round(at[1]);
      if (ox === x && oy === y) continue;
      const flat = Math.abs(q[n][1] - oy) < .6, up = Math.abs(q[n][0] - ox) < .6;
      q[i] = [x, y];
      if (q.length === 2) { // a straight run gets a step in the middle
        const [a, b] = q;
        if (flat && Math.abs(a[1] - b[1]) > .6) { const m = round((a[0] + b[0]) / 2); p.pts = [a, [m, a[1]], [m, b[1]], b]; }
        else if (up && Math.abs(a[0] - b[0]) > .6) { const m = round((a[1] + b[1]) / 2); p.pts = [a, [a[0], m], [b[0], m], b]; }
      } else if (flat) q[n] = [q[n][0], y]; else if (up) q[n] = [x, q[n][1]];
    }
    for (const p of els()) if (isPath(p) && p.pts.length > 2) { const q = p.pts.filter((a, i, l) => i === 0 || Math.abs(a[0] - l[i - 1][0]) > .05 || Math.abs(a[1] - l[i - 1][1]) > .05); if (q.length > 1) p.pts = q; }
  }
  function nearPort(pt, reach = 14 / zoom) {
    let best = null;
    for (const e of els()) if (!isPath(e)) ports(e).forEach((q, port) => { const d = Math.hypot(q[0] - pt[0], q[1] - pt[1]); if (d < reach && (!best || d < best.d)) best = { d, at: [round(q[0]), round(q[1])], ref: { id: e.id, port } }; });
    return best;
  }

  // ---------- tags ----------
  let tagMap = new Map();
  const tagById = id => { if (isPattern(id)) return { id, name: id.slice(1), source: {}, min: 0, max: 100 }; if (tagMap.size !== ctx.project.tags.length || !tagMap.has(id)) tagMap = new Map(ctx.project.tags.map(t => [t.id, t])); return tagMap.get(id); };
  // Design mode shows the names of linked tags. Values only move in Run mode.
  const data = id => { const tag = tagById(id); return tag ? { tag, q: "sample" } : null; };
  const picture = e => { const g = draw(e, data, { editing: true }); if (e.locked) g.setAttribute("pointer-events", "none"); return g; };

  // ---------- drawing the screen ----------
  const at = ev => { const m = svg.getScreenCTM().inverse(); return [ev.clientX * m.a + m.e, ev.clientY * m.d + m.f]; };
  const grip = v => snap ? Math.round(v / GRID) * GRID : round(v);
  function paint() {
    cancelAnimationFrame(frameReq); frameReq = 0;
    svg.setAttribute("viewBox", `0 0 ${screen.width} ${screen.height}`); svg.style.width = screen.width * zoom + "px"; svg.style.height = screen.height * zoom + "px";
    for (const r of [paper, gridRect]) { r.setAttribute("width", screen.width); r.setAttribute("height", screen.height); }
    paper.setAttribute("fill", screen.background); gridRect.style.display = grid ? "" : "none";
    under.replaceChildren(...below(screen).flatMap(x => x.elements.map(e => { const g = draw(e, data, { editing: true }); g.removeAttribute("data-id"); return g; })));
    gLayer.replaceChildren(...els().map(picture));
    paintOver();
  }
  // The screens this one is drawn on top of, lowest first.
  function below(x) { const out = [], seen = new Set([x.id]); while ((x = ctx.project.screens.find(q => q.id === x.base)) && !seen.has(x.id)) { seen.add(x.id); out.unshift(x); } return out; }
  const later = () => { frameReq ||= requestAnimationFrame(paint); };
  function paintOver() {
    const z = 1 / zoom, out = [], c = chosen(), blue = { fill: "none", stroke: "#1D5FA8", "stroke-width": 1.5 * z };
    const knob = (x, y, name, extra = {}) => s("rect", { x: x - 5 * z, y: y - 5 * z, width: 10 * z, height: 10 * z, fill: "#fff", stroke: "#1D5FA8", "stroke-width": 1.5 * z, "data-knob": name, ...extra });
    if (tool === "pipe" || drag?.kind === "point") for (const e of els()) if (!isPath(e)) for (const q of ports(e)) out.push(s("circle", { cx: q[0], cy: q[1], r: 5 * z, fill: "#fff", stroke: "#1D5FA8", "stroke-width": 1.5 * z, "pointer-events": "none" }));
    if (tool === "select" && c.length) {
      const free = !c.some(e => e.locked);
      if (c.length === 1 && isPath(c[0])) {
        const q = c[0].pts; out.push(s("polyline", { points: q.map(x => x.join(",")).join(" "), ...blue, "pointer-events": "none" }));
        if (free) { q.slice(1).forEach((b, i) => { const a = q[i]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 40 * z) out.push(s("circle", { cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, r: 4.5 * z, fill: "#1D5FA8", "data-mid": i, style: "cursor:copy" })); }); q.forEach((a, i) => out.push(knob(a[0], a[1], "", { "data-point": i, style: "cursor:move" }))); }
      } else {
        const one = c.length === 1, b = one ? c[0] : union(c.map(bounds)), g = s("g", one && c[0].rot ? { transform: `rotate(${c[0].rot} ${center(c[0])})` } : {});
        if (!one) for (const e of c) { const k = bounds(e); out.push(s("rect", { x: k.x, y: k.y, width: k.w, height: k.h, ...blue, "stroke-opacity": .45, "pointer-events": "none" })); }
        g.append(s("rect", { x: b.x, y: b.y, width: b.w, height: b.h, ...blue, "stroke-dasharray": free ? null : `${5 * z} ${4 * z}`, "pointer-events": "none" }));
        if (free) {
          if (one) g.append(s("path", { d: `M${b.x + b.w / 2} ${b.y}v${-22 * z}`, ...blue, "pointer-events": "none" }), s("circle", { cx: b.x + b.w / 2, cy: b.y - 26 * z, r: 5.5 * z, fill: "#fff", stroke: "#1D5FA8", "stroke-width": 1.5 * z, "data-knob": "turn", style: "cursor:grab" }));
          for (const [n, fx, fy, cur] of [["nw", 0, 0, "nwse"], ["n", .5, 0, "ns"], ["ne", 1, 0, "nesw"], ["e", 1, .5, "ew"], ["se", 1, 1, "nwse"], ["s", .5, 1, "ns"], ["sw", 0, 1, "nesw"], ["w", 0, .5, "ew"]]) g.append(knob(b.x + b.w * fx, b.y + b.h * fy, n, { style: `cursor:${cur}-resize` }));
        }
        out.push(g);
      }
    }
    if (drawing) { const q = [...drawing.pts, ...(drawing.next || [])]; out.push(s("polyline", { points: q.map(x => x.join(",")).join(" "), fill: "none", stroke: "#1D5FA8", "stroke-width": tool === "pipe" ? 7 : 2, "stroke-opacity": .7, "pointer-events": "none" })); if (drawing.hot) out.push(s("circle", { cx: drawing.hot[0], cy: drawing.hot[1], r: 9 * z, ...blue, "stroke-width": 3 * z, "pointer-events": "none" })); }
    if (drag?.kind === "box") { const b = drag.box; out.push(s("rect", { x: b.x, y: b.y, width: b.w, height: b.h, fill: "#1D5FA8", "fill-opacity": .1, stroke: "#1D5FA8", "stroke-width": z, "pointer-events": "none" })); }
    over.replaceChildren(...out);
  }
  function refresh() { paint(); toolbar(); sidebar(); panel(); }
  function select(ids, add) { if (!add) picked = new Set(); for (const id of ids) picked.add(id); paintOver(); toolbar(); panel(); }
  const mates = e => e.group ? els().filter(x => x.group === e.group).map(x => x.id) : [e.id];

  // ---------- adding things ----------
  function nextLabel(prefix) { let n = 101; const used = new Set(ctx.project.screens.flatMap(x => x.elements.map(e => e.props.label))); while (used.has(`${prefix}-${n}`)) n++; return `${prefix}-${n}`; }
  function add(type, pt, extra) {
    if (type.startsWith("component:")) { const c = ctx.project.components.find(x => x.id === type.slice(10)); if (!c) return; type = "component"; extra = { w: c.w, h: c.h, props: { component: c.id, unit: "", label: "", labelPos: "below" } }; }
    const d = clone({ ...defaults(type === "image" ? "rect" : type), ...extra }), box = view.getBoundingClientRect(), r = svg.getBoundingClientRect();
    pt ||= at({ clientX: (Math.max(box.left, r.left) + Math.min(box.right, r.right)) / 2, clientY: (Math.max(box.top, r.top) + Math.min(box.bottom, r.bottom)) / 2 });
    if (SYMBOLS[type]?.tag) d.props.label = nextLabel(SYMBOLS[type].tag);
    const e = { id: newId(), type, x: grip(pt[0] - d.w / 2), y: grip(pt[1] - d.h / 2), w: d.w, h: d.h, rot: 0, props: d.props };
    tool = "select"; drawing = null; change(() => { els().push(e); if (type === "component") link(ctx.project, e, componentOf(e)); picked = new Set([e.id]); }); svg.focus({ preventScroll: true });
  }
  function pickImage() {
    const f = h("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp,image/svg+xml" });
    f.onchange = () => { const file = f.files[0]; if (!file) return; if (file.size > 2.5e6) return toast("Choose an image smaller than 2.5 MB."); const r = new FileReader(); r.onload = () => { const i = new Image(); i.onload = () => { const k = Math.min(1, 300 / Math.max(i.width || 300, i.height || 300)); add("image", null, { w: Math.round((i.width || 300) * k), h: Math.round((i.height || 300) * k), props: { src: r.result, stretch: false } }); }; i.onerror = () => toast("That image could not be read."); i.src = r.result; }; r.readAsDataURL(file); };
    f.click();
  }
  function setTool(t) { tool = t; drawing = null; if (t !== "select") picked = new Set(); svg.classList.toggle("drawing", t !== "select"); paintOver(); toolbar(); panel(); svg.focus({ preventScroll: true }); }

  // Pipes run square to the screen unless Shift is held.
  function runTo(pt, ev) {
    const last = drawing.pts.at(-1), port = tool === "pipe" ? nearPort(pt) : null; drawing.hot = port?.at; drawing.ref = port?.ref;
    const to = port ? port.at : [grip(pt[0]), grip(pt[1])]; if (!last) return drawing.next = [to];
    const dx = Math.abs(to[0] - last[0]), dy = Math.abs(to[1] - last[1]);
    if (ev.shiftKey || dx < .5 || dy < .5) return drawing.next = [to];
    if (!port) return drawing.next = [dx > dy ? [to[0], last[1]] : [last[0], to[1]]];
    // Reach the port by leaving the last point straight on and arriving square to the symbol.
    const before = drawing.pts.at(-2), out = before ? Math.abs(before[1] - last[1]) < .6 : drawing.from ? leaves(byId(drawing.from.id), drawing.from.port) : dx > dy, into = leaves(byId(port.ref.id), port.ref.port);
    if (out !== into) return drawing.next = [out ? [to[0], last[1]] : [last[0], to[1]], to];
    const mx = grip((last[0] + to[0]) / 2), my = grip((last[1] + to[1]) / 2);
    drawing.next = out ? [[mx, last[1]], [mx, to[1]], to] : [[last[0], my], [to[0], my], to];
  }
  function finish() {
    const d = drawing; drawing = null; if (!d || d.pts.length < 2) return paintOver();
    const type = tool, e = { id: newId(), type, pts: d.pts, ...(d.from && { from: d.from }), ...(d.to && { to: d.to }), props: defaults(type).props };
    change(() => els().unshift(e), { quiet: true }); refresh(); // pipes go behind equipment
  }

  // ---------- pointer ----------
  svg.addEventListener("pointerdown", ev => {
    if (ev.button !== 0) return;
    document.activeElement?.blur?.(); svg.focus({ preventScroll: true });
    const pt = at(ev);
    if (tool !== "select") {
      if (ev.detail > 1) return; // the second press of a double click ends the run
      drawing ||= { pts: [] }; const first = !drawing.pts.length; runTo(pt, ev); drawing.pts.push(...drawing.next); drawing.next = null;
      if (drawing.ref) { if (first) drawing.from = drawing.ref; else { drawing.to = drawing.ref; return finish(); } }
      return paintOver();
    }
    const t = ev.target, c = chosen(); svg.setPointerCapture(ev.pointerId);
    if (t.dataset.point !== undefined || t.dataset.mid !== undefined) {
      const e = c[0], before = shot(); let i = +t.dataset.point;
      if (t.dataset.mid !== undefined) { i = +t.dataset.mid + 1; e.pts.splice(i, 0, pt.map(grip)); }
      drag = { kind: "point", e, i, before, start: pt }; return paint();
    }
    if (t.dataset.knob) { drag = { kind: t.dataset.knob === "turn" ? "turn" : "size", knob: t.dataset.knob, start: pt, before: shot(), from: clone(c), box: c.length === 1 ? null : union(c.map(bounds)) }; return; }
    const hit = byId(t.closest("[data-id]")?.dataset.id);
    if (!hit) { drag = { kind: "box", start: pt, box: { x: pt[0], y: pt[1], w: 0, h: 0 }, keep: ev.shiftKey ? new Set(picked) : new Set() }; if (!ev.shiftKey) select([]); return; }
    const ids = mates(hit);
    if (ev.shiftKey) { if (picked.has(hit.id)) { ids.forEach(i => picked.delete(i)); select([], true); drag = null; return; } select(ids, true); }
    else if (!picked.has(hit.id)) select(ids);
    if (chosen().some(e => e.locked)) return;
    drag = { kind: "move", start: pt, before: shot(), from: clone(chosen()), box: union(chosen().map(bounds)) };
  });
  svg.addEventListener("pointermove", ev => {
    const pt = at(ev);
    if (tool !== "select") { if (tool === "pipe" && !drawing) drawing = { pts: [] }; if (drawing) { runTo(pt, ev); if (!drawing.pts.length) drawing.next = null; paintOver(); } return; }
    if (!drag) return;
    const dx = pt[0] - drag.start[0], dy = pt[1] - drag.start[1]; if (!drag.moved && Math.hypot(dx, dy) * zoom < 3) return; drag.moved = true;
    const g = v => ev.altKey ? round(v) : grip(v);
    if (drag.kind === "box") {
      drag.box = { x: Math.min(pt[0], drag.start[0]), y: Math.min(pt[1], drag.start[1]), w: Math.abs(dx), h: Math.abs(dy) }; const b = drag.box;
      picked = new Set(drag.keep); for (const e of els()) { const k = bounds(e); if (!e.locked && k.x >= b.x && k.y >= b.y && k.x + k.w <= b.x + b.w && k.y + k.h <= b.y + b.h) mates(e).forEach(i => picked.add(i)); }
      return paintOver();
    }
    if (drag.kind === "point") {
      const { e, i } = drag, end = i === 0 ? "from" : i === e.pts.length - 1 ? "to" : null, port = end && e.type === "pipe" ? nearPort(pt) : null;
      if (end) delete e[end]; let q = port ? port.at : [g(pt[0]), g(pt[1])]; if (port) e[end] = port.ref;
      else for (const n of [e.pts[i - 1], e.pts[i + 1]]) if (n) q = q.map((v, k) => Math.abs(v - n[k]) < 7 / zoom ? n[k] : v); // line up with its neighbours
      e.pts[i] = q; return later();
    }
    if (drag.kind === "move") {
      const mx = g(drag.box.x + dx) - drag.box.x, my = g(drag.box.y + dy) - drag.box.y;
      drag.from.forEach(o => shift(byId(o.id), o, mx, my)); glue(); return later();
    }
    if (drag.kind === "turn") { const o = drag.from[0], c = center(o); let a = Math.atan2(pt[1] - c[1], pt[0] - c[0]) * 180 / Math.PI + 90; if (!ev.altKey) a = Math.round(a / 15) * 15; byId(o.id).rot = ((Math.round(a) % 360) + 360) % 360; glue(); return later(); }
    resize(pt, ev, g); glue(); later();
  });
  function shift(e, o, mx, my) {
    if (!isPath(o)) { e.x = round(o.x + mx); e.y = round(o.y + my); return; }
    e.pts = o.pts.map(q => [round(q[0] + mx), round(q[1] + my)]);
    for (const end of ["from", "to"]) if (o[end]) { if (picked.has(o[end].id)) e[end] = o[end]; else delete e[end]; } // moved away on its own: let go
  }
  function resize(pt, ev, g) {
    const k = drag.knob, sx = k.includes("e") ? 1 : k.includes("w") ? -1 : 0, sy = k.includes("s") ? 1 : k.includes("n") ? -1 : 0;
    if (!drag.box) {
      const o = drag.from[0], e = byId(o.id), c = center(o), q = turn(pt, -(o.rot || 0), c), p = o.rot ? q.map(round) : q.map(g), keep = sx && sy && !ev.shiftKey && !["rect", "ellipse", "text"].includes(o.type);
      let w = sx ? Math.max(8, sx > 0 ? p[0] - o.x : o.x + o.w - p[0]) : o.w, y = sy ? Math.max(8, sy > 0 ? p[1] - o.y : o.y + o.h - p[1]) : o.h;
      if (keep) { const f = Math.max(w / o.w, y / o.h); w = o.w * f; y = o.h * f; }
      const nx = sx < 0 ? o.x + o.w - w : o.x, ny = sy < 0 ? o.y + o.h - y : o.y, nc = turn([nx + w / 2, ny + y / 2], o.rot || 0, c); // the opposite corner stays put
      Object.assign(e, { w: round(w), h: round(y), x: round(nc[0] - w / 2), y: round(nc[1] - y / 2) }); return;
    }
    const b = drag.box; let fx = sx ? Math.max(.05, (sx > 0 ? g(pt[0]) - b.x : b.x + b.w - g(pt[0])) / (b.w || 1)) : 1, fy = sy ? Math.max(.05, (sy > 0 ? g(pt[1]) - b.y : b.y + b.h - g(pt[1])) / (b.h || 1)) : 1;
    if (sx && sy && !ev.shiftKey) fx = fy = Math.max(fx, fy);
    const ox = sx < 0 ? b.x + b.w : b.x, oy = sy < 0 ? b.y + b.h : b.y, map = ([x, y]) => [round(ox + (x - ox) * fx), round(oy + (y - oy) * fy)];
    for (const o of drag.from) { const e = byId(o.id); if (isPath(o)) e.pts = o.pts.map(map); else { const side = (o.rot || 0) % 180 === 90, c = map(center(o)); e.w = Math.max(4, round(o.w * (side ? fy : fx))); e.h = Math.max(4, round(o.h * (side ? fx : fy))); if (o.type === "text") e.props.size = Math.max(6, round(o.props.size * Math.min(fx, fy))); e.x = round(c[0] - e.w / 2); e.y = round(c[1] - e.h / 2); } }
  }
  function release() {
    const d = drag; drag = null; if (!d) return;
    if (d.kind === "box") return select([], true);
    if (d.moved || d.kind === "point" && d.e.pts.length !== d.before.screens.find(x => x.id === screen.id)?.elements.find(x => x.id === d.e.id)?.pts.length) change(() => {}, { before: d.before }); else paintOver();
  }
  svg.addEventListener("pointerup", release); svg.addEventListener("pointercancel", release);
  svg.addEventListener("dblclick", ev => {
    if (tool !== "select") return finish();
    const t = ev.target, e = chosen()[0];
    if (t.dataset.point !== undefined && e?.pts.length > 2) { const i = +t.dataset.point; return change(() => { if (i === 0) delete e.from; if (i === e.pts.length - 1) delete e.to; e.pts.splice(i, 1); }); }
    const box = right.querySelector("textarea,[data-main]"); if (e && box) { box.focus(); box.select(); }
  });
  svg.addEventListener("dragover", ev => { if (ev.dataTransfer.types.includes("text/symbol")) { ev.preventDefault(); ev.dataTransfer.dropEffect = "copy"; } });
  svg.addEventListener("drop", ev => { const t = ev.dataTransfer.getData("text/symbol"); if (SYMBOLS[t] || t === "text" || t.startsWith("component:")) { ev.preventDefault(); add(t, at(ev)); } });
  view.addEventListener("wheel", ev => { if (!ev.ctrlKey && !ev.metaKey) return; ev.preventDefault(); setZoom(zoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1), ev); }, { passive: false });
  function setZoom(z, ev) {
    const r = view.getBoundingClientRect(), p = ev || { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }, keep = at(p);
    fitted = false; zoom = Math.min(4, Math.max(.2, z)); paint(); const now = at(p); view.scrollLeft += (keep[0] - now[0]) * zoom; view.scrollTop += (keep[1] - now[1]) * zoom; toolbar();
  }
  const fit = () => { const r = view.getBoundingClientRect(); fitted = true; zoom = Math.min(screen.faceplate ? 1.6 : 4, Math.max(.2, Math.min((r.width - 18) / screen.width, (r.height - 18) / screen.height))); paint(); toolbar(); };

  // ---------- commands ----------
  const free = () => chosen().filter(e => !e.locked);
  function remove() { const ids = new Set(free().map(e => e.id)); if (ids.size) change(() => { screen.elements = els().filter(e => !ids.has(e.id)); picked = new Set(); }); }
  function copy() { if (picked.size) clipboard = { items: clone(chosen()), n: 0 }; }
  function paste(src = clipboard) {
    if (!src) return; const off = GRID * 2 * ++src.n, ids = new Map(src.items.map(e => [e.id, newId()])), groups = new Map();
    const items = clone(src.items).map(e => {
      e.id = ids.get(e.id); delete e.locked; if (e.group) { if (!groups.has(e.group)) groups.set(e.group, newId()); e.group = groups.get(e.group); }
      if (isPath(e)) { e.pts = e.pts.map(q => [q[0] + off, q[1] + off]); for (const end of ["from", "to"]) if (e[end]) { if (ids.has(e[end].id)) e[end].id = ids.get(e[end].id); else delete e[end]; } } else { e.x += off; e.y += off; }
      return e;
    });
    change(() => { for (const e of items) { const tag = SYMBOLS[e.type]?.tag, m = /^([A-Z]+)-\d+$/.exec(e.props.label || ""); if (tag && m) { const old = squash(e.props.label); e.props.label = nextLabel(m[1]); rebind(e, old); } els().push(e); } picked = new Set(items.map(e => e.id)); });
  }
  // A copy with a new name looks for tags of its own. It never keeps showing the original's.
  function rebind(e, old) {
    for (const [slot, id] of Object.entries(e.bind || {})) { const t = tagById(id), n = t && squash(t.name); if (!n?.startsWith(old)) continue; const twin = ctx.project.tags.find(x => squash(x.name) === squash(e.props.label) + n.slice(old.length)); if (twin) e.bind[slot] = twin.id; else delete e.bind[slot]; }
  }
  const duplicate = () => { if (picked.size) paste({ items: clone(chosen()), n: 0 }); };
  function group() { if (picked.size > 1) change(() => { const g = newId(); chosen().forEach(e => e.group = g); }); }
  function ungroup() { if (chosen().some(e => e.group)) change(() => chosen().forEach(e => delete e.group)); }
  function order(front) { if (picked.size) change(() => { const c = chosen(), rest = els().filter(e => !picked.has(e.id)); screen.elements = front ? [...rest, ...c] : [...c, ...rest]; }); }
  function units() { const m = new Map(); for (const e of free()) { const k = e.group || e.id; if (!m.has(k)) m.set(k, []); m.get(k).push(e); } return [...m.values()].map(list => ({ list, b: union(list.map(bounds)) })); }
  function align(how) {
    const all = units().filter(u => !(u.list.length === 1 && isPath(u.list[0]) && (u.list[0].from || u.list[0].to))), u = all.length > 1 ? all : units(); if (u.length < 2) return;
    const b = union(u.map(x => x.b)), go = (x, mx, my) => x.list.forEach(e => shift(e, clone(e), mx, my));
    change(() => {
      if (how === "across" || how === "down") {
        const k = how === "across" ? ["x", "w"] : ["y", "h"]; u.sort((p, q) => p.b[k[0]] - q.b[k[0]]);
        const gap = (b[k[1]] - u.reduce((n, x) => n + x.b[k[1]], 0)) / (u.length - 1); let pos = b[k[0]];
        for (const x of u) { const d = pos - x.b[k[0]]; go(x, how === "across" ? d : 0, how === "down" ? d : 0); pos += x.b[k[1]] + gap; }
      } else for (const x of u) go(x, { left: b.x - x.b.x, center: b.x + b.w / 2 - x.b.x - x.b.w / 2, right: b.x + b.w - x.b.x - x.b.w }[how] || 0, { top: b.y - x.b.y, middle: b.y + b.h / 2 - x.b.y - x.b.h / 2, bottom: b.y + b.h - x.b.y - x.b.h }[how] || 0);
    });
  }
  function nudge(x, y) { const c = free(); if (c.length) change(() => c.forEach(e => shift(e, clone(e), x, y))); }
  function keys(ev) {
    if (closed || document.querySelector("dialog[open]") || /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return;
    const k = ev.key.toLowerCase(), mod = ev.ctrlKey || ev.metaKey; let done = true;
    if (mod && k === "z") ev.shiftKey ? step(redo, undo) : step(undo, redo); else if (mod && k === "y") step(redo, undo);
    else if (mod && k === "c") { if (!picked.size) return; copy(); } else if (mod && k === "x") { if (!picked.size) return; copy(); remove(); } else if (mod && k === "v") paste(); else if (mod && k === "d") duplicate();
    else if (mod && k === "a") { tool = "select"; select(els().filter(e => !e.locked).map(e => e.id)); } else if (mod && k === "g") ev.shiftKey ? ungroup() : group(); else if (mod && k === "s") flush();
    else if (mod) return;
    else if (k === "delete" || k === "backspace") remove(); else if (k === "escape") { if (drawing?.pts.length) { drawing = null; paintOver(); } else if (tool !== "select") setTool("select"); else select([]); }
    else if (k === "enter" && drawing) finish();
    else if (k.startsWith("arrow") && ev.target === svg && picked.size) { const n = ev.shiftKey ? GRID : 1; nudge({ arrowleft: -n, arrowright: n }[k] || 0, { arrowup: -n, arrowdown: n }[k] || 0); }
    else if (ev.target !== svg && ev.target !== document.body) return; else if (k === "v") setTool("select"); else if (k === "p") setTool("pipe"); else if (k === "l") setTool("line"); else if (k === "t") add("text"); else if (k === "f") fullArea(!ctx.full()); else done = false;
    if (done) ev.preventDefault();
  }
  document.addEventListener("keydown", keys);

  // ---------- toolbar ----------
  function toolbar() {
    const t = (id, name, key) => h("button", { "aria-pressed": tool === id, title: `${name} (${key})`, onclick: () => setTool(id) }, name);
    tools.replaceChildren(h("div.row", {}, t("select", "Select", "V"), t("pipe", "Pipe", "P"), t("line", "Line", "L"), h("button", { title: "Text (T)", onclick: () => add("text") }, "Text"), h("button", { onclick: pickImage }, "Image")),
      h("div.row", {}, h("button", { disabled: !undo.length, title: "Undo (Ctrl+Z)", onclick: () => step(undo, redo) }, "Undo"), h("button", { disabled: !redo.length, title: "Redo (Ctrl+Y)", onclick: () => step(redo, undo) }, "Redo")),
      h("div.row", {}, h("button", { "aria-label": "Zoom out", onclick: () => setZoom(zoom / 1.2) }, "−"), h("button", { onclick: fit, title: "Fit the screen in the window" }, Math.round(zoom * 100) + "%"), h("button", { "aria-label": "Zoom in", onclick: () => setZoom(zoom * 1.2) }, "+")),
      h("div.row.ticks", {}, h("label.tick", {}, h("input", { type: "checkbox", checked: snap, onchange: e => { snap = e.target.checked; } }), "Snap"), h("label.tick", {}, h("input", { type: "checkbox", checked: grid, onchange: e => { grid = e.target.checked; paint(); } }), "Grid")), h("span.gap"), h("button", { "aria-pressed": ctx.full(), title: "Hide the header and side panels (F)", onclick: () => fullArea(!ctx.full()) }, ctx.full() ? "Exit full area" : "Full area"));
    tip.textContent = tool === "select" ? "Shift selects more. Alt ignores the grid." : tool === "pipe" ? "Click to start, click each corner, finish on a connection point or with a double click. Shift: slanted." : "Click each corner, finish with a double click. Shift: slanted.";
  }

  // ---------- symbols and screens ----------
  let search = "", openCats = new Set(["Vessels", "Pumps and drives", "Valves", "Live displays", "Controls", "mine"]);
  const thumb = type => { const d = defaults(type), k = Math.min(48 / d.w, 38 / d.h), e = { id: "x", type, x: 0, y: 0, w: d.w * k, h: d.h * k, rot: 0, props: { ...d.props, label: "" } }; const g = draw(e); g.removeAttribute("data-id"); return s("svg", { width: 56, height: 44, "aria-hidden": "true" }, s("g", { transform: `translate(${(56 - e.w) / 2} ${(44 - e.h) / 2})` }, g)); };
  const symbolButton = ([type, d]) => h("button.sym", { draggable: true, title: "Click to add, or drag onto the screen", onclick: () => add(type), ondragstart: ev => { ev.dataTransfer.setData("text/symbol", type); ev.dataTransfer.effectAllowed = "copy"; } }, thumb(type), d.name);
  const partButton = c => { const k = Math.min(48 / c.w, 38 / c.h); return h("button.sym", { draggable: true, title: "Click to add, or drag onto the screen", onclick: () => add("component:" + c.id), ondragstart: ev => { ev.dataTransfer.setData("text/symbol", "component:" + c.id); ev.dataTransfer.effectAllowed = "copy"; } }, s("svg", { width: 56, height: 44, "aria-hidden": "true" }, s("g", { transform: `translate(${(56 - c.w * k) / 2} ${(44 - c.h * k) / 2})` }, drawComponent(c, c.w * k, c.h * k, null))), c.name); };
  const listBox = h("div", { style: "display:grid;gap:6px" }), screenBox = h("div", { style: "display:grid;gap:8px" });
  function symbolList() {
    const q = search.trim().toLowerCase(), all = Object.entries(SYMBOLS), mine = ctx.project.components || [];
    if (q) { const hit = all.filter(([, d]) => (d.name + " " + d.cat).toLowerCase().includes(q)), own = mine.filter(c => c.name.toLowerCase().includes(q)); return listBox.replaceChildren(hit.length + own.length ? h("div.syms", {}, own.map(partButton), hit.map(symbolButton)) : h("p.hint", {}, "No symbol matches that.")); }
    listBox.replaceChildren(h("details", { open: openCats.has("mine"), ontoggle: e => e.target.open ? openCats.add("mine") : openCats.delete("mine") }, h("summary", {}, "My components"), mine.length ? h("div.syms", {}, mine.map(partButton)) : h("p.hint", {}, "None yet. ", h("button.plain", { onclick: () => ctx.go("components") }, "Import an SVG"))), ...CATEGORIES.map(c => h("details", { open: openCats.has(c), ontoggle: e => e.target.open ? openCats.add(c) : openCats.delete(c) }, h("summary", {}, c), h("div.syms", {}, all.filter(x => x[1].cat === c).map(symbolButton)))));
  }
  function goto(x) { screen = x; lastScreen = x.id; picked = new Set(); drawing = null; refresh(); fit(); }
  function addScreen(copyOf) {
    const names = new Set(ctx.project.screens.map(x => x.name)), base = copyOf ? copyOf.name + " copy" : "Screen"; let name = copyOf ? base : base + " " + (ctx.project.screens.length + 1), n = 2; while (names.has(name)) name = `${base} ${n++}`;
    const like = screen.faceplate ? ctx.project.screens.find(q => q.id === ctx.project.home) || screen : screen;
    const x = copyOf ? { ...clone(copyOf), id: newId(), name, ...(copyOf.faceplate && { for: [] }) } : { id: newId(), name, width: like.width, height: like.height, background: PALETTE.ground, elements: [] };
    change(() => { ctx.project.screens.push(x); }, { quiet: true }); goto(x);
  }
  const closedGroups = new Set(), group2 = (name, ...kids) => h("details", { open: !closedGroups.has(name), ontoggle: e => e.target.open ? closedGroups.delete(name) : closedGroups.add(name) }, h("summary", {}, name), h("div.groupbody", {}, kids));
  // Everything below a heading folds away with it.
  function grouped(list) { const out = []; let into = null; for (const n of list) if (n.tagName === "H2") { const name = n.textContent, shut = closedGroups.has(name); into = h("div.groupbody"); out.push(h("details", { open: !shut, ontoggle: e => e.target.open ? closedGroups.delete(name) : closedGroups.add(name) }, h("summary", {}, name), into)); } else into ? into.append(n) : out.push(n); return out; }
  const kindName = t => t.startsWith("component:") ? ctx.project.components.find(c => "component:" + c.id === t)?.name || "Component" : SYMBOLS[t]?.name || t, kindOf = e => e.type === "component" ? "component:" + e.props.component : e.type;
  // Faceplates are drawn like screens. Their tags use {unit} for the name of the equipment that was clicked.
  function newFaceplate(from) {
    const like = from && Object.keys(TEMPLATES).find(k => TEMPLATES[k].for.includes(from.type)), pick = h("select", { onchange: () => { if (!touched2) name.value = suggest(); } }, Object.entries(TEMPLATES).map(([k, t]) => h("option", { value: k, selected: k === (like || "blank") }, t.name)));
    let touched2 = false; const suggest = () => { const b = pick.value === "blank" ? from ? kindName(kindOf(from)) + " faceplate" : "Faceplate" : TEMPLATES[pick.value].name + " faceplate"; let n = b, i = 2; while (ctx.project.screens.some(x => x.name === n)) n = `${b} ${i++}`; return n; }, name = h("input", { maxLength: 80, required: true, oninput: () => { touched2 = true; } }); name.value = suggest();
    const d = dialog(h("form", { onsubmit: ev => { ev.preventDefault(); const x = fromTemplate(pick.value, name.value.trim() || suggest()), taken = new Set(ctx.project.screens.flatMap(q => q.for || [])); x.for = x.for.filter(t => !taken.has(t));
      change(() => { ctx.project.screens.push(x); if (from) { const e = byId(from.id); if (e) Object.assign(e.props, e.type === "button" ? { action: "faceplate" } : { click: "faceplate" }, { faceplate: x.id }); } }, { quiet: true }); d.close(); goto(x); } },
      h("h2", {}, "New faceplate"), h("p", {}, "Draw it once and use it for every pump, valve or other equipment of that kind."), h("label", {}, "Start from", pick), h("label", {}, "Name", name), h("div.row", {}, h("button.main", {}, "Create faceplate"), h("button", { type: "button", onclick: () => d.close() }, "Cancel"))));
  }
  function sidebar() {
    const row = x => h("button.scr", { "aria-current": x === screen, onclick: () => goto(x) }, x.name, x.id === ctx.project.home && h("span.hint", {}, " Home")), plain = ctx.project.screens.filter(x => !x.faceplate), plates = ctx.project.screens.filter(x => x.faceplate);
    screenBox.replaceChildren(group2("Screens", plain.map(row), h("button", { onclick: () => addScreen() }, "Add screen")), group2("Faceplates", plates.length ? plates.map(row) : h("p.hint", {}, "Small windows for pumps, valves and other equipment."), h("button", { onclick: () => newFaceplate() }, "Add faceplate")));
  }

  // ---------- properties ----------
  const lab = (name, input) => h("label", {}, name, input);
  function panel() {
    const c = chosen(), set = (fn, keepPanel) => { const ids = c.map(e => e.id); change(() => ids.map(byId).filter(Boolean).forEach(fn), { quiet: true }); paint(); toolbar(); if (!keepPanel) panel(); };
    if (!c.length) return screenPanel();
    const one = c.length === 1 ? c[0] : null, def = one && SYMBOLS[one.type], locked = c.some(e => e.locked), out = [];
    const same = k => c.every(e => e.props[k] === c[0].props[k]) ? c[0].props[k] : undefined, has = k => c.every(e => k in e.props);
    const text = (name, k, extra = {}) => lab(name, h("input", { value: same(k) ?? "", maxLength: 200, disabled: locked, onchange: ev => set(e => e.props[k] = ev.target.value), ...extra }));
    const number = (name, val, min, max, fn) => lab(name, h("input", { type: "number", step: "any", min, max, value: val === undefined ? "" : round(val), disabled: locked, onchange: ev => { const v = parseFloat(ev.target.value); if (!Number.isFinite(v)) return panel(); set(e => fn(e, Math.min(max, Math.max(min, v)))); } }));
    const choice = (name, k, opts) => lab(name, h("select", { disabled: locked, onchange: ev => set(e => e.props[k] = ev.target.value) }, opts.map(([v, n]) => h("option", { value: v, selected: same(k) === v }, n))));
    const tick = (name, k) => h("label.tick", {}, h("input", { type: "checkbox", checked: !!same(k), disabled: locked, onchange: ev => set(e => e.props[k] = ev.target.checked) }), name);
    const screenPick = (k, name) => lab(name, h("select", { disabled: locked, onchange: ev => set(e => e.props[k] = ev.target.value) }, h("option", { value: "" }, "Choose a screen"), ctx.project.screens.filter(x => !x.faceplate).map(x => h("option", { value: x.id, selected: same(k) === x.id }, x.name + (x.popup ? " (pop-up)" : "")))));
    const color = (name, k) => colorField(name, same(k), locked, v => set(e => e.props[k] = v));
    out.push(h("h1", { style: "font-size:22px" }, one ? one.props.label || def?.name || componentOf(one)?.name || { text: "Text", image: "Image", pipe: "Pipe", line: "Line" }[one.type] || one.type : `${c.length} selected`));
    if (locked) out.push(h("p.hint", {}, "Locked. Unlock it to make changes."));
    if (one?.type === "component") { const c = componentOf(one); out.push(c ? lab("Unit name", h("input", { value: one.props.unit || "", placeholder: "R201", maxLength: 60, disabled: locked, "data-main": true, onchange: ev => set(e => { const v = ev.target.value.trim(); if (!e.props.label || e.props.label === e.props.unit) e.props.label = v; e.props.unit = v; link(ctx.project, e, c); }) })) : h("p.err", {}, "This component is not in the project.")); if (c) out.push(h("p.hint", {}, one.props.unit || !c.parts.some(p => /\{unit\}/i.test(p.tag)) ? `Follows ${[...new Set(Object.values(one.bind || {}).map(id => tagById(id)?.name))].join(", ") || "no tags"}.` : `Enter a unit name to link its ${c.parts.length} tag${c.parts.length === 1 ? "" : "s"}.`)); }
    if (one?.type === "button") { out.push(text("Text on the button", "text", { maxLength: 60, "data-main": true }), choice("When pressed", "action", [["set", "Set a value"], ["toggle", "Switch on or off"], ["screen", "Open a screen"], ["faceplate", "Open a faceplate"]])); if (one.props.action === "screen") out.push(screenPick("screen", "Screen")); else if (one.props.action === "faceplate") out.push(...platePick(one, locked, set)); else { if (one.props.action === "set") out.push(text("Value to send", "value")); out.push(tick("Ask before sending", "confirm")); } }
    if (has("minutes")) out.push(number("Minutes shown", same("minutes"), 1, 1440, (e, v) => e.props.minutes = v));
    if (one && "label" in one.props) out.push(text("Name", "label", { "data-main": true }));
    if (has("label")) out.push(choice("Show the name", "labelPos", [["below", "Below"], ["above", "Above"], ["none", "Do not show"]]));
    if (one?.type === "text") out.push(lab("Text", h("textarea", { rows: 3, maxLength: 2000, disabled: locked, onchange: ev => set(e => e.props.text = ev.target.value) }, one.props.text)));
    if (one && def?.cat === "Instruments") out.push(h("div.two", {}, text("Function letters", "letters", { maxLength: 5, "data-main": true }), text("Loop number", "loop", { maxLength: 8 })), choice("Location (ISA-5.1)", "mount", [["field", "In the field"], ["main", "Operator can reach it"], ["behind", "Behind the panel"]]));
    if (one && !(one.type === "button" && ["screen", "faceplate"].includes(one.props.action))) out.push(...dataPanel(one, locked, set));
    if (one && !isPath(one) && !["button", "setpoint"].includes(one.type)) { const auto = faceplateFor({ ...one, props: { ...one.props, click: "" } }, ctx.project.screens); out.push(lab("When an operator clicks it", h("select", { disabled: locked, onchange: ev => set(e => e.props.click = ev.target.value) }, [["", one.type === "trend" ? "Open the Trends page" : auto ? `Open its faceplate, ${auto.name}` : "Open its panel, if it has tags"], ["faceplate", "Open a faceplate I choose"], ["screen", "Open a screen"], ["none", "Nothing"]].map(([v, n]) => h("option", { value: v, selected: (one.props.click || "") === v }, n))))); if (one.props.click === "screen") out.push(screenPick("target", "Screen")); if (one.props.click === "faceplate") out.push(...platePick(one, locked, set)); }
    if (has("size")) out.push(h("div.two", {}, number("Text size", same("size"), 6, 400, (e, v) => e.props.size = v), choice("Align text", "align", [["left", "Left"], ["center", "Center"], ["right", "Right"]])), tick("Bold", "bold"));
    if (has("decimals")) out.push(number("Decimals", same("decimals"), 0, 6, (e, v) => e.props.decimals = Math.round(v))); if (has("unit")) out.push(tick("Show the unit", "unit"));
    if (has("level")) out.push(number("Sample level, %", same("level"), 0, 100, (e, v) => e.props.level = v));
    if (has("width")) out.push(number("Thickness", same("width"), 1, 60, (e, v) => e.props.width = v), tick("Arrow at the end", "arrow")); if (has("dashed")) out.push(tick("Dashed", "dashed"));
    if (one?.type === "image") out.push(tick("Stretch to fit", "stretch"));
    if (has("fill")) out.push(color(c.every(e => e.type === "text") ? "Text color" : "Fill", "fill")); if (has("stroke")) out.push(color(c.every(isPath) ? "Color" : "Outline", "stroke"));
    if (one && !isPath(one)) out.push(h("div.two.tight", {}, number("Left", one.x, -1e4, 1e4, (e, v) => e.x = v), number("Top", one.y, -1e4, 1e4, (e, v) => e.y = v), number("Width", one.w, 4, 1e4, (e, v) => e.w = v), number("Height", one.h, 4, 1e4, (e, v) => e.h = v), number("Turned, °", one.rot || 0, 0, 359, (e, v) => e.rot = v)), def && tick("Mirrored", "flip"));
    const b = (name, fn, off, title) => h("button", { onclick: fn, disabled: off, title }, name);
    if (units().length > 1) out.push(h("h2", {}, "Line up"), h("div.grid3", {}, b("Left", () => align("left")), b("Center", () => align("center")), b("Right", () => align("right")), b("Top", () => align("top")), b("Middle", () => align("middle")), b("Bottom", () => align("bottom"))),
      h("div.grid2", {}, b("Space across", () => align("across"), units().length < 3), b("Space down", () => align("down"), units().length < 3)));
    out.push(h("h2", {}, "Arrange"), h("div.grid2", {}, b("Bring to front", () => order(true)), b("Send to back", () => order(false)), b("Duplicate", duplicate, false, "Ctrl+D"), b("Delete", remove, locked, "Delete"),
      c.some(e => e.group) ? b("Ungroup", ungroup, false, "Ctrl+Shift+G") : b("Group", group, c.length < 2, "Ctrl+G"), b(locked ? "Unlock" : "Lock", () => set(e => { if (locked) delete e.locked; else e.locked = true; }))));
    right.replaceChildren(...grouped(out.filter(Boolean)));
  }
  function platePick(e, off, set) {
    const plates = ctx.project.screens.filter(x => x.faceplate), now = plates.find(x => x.id === e.props.faceplate);
    return [lab("Faceplate", h("select", { disabled: off, onchange: ev => set(x => x.props.faceplate = ev.target.value) }, h("option", { value: "" }, "Choose a faceplate"), plates.map(x => h("option", { value: x.id, selected: x === now }, x.name)))),
      lab("Unit name", h("input", { value: e.props.fpUnit || "", placeholder: unitOf({ ...e, props: { ...e.props, fpUnit: "" } }, id => tagById(id)?.name) || "P-101", maxLength: 120, disabled: off, onchange: ev => set(x => { const v = ev.target.value.trim(); if (v) x.props.fpUnit = v; else delete x.props.fpUnit; }) })), h("p.hint", {}, "The faceplate shows the tags that start with this name."),
      h("div.row", {}, now && h("button", { onclick: () => goto(now) }, "Edit faceplate"), h("button", { disabled: off, onclick: () => newFaceplate(e) }, "New faceplate"))];
  }
  // ---------- linking tags ----------
  // Typing a name that does not exist yet makes a placeholder tag, to be mapped later.
  function tagNamed(name) {
    name = name.trim(); if (/\{unit\}/i.test(name)) return "~" + name.replace(/\{unit\}/gi, "{unit}"); let t = ctx.project.tags.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!t) { t = { id: newId(), name, unit: "", min: null, max: null, writeLevel: "", states: [], source: null }; ctx.project.tags.push(t); }
    return t.id;
  }
  const tagInput = (id, label, off, fn, hint = "") => h("input", { value: tagById(id)?.name || "", "aria-label": label, placeholder: hint, maxLength: 120, disabled: off, autocomplete: "off", onchange: e => fn(e.target.value.trim()), onfocus: e => e.target.setAttribute("list", "tagnames") });
  const unmapped = id => { const t = tagById(id); return !!t && !t.source && !t.calc; };
  function dataPanel(e, off, set) {
    const list = slots(e.type), out = [h("datalist", { id: "tagnames" }, screen.faceplate && [...new Set(ctx.project.tags.map(t => t.name.slice(t.name.lastIndexOf(".") + 1)))].slice(0, 400).map(x => h("option", { value: "{unit}." + x })), ctx.project.tags.map(t => h("option", { value: t.name })))], base = screen.faceplate ? "" : e.props.label || (e.props.letters ? `${e.props.letters}${e.props.loop}` : ""), key = squash(base), stem = screen.faceplate ? "{unit}" : base.replace(/[^\w]/g, "");
    const link = (slot, name) => set(x => { x.bind ||= {}; if (name) x.bind[slot] = tagNamed(name); else delete x.bind[slot]; });
    if (list.length) {
      out.push(h("h2", {}, "Live data"));
      const empty = list.filter(q => !e.bind?.[q.id]), taken = new Set(Object.values(e.bind || {})), found = [];
      if (key) for (const q of empty) { const t = ctx.project.tags.find(t => !taken.has(t.id) && squash(t.name).startsWith(key) && q.match.includes(squash(t.name).slice(key.length))); if (t) { found.push([q.id, t]); taken.add(t.id); } }
      if (found.length && !off) out.push(h("button", { onclick: () => set(x => { x.bind ||= {}; for (const [slot, t] of found) x.bind[slot] = t.id; }) }, `Use ${found.map(f => f[1].name).join(", ")}`));
      else if (key && empty.length === list.length && !off && !SYMBOLS[e.type].plain) out.push(h("button", { onclick: () => set(x => { x.bind = Object.fromEntries(list.filter(q => !["value", "value2", "setpoint"].includes(q.id) || list.length === 1).map(q => [q.id, tagNamed(`${stem}.${q.tag}`)])); }) }, `Create tags for ${base}`));
      for (const q of list) out.push(h("label", {}, q.name, tagInput(e.bind?.[q.id], q.name, off, v => link(q.id, v), stem ? `${stem}.${q.tag}` : "Tag name"), unmapped(e.bind?.[q.id]) && h("span.hint", { style: "font-weight:400" }, "No source yet. Map it under Tags.")));
    }
    const rules = e.rules || [], put = fn => set(x => { x.rules = clone(x.rules || []); fn(x.rules); if (!x.rules.length) delete x.rules; });
    const sel = (value, opts, label, fn) => h("select", { "aria-label": label, disabled: off, onchange: v => fn(v.target.value) }, opts.map(([v, n]) => h("option", { value: v, selected: v === value }, n)));
    out.push(h("h2", {}, "Change the look"), ...rules.map((r, i) => h("div.rule", {}, h("span", {}, "When"), tagInput(r.tag, "Tag to watch", off, v => put(l => l[i].tag = v ? tagNamed(v) : ""), "Tag name"),
      !AMOUNT.includes(r.then) && h("div.row.nowrap", {}, sel(r.op, [["on", "is on"], ["off", "is off"], ["eq", "equals"], ["gt", "is above"], ["lt", "is below"]], "Test", v => put(l => l[i].op = v)), ["eq", "gt", "lt"].includes(r.op) && h("input", { type: "number", step: "any", value: r.value ?? 0, "aria-label": "Compare with", disabled: off, onchange: v => put(l => l[i].value = parseFloat(v.target.value) || 0) })),
      h("div.row.nowrap", {}, sel(r.then, [["fill", "change the fill"], ["outline", "change the outline"], ["show", "show it"], ["hide", "hide it"], ["blink", "make it blink"], ["turn", "turn it with the value"], ["right", "move it right with the value"], ["down", "move it down with the value"]], "Then", v => put(l => l[i].then = v)), AMOUNT.includes(r.then) && h("input", { type: "number", step: "any", value: r.value ?? 0, "aria-label": r.then === "turn" ? "By up to, degrees" : "By up to, pixels", title: r.then === "turn" ? "Degrees at the highest value" : "Pixels at the highest value", disabled: off, onchange: v => put(l => l[i].value = parseFloat(v.target.value) || 0) }), ["fill", "outline"].includes(r.then) && h("input", { type: "color", value: r.color, "aria-label": "Color", disabled: off, onchange: v => put(l => l[i].color = v.target.value) })),
      vivid(r.color) && ["fill", "outline"].includes(r.then) && h("p.hint", {}, "Keep strong color for abnormal conditions (ISA-101)."), h("button.plain", { disabled: off, onclick: () => put(l => l.splice(i, 1)) }, "Remove"))),
      h("button", { disabled: off || rules.length > 11, onclick: () => put(l => l.push({ tag: "", op: "on", value: 0, then: "fill", color: PALETTE.white })) }, "Add a rule"));
    return out;
  }

  // ISA-101 keeps strong color for abnormal conditions, so say so when one is picked.
  function vivid(hex) { const n = /^#[0-9a-f]{6}$/i.test(hex || "") ? [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) : [0, 0, 0], max = Math.max(...n); return max > 60 && (max - Math.min(...n)) / max > .45; }
  function colorField(name, value, off, fn) {
    return h("fieldset", {}, h("legend", {}, name), h("div.row", {}, Object.entries({ "Light grey": PALETTE.body, White: PALETTE.white, "Mid grey": PALETTE.mid, "Blue grey": PALETTE.liquid, "Pipe grey": PALETTE.pipe, "Dark grey": PALETTE.line, "Near black": PALETTE.ink }).map(([n, v]) => h("button.sw", { type: "button", disabled: off, style: `background:${v}`, "aria-label": n, title: n, "aria-pressed": value?.toUpperCase() === v, onclick: () => fn(v) })),
      h("input", { type: "color", value: value || "#ffffff", disabled: off, "aria-label": `${name}, any color`, title: "Any color", onchange: e => fn(e.target.value) })), vivid(value) && h("p.hint", {}, "ISA-101 keeps strong color for alarms and abnormal conditions."));
  }
  function screenPanel() {
    const P = ctx.project, edit = fn => { change(fn, { quiet: true }); refresh(); };
    const size = `${screen.width}x${screen.height}`, sizes = [["1280x720", "1280 × 720"], ["1366x768", "1366 × 768"], ["1920x1080", "1920 × 1080, full HD"], ["2560x1440", "2560 × 1440"], ["3840x2160", "3840 × 2160, 4K"], ["1280x1024", "1280 × 1024, square panel"], ["800x480", "800 × 480, small panel"]];
    if (screen.faceplate) sizes.length = 0; if (!sizes.some(x => x[0] === size)) sizes.unshift([size, size.replace("x", " × ")]);
    const label = e => e.props.label || (e.bind?.value && SYMBOLS[e.type]?.plain && `${SYMBOLS[e.type].name}, ${tagById(e.bind.value)?.name}`) || (e.type === "text" ? e.props.text.split("\n")[0].slice(0, 30) || "Text" : SYMBOLS[e.type]?.cat === "Instruments" ? `${e.props.letters}-${e.props.loop}` : (e.type === "button" && e.props.text) || componentOf(e)?.name || SYMBOLS[e.type]?.name || { pipe: "Pipe", line: "Line", image: "Image" }[e.type] || e.type);
    right.replaceChildren(...grouped([h("h1", { style: "font-size:22px" }, screen.name), lab("Screen name", h("input", { value: screen.name, maxLength: 80, onchange: e => { const v = e.target.value.trim(); if (v) edit(() => screen.name = v); else panel(); } })),
      screen.faceplate ? platePanel(edit) : lab("Size", h("select", { onchange: e => { const [w, y] = e.target.value.split("x").map(Number); edit(() => { screen.width = w; screen.height = y; }); fit(); } }, sizes.map(([v, n]) => h("option", { value: v, selected: v === size }, n)))),
      colorField("Background", screen.background, false, v => edit(() => screen.background = v)),
      screen.faceplate ? "" : h("details", { open: !!(screen.popup || screen.base) }, h("summary", {}, "How operators use it"), h("div", { style: "display:grid;gap:12px;padding-top:8px" }, lab("Display level (ISA-101)", h("select", { onchange: e => edit(() => screen.level = +e.target.value) }, [[1, "1, overview of the whole area"], [2, "2, control of one unit"], [3, "3, detail of one item"], [4, "4, diagnostics"]].map(([v, n]) => h("option", { value: v, selected: (screen.level || 2) === v }, n)))),
        lab("Draw on top of", h("select", { onchange: e => edit(() => { if (e.target.value) screen.base = e.target.value; else delete screen.base; }) }, h("option", { value: "" }, "Nothing, a plain screen"), P.screens.filter(x => x !== screen && !x.faceplate && !below(x).includes(screen)).map(x => h("option", { value: x.id, selected: screen.base === x.id }, x.name)))),
        h("label.tick", {}, h("input", { type: "checkbox", checked: !!screen.popup, onchange: e => edit(() => { if (e.target.checked) screen.popup = true; else delete screen.popup; }) }), "Open as a pop-up window"))),
      h("div.grid2", {}, !screen.faceplate && h("button", { disabled: P.home === screen.id, onclick: () => edit(() => P.home = screen.id) }, P.home === screen.id ? "Home screen" : "Make it home"), h("button", { onclick: () => addScreen(screen) }, "Duplicate"),
        h("button", { disabled: !screen.faceplate && P.screens.filter(x => !x.faceplate).length < 2, onclick: () => { const i = P.screens.indexOf(screen); change(() => { P.screens.splice(i, 1); if (P.home === screen.id) P.home = P.screens.find(x => !x.faceplate).id; for (const x of P.screens) if (x.base === screen.id) delete x.base; }, { quiet: true }); goto(P.screens[Math.max(0, i - 1)]); toast("Deleted. Undo brings it back."); } }, screen.faceplate ? "Delete faceplate" : "Delete screen")),
      h("h2", {}, els().length ? "On this screen" : "Nothing here yet"), els().length ? h("div.objs", {}, [...els()].reverse().map(e => h("button.scr", { onclick: () => { select(mates(e)); svg.focus({ preventScroll: true }); } }, label(e), e.locked && h("span.hint", {}, " Locked")))) : h("p.hint", {}, "Click a symbol to add it, or drag it onto the screen.")].filter(Boolean)));
  }

  function platePanel(edit) {
    const P = ctx.project, side = (name, k, lo, hi) => lab(name, h("input", { type: "number", min: lo, max: hi, value: screen[k], onchange: e => { const v = Math.round(+e.target.value); if (!Number.isFinite(v) || !v) return panel(); edit(() => screen[k] = Math.min(hi, Math.max(lo, v))); fit(); } }));
    const kinds = [...new Set([...(screen.for || []), ...P.screens.filter(x => !x.faceplate).flatMap(x => x.elements.filter(e => !isPath(e) && Object.keys(e.bind || {}).length && !SYMBOLS[e.type]?.plain).map(kindOf))])].sort((a, b) => kindName(a).localeCompare(kindName(b)));
    return h("div", { style: "display:grid;gap:12px" }, h("div.two", {}, side("Width", "width", 160, 1600), side("Height", "height", 120, 1200)), h("p.hint", {}, "Use {unit} in tags and text. Clicking pump P-101 turns {unit}.Run into P-101.Run."),
      h("fieldset", {}, h("legend", {}, "Opens by itself for"), kinds.length ? kinds.map(k => { const other = P.screens.find(x => x !== screen && x.for?.includes(k)); return h("label.tick", {}, h("input", { type: "checkbox", checked: !!screen.for?.includes(k), onchange: e => edit(() => { for (const x of P.screens) if (x.for) x.for = x.for.filter(q => q !== k); if (e.target.checked) screen.for = [...(screen.for || []), k]; }) }), kindName(k), other && h("span.hint", {}, `now ${other.name}`)); }) : h("p.hint", {}, "Link symbols to tags first, or choose this faceplate on a symbol.")));
  }
  left.append(screenBox, h("h2", {}, "Symbols"), h("input", { type: "search", placeholder: "Find a symbol", "aria-label": "Find a symbol", oninput: e => { search = e.target.value; symbolList(); } }), listBox);
  symbolList(); lastScreen = screen.id; refresh(); state.textContent = "Saved"; requestAnimationFrame(fit);
  return { full: () => toolbar(), dirty: () => dirty, values() {}, close() { closed = true; document.removeEventListener("keydown", keys); clearTimeout(saveTimer); root.classList.remove("editor"); if (!asking) flush(); } };
}
