// Custom components: an imported SVG whose parts follow tags.
// Only drawing elements and drawing attributes are let through, so a file from anywhere is safe to show.
import { s } from "./symbols.js";
const TAGS = new Set("svg g path rect circle ellipse line polyline polygon text tspan defs lineargradient radialgradient stop clippath".split(" "));
const ATTRS = new Set("id d x y x1 y1 x2 y2 cx cy r rx ry fx fy dx dy width height points transform fill fill-opacity fill-rule clip-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity opacity font-size font-family font-weight font-style text-anchor dominant-baseline letter-spacing clip-path offset stop-color stop-opacity gradientunits gradienttransform spreadmethod clippathunits display visibility paint-order".split(" "));
const CASE = { lineargradient: "linearGradient", radialgradient: "radialGradient", clippath: "clipPath", gradientunits: "gradientUnits", gradienttransform: "gradientTransform", spreadmethod: "spreadMethod", clippathunits: "clipPathUnits" };
const SHAPES = "path,rect,circle,ellipse,line,polyline,polygon,text,g";
const safe = v => !/url\s*\(\s*(?!["']?#)|javascript:|expression|@import|\\/i.test(v) && v.length < 200000;
const styles = t => Object.fromEntries(String(t).split(";").map(x => x.split(/:(.*)/s).map(y => y?.trim())).filter(x => x[0] && x[1]).map(([k, v]) => [k.toLowerCase(), v.replace(/\s*!important/i, "")]));

// Reads a file into { svg, w, h }, or explains why it cannot.
export function readSvg(text) {
  if (text.length > 900000) throw new Error("That SVG is too large. Keep it under 900 KB.");
  const doc = new DOMParser().parseFromString(text, "image/svg+xml"), root = doc.documentElement; if (doc.querySelector("parsererror") || root.localName !== "svg") throw new Error("That file is not an SVG drawing.");
  const classes = {}; for (const st of root.querySelectorAll("style")) for (const m of st.textContent.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const q of m[1].split(",")) { const c = /^\s*\.([\w-]+)\s*$/.exec(q); if (c) classes[c[1]] = { ...classes[c[1]], ...styles(m[2]) }; }
  const box = (root.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number), size = k => parseFloat(root.getAttribute(k)) || 0, [bx, by, bw, bh] = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box : [0, 0, size("width") || 100, size("height") || 100];
  const copy = (from, to, n) => { if (n > 60) return; for (const c of from.childNodes) { if (c.nodeType === 3) { if (["text", "tspan"].includes(from.localName)) to.append(c.textContent.slice(0, 2000)); continue; } if (c.nodeType !== 1 || !TAGS.has(c.localName.toLowerCase()) || c.localName === "svg") continue; const e = document.createElementNS("http://www.w3.org/2000/svg", CASE[c.localName.toLowerCase()] || c.localName.toLowerCase()); const all = {}; for (const a of c.attributes) all[a.name.toLowerCase()] = a.value; for (const k of (c.getAttribute("class") || "").split(/\s+/)) Object.assign(all, classes[k]); Object.assign(all, styles(all.style || "")); for (const [k, v] of Object.entries(all)) if (ATTRS.has(k) && safe(v)) e.setAttribute(CASE[k] || k, v); copy(c, e, n + 1); to.append(e); } };
  const out = s("svg", { viewBox: `${bx} ${by} ${bw} ${bh}` }); copy(root, out, 0); if (!out.querySelector(SHAPES)) throw new Error("There is nothing to draw in that SVG. Pictures embedded in it are not supported.");
  const k = Math.min(1, 300 / Math.max(bw, bh)) * (Math.max(bw, bh) < 40 ? 100 / Math.max(bw, bh) : 1);
  return { svg: new XMLSerializer().serializeToString(out), w: Math.round(bw * k) || 1, h: Math.round(bh * k) || 1 };
}
const cache = new Map(); let copies = 0;
export function template(c) { // cleaned again here, because a project file could have been edited by hand
  let t = cache.get(c.svg); if (t) return t;
  try { t = new DOMParser().parseFromString(readSvg(c.svg).svg, "image/svg+xml").documentElement; [...t.querySelectorAll(SHAPES)].filter(e => !e.closest("defs,clipPath")).forEach((e, i) => e.setAttribute("data-part", i)); } catch { t = s("svg", { viewBox: "0 0 10 10" }, s("path", { d: "M0 0H10V10H0ZL10 10", fill: "none", stroke: "#1F2A30" })); }
  if (cache.size > 300) cache.clear(); cache.set(c.svg, t); return t;
}
const shade = (a, b, k) => "#" + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");
// value(i) gives what part i's tag is worth: { ok, v, part, text }, or null while designing.
export function drawComponent(c, w, h, value) {
  const n = document.importNode(template(c), true), pre = `c${++copies}_`;
  for (const e of n.querySelectorAll("[id]")) e.id = pre + e.id; for (const e of n.querySelectorAll("*")) for (const a of [...e.attributes]) if (a.value.includes("url(")) e.setAttribute(a.name, a.value.replace(/url\(\s*["']?#([^)"']+)["']?\s*\)/g, (_, i) => `url(#${pre}${i})`));
  n.setAttribute("width", w); n.setAttribute("height", h); n.setAttribute("preserveAspectRatio", "none"); n.setAttribute("overflow", "visible");
  const box = n.viewBox.baseVal, kx = box.width / w || 1, ky = box.height / h || 1;
  c.parts.forEach((p, i) => {
    const e = n.querySelector(`[data-part="${p.part}"]`), x = value?.(i); if (!e || !x?.ok) return; const paintable = e.localName === "g" ? [e, ...e.querySelectorAll(SHAPES)] : [e], fill = f => paintable.forEach(q => { if (q === e || (q.getAttribute("fill") && q.getAttribute("fill") !== "none")) q.setAttribute("fill", f); }), css = t => e.setAttribute("style", (e.getAttribute("style") || "") + ";" + t);
    if (p.do === "fill") { const id = `${pre}f${i}`, part = Math.round(x.part * 1000) / 10, base = e.getAttribute("fill") && !/url|none/.test(e.getAttribute("fill")) ? e.getAttribute("fill") : p.off; const g = s("linearGradient", { id, x1: 0, y1: 1, x2: 0, y2: 0 }, s("stop", { offset: part + "%", "stop-color": p.on }), s("stop", { offset: part + "%", "stop-color": base === p.on ? "#EEF0F1" : base })); n.prepend(g); fill(`url(#${id})`); }
    else if (p.do === "color") fill(x.v ? p.on : p.off); else if (p.do === "darken") fill(shade("#EEF0F1", "#4A5860", x.part));
    else if ((p.do === "show" && !x.v) || (p.do === "hide" && x.v)) e.setAttribute("display", "none");
    else if (p.do === "spin" && x.v) e.classList.add("spin"); else if (p.do === "blink" && x.v) e.classList.add("blink");
    else if (p.do === "turn") css(`transform-box:fill-box;transform-origin:center;rotate:${x.part * (p.amount ?? 270)}deg`);
    else if (p.do === "right" || p.do === "down") css(`translate:${p.do === "right" ? x.part * (p.amount ?? 50) * kx : 0}px ${p.do === "down" ? x.part * (p.amount ?? 50) * ky : 0}px`);
    else if (p.do === "text") { const t = e.localName === "text" ? e : e.querySelector("text"); if (t) t.textContent = x.text; }
  });
  return n;
}
export const nameFor = (pattern, unit) => pattern.replace(/\{unit\}/gi, unit);
