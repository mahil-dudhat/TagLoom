// A small line chart, used by the trend symbol, equipment panels and the Trends page.
import { s, PALETTE } from "./symbols.js";
import { show } from "./format.js";
export const PENS = [["#123F72", ""], ["#8A4B08", "9 4"], ["#3D6B35", "3 3"], ["#6B3F7D", "12 3 3 3"]];
const STEP = [1, 5, 10, 30, 60, 300, 600, 1800, 3600, 7200, 21600, 43200, 86400, 172800, 604800].map(x => x * 1000);
const clock = (t, step) => { const d = new Date(t); return step >= 86400e3 ? d.toLocaleDateString([], { month: "short", day: "numeric" }) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", ...(step < 60e3 && { second: "2-digit" }), hour12: false }); };

// series: [{ tag, points: [[time, value or null]] }]
export function chart(series, { from, to, w, h, small }) {
  const one = series.length === 1, L = small ? 6 : 58, R = small ? 6 : 12, T = small ? 6 : 12, B = small ? 6 : 26, g = s("g", { "font-size": 13, fill: PALETTE.ink }), W = Math.max(1, w - L - R), H = Math.max(1, h - T - B), x = t => L + (t - from) / (to - from || 1) * W;
  g.append(s("rect", { width: w, height: h, fill: "#fff", stroke: PALETTE.mid, "stroke-width": 1 }));
  const scale = q => { let lo = q.tag.min, hi = q.tag.max; if (lo === null || lo === undefined || hi === null || hi === undefined) { const v = q.points.map(p => p[1]).filter(v => v !== null); lo = Math.min(...v); hi = Math.max(...v); if (!v.length) { lo = 0; hi = 1; } const pad = (hi - lo) * .1 || Math.abs(hi) * .1 || 1; lo -= pad; hi += pad; } return [lo, hi]; };
  const scales = series.map(scale);
  if (!small) {
    const step = STEP.find(q => (to - from) / q <= Math.max(2, W / 90)) || STEP.at(-1), off = new Date(from).getTimezoneOffset() * 60000;
    for (let i = 0; i <= 4; i += H < 56 ? 4 : 1) { const y = T + H * i / 4, v = scales[0] && scales[0][1] - (scales[0][1] - scales[0][0]) * i / 4; g.append(s("path", { d: `M${L} ${y}H${L + W}`, stroke: "#DDE1E3" }), s("text", { x: L - 7, y: y + 4, "text-anchor": "end" }, one ? show(v, {}, Math.abs(scales[0][1] - scales[0][0]) < 10 ? 1 : 0) : 100 - i * 25 + " %")); }
    for (let t = Math.ceil((from - off) / step) * step + off; t <= to; t += step) g.append(s("path", { d: `M${x(t)} ${T}V${T + H}`, stroke: "#DDE1E3" }), x(t) > L + 20 && x(t) < L + W - 18 ? s("text", { x: x(t), y: h - 8, "text-anchor": "middle" }, clock(t, step)) : "");
  }
  series.forEach((q, i) => {
    const [lo, hi] = scales[i], y = v => T + H * (1 - Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1)))), bool = q.tag.source?.dataType === "Boolean" || q.step; let d = "", pen = false, last = null;
    for (const [t, v] of q.points) { if (v === null) { if (last !== null && pen) d += `H${x(t).toFixed(1)}`; pen = false; last = null; continue; } const X = x(Math.max(from, t)).toFixed(1), Y = y(v).toFixed(1); d += pen ? (bool ? `H${X}V${Y}` : `L${X} ${Y}`) : `M${X} ${Y}`; pen = true; last = v; }
    if (pen && last !== null) d += `H${x(to).toFixed(1)}`; // the value holds until it changes
    if (d) g.append(s("path", { d, fill: "none", stroke: PENS[i % 4][0], "stroke-width": small ? 2 : 2.2, "stroke-dasharray": PENS[i % 4][1], "stroke-linejoin": "round" }));
  });
  return g;
}
