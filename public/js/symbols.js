// The symbol library. Every symbol is drawn in a 0 to 100 box and stretched to its size,
// so adding one means adding an entry to SYMBOLS. Equipment is grey on purpose: following
// ISA-101, strong color is kept for alarms and abnormal conditions.
import { show } from "./format.js";
import { chart, PENS } from "./trend.js";
import { drawComponent } from "./components.js";
export const PALETTE = { body: "#EEF0F1", line: "#4A5860", liquid: "#8FA3AE", pipe: "#66757D", ink: "#1F2A30", ground: "#D3D6D8", white: "#FFFFFF", mid: "#B4BABE", stopped: "#7F8C93", value: "#123F72", abnormal: "#B3261E" };
// Alarm priorities. The number is always shown too, so color is never the only sign.
export const PRIORITY = { 1: { name: "High", color: "#B3261E", ink: "#FFFFFF" }, 2: { name: "Medium", color: "#F0A030", ink: "#1F2A30" }, 3: { name: "Low", color: "#F7E27A", ink: "#1F2A30" } };
const NS = "http://www.w3.org/2000/svg";
export function s(tag, attrs, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v);
  e.append(...kids.flat(9).filter(x => x !== null && x !== undefined && x !== false));
  return e;
}
let clip = 0;

// Drawing tools for one symbol: coordinates are 0 to 100, results are in pixels.
function pen(w, h, p, rot = 0) {
  const X = v => v * w / 100, Y = v => v * h / 100, m = Math.min(w, h);
  const scale = d => { let i = 0; return d.replace(/-?\d+(\.\d+)?/g, n => +(i++ % 2 ? Y(+n) : X(+n)).toFixed(2)); }; // M, L, C, Q and Z only
  return {
    w, h,
    path: (d, a) => s("path", { d: scale(d), ...a }),
    ell: (cx, cy, rx, ry, a) => s("ellipse", { cx: X(cx), cy: Y(cy), rx: X(rx), ry: Y(ry), ...a }),
    rect: (x, y, rw, rh, a) => s("rect", { x: X(x), y: Y(y), width: X(rw), height: Y(rh), ...a }),
    text: (x, y, t, size, a) => s("text", { x: X(x), y: Y(y), "font-size": m * size, "text-anchor": "middle", "dominant-baseline": "central", fill: PALETTE.ink, stroke: "none", "font-weight": 600, ...a }, String(t)),
    // A closed shape with liquid in it, filled from "bottom" up towards "top".
    vessel(d, top = 0, bottom = 100) {
      const id = "clip" + ++clip, part = Math.min(100, Math.max(0, +p.level || 0)) / 100, span = Y(bottom - top) * part;
      let q = ((Math.round(rot / 90) % 4) + 4) % 4; if (p.flip && q % 2) q = 4 - q; // liquid stays at the bottom when a vessel is turned
      const box = [{ x: 0, y: Y(bottom) - span, width: w, height: span }, { x: w * (1 - part), y: 0, width: w * part, height: h }, { x: 0, y: Y(top), width: w, height: span }, { x: 0, y: 0, width: w * part, height: h }][q];
      return [s("clipPath", { id }, s("path", { d: scale(d) })), s("path", { d: scale(d) }),
        s("rect", { ...box, fill: PALETTE.liquid, stroke: "none", "clip-path": `url(#${id})` }), s("path", { d: scale(d), fill: "none" })];
    }
  };
}
const none = { fill: "none" }, dark = { fill: PALETTE.line, stroke: "none" };
const SIDES = [[0, 50], [100, 50]], FOUR = [[0, 50], [100, 50], [50, 0], [50, 100]];
const TANKPORTS = [[50, 0], [50, 100], [0, 12], [100, 12], [0, 88], [100, 88]];
const DOME = "M0 15C0 -5 100 -5 100 15L100 85C100 105 0 105 0 85Z";
const BOW = "M0 0L0 100L100 0L100 100Z";
const LEVEL = { level: 50 };

// name, category, size, tag prefix, connection points, extra settings, drawing
export const SYMBOLS = {
  tank: { name: "Tank", cat: "Vessels", w: 120, h: 200, tag: "TK", ports: TANKPORTS, props: LEVEL, draw: k => k.vessel("M0 6Q0 0 10 0L90 0Q100 0 100 6L100 94Q100 100 90 100L10 100Q0 100 0 94Z") },
  vessel: { name: "Pressure vessel", cat: "Vessels", w: 110, h: 200, tag: "V", ports: [[50, 0], [50, 100], [0, 20], [100, 20], [0, 80], [100, 80]], props: LEVEL, draw: k => k.vessel(DOME) },
  drum: { name: "Horizontal drum", cat: "Vessels", w: 220, h: 90, tag: "V", ports: [[25, 0], [75, 0], [25, 100], [75, 100], [0, 50], [100, 50]], props: LEVEL, draw: k => k.vessel("M12 0L88 0C104 0 104 100 88 100L12 100C-4 100 -4 0 12 0Z") },
  hopper: { name: "Silo or hopper", cat: "Vessels", w: 120, h: 190, tag: "TK", ports: [[50, 0], [50, 100], [0, 12], [100, 12]], props: LEVEL, draw: k => k.vessel("M0 0L100 0L100 65L58 100L42 100L0 65Z") },
  basin: { name: "Open basin", cat: "Vessels", w: 260, h: 100, tag: "TK", ports: [[0, 25], [100, 25], [0, 88], [100, 88], [50, 100]], props: LEVEL, draw: k => [...k.vessel("M0 0L0 100L100 100L100 0Z").slice(0, 3).map((n, i) => { if (i === 1) n.setAttribute("stroke", "none"); return n; }), k.path("M0 0L0 100L100 100L100 0", none)] },
  column: { name: "Column", cat: "Vessels", w: 70, h: 280, tag: "C", ports: [[50, 0], [50, 100], [0, 25], [100, 25], [0, 50], [100, 50], [0, 75], [100, 75]], draw: k => [k.path("M0 6C0 -2 100 -2 100 6L100 94C100 102 0 102 0 94Z"), ...[20, 30, 40, 50, 60, 70, 80].map((y, i) => k.path(i % 2 ? `M20 ${y}L100 ${y}` : `M0 ${y}L80 ${y}`, none))] },
  reactor: { name: "Agitated reactor", cat: "Vessels", w: 140, h: 220, tag: "R", ports: [[0, 30], [100, 30], [50, 100], [0, 80], [100, 80]], props: LEVEL, draw: k => [...k.vessel("M0 28C0 14 100 14 100 28L100 88C100 104 0 104 0 88Z", 18, 100), k.path("M50 8L50 78M26 78L74 78M26 74L26 82M74 74L74 82", { ...none, stroke: PALETTE.ink }), k.rect(38, 0, 24, 9)] },

  pump: { name: "Centrifugal pump", cat: "Pumps and drives", w: 70, h: 60, tag: "P", ports: [[0, 55], [100, 20]], draw: k => [k.path("M43 5L100 5L100 35L43 35Z"), k.ell(43, 55, 43, 45)] },
  pdpump: { name: "Gear pump", cat: "Pumps and drives", w: 60, h: 60, tag: "P", ports: SIDES, draw: k => [k.ell(50, 50, 50, 50), k.ell(50, 32, 18, 18), k.ell(50, 68, 18, 18)] },
  motor: { name: "Motor", cat: "Pumps and drives", w: 54, h: 54, tag: "M", ports: FOUR, draw: k => [k.ell(50, 50, 50, 50), k.text(50, 52, "M", .5)] },
  compressor: { name: "Compressor", cat: "Pumps and drives", w: 100, h: 80, tag: "K", ports: SIDES, draw: k => k.path("M0 0L100 25L100 75L0 100Z") },
  fan: { name: "Fan or blower", cat: "Pumps and drives", w: 64, h: 64, tag: "FN", ports: SIDES, draw: k => [k.ell(50, 50, 50, 50), k.path("M50 50C22 8 78 8 50 50C22 92 78 92 50 50Z", { fill: PALETTE.mid })] },
  agitator: { name: "Agitator", cat: "Pumps and drives", w: 60, h: 130, tag: "AG", ports: [], draw: k => [k.path("M50 14L50 92M10 92L90 92M10 86L10 98M90 86L90 98", none), k.rect(28, 0, 44, 16)] },
  conveyor: { name: "Conveyor", cat: "Pumps and drives", w: 240, h: 32, tag: "CV", ports: [], draw: k => [k.path("M6 0L94 0C102 0 102 100 94 100L6 100C-2 100 -2 0 6 0Z"), ...[7, 28.5, 50, 71.5, 93].map(x => k.ell(x, 50, 4, 30, { fill: PALETTE.mid }))] },

  valve: { name: "Valve", cat: "Valves", w: 56, h: 32, tag: "XV", ports: SIDES, draw: k => k.path(BOW) },
  handvalve: { name: "Hand valve", cat: "Valves", w: 56, h: 52, tag: "HV", ports: [[0, 69], [100, 69]], draw: k => [k.path("M50 69L50 4M26 4L74 4", none), k.path("M0 38L0 100L100 38L100 100Z")] },
  controlvalve: { name: "Control valve", cat: "Valves", w: 56, h: 60, tag: "FCV", ports: [[0, 73], [100, 73]], draw: k => [k.path("M50 73L50 26", none), k.path("M18 27C18 -9 82 -9 82 27Z"), k.path("M0 46L0 100L100 46L100 100Z")] },
  solenoid: { name: "Solenoid valve", cat: "Valves", w: 56, h: 60, tag: "XV", ports: [[0, 73], [100, 73]], draw: k => [k.path("M50 73L50 34", none), k.rect(30, 0, 40, 36), k.text(50, 19, "S", .3), k.path("M0 46L0 100L100 46L100 100Z")] },
  threeway: { name: "Three-way valve", cat: "Valves", w: 56, h: 48, tag: "XV", ports: [[0, 33], [100, 33], [50, 100]], draw: k => k.path("M0 0L0 66L50 33ZM100 0L100 66L50 33ZM22 100L78 100L50 33Z") },
  mov: { name: "Motor operated valve", cat: "Valves", w: 56, h: 66, tag: "MOV", ports: [[0, 76], [100, 76]], s: "open closed position fault command", draw: k => [k.path("M50 76L50 38", none), k.ell(50, 19, 22, 19), k.text(50, 20, "M", .28), k.path("M0 52L0 100L100 52L100 100Z")] },
  check: { name: "Check valve", cat: "Valves", w: 50, h: 32, tag: "CK", ports: SIDES, draw: k => [k.path("M0 0L0 100M100 0L100 100M0 0L100 100", none), k.ell(0, 0, 7, 11, dark)] },
  relief: { name: "Relief valve", cat: "Valves", w: 48, h: 70, tag: "PSV", ports: [[40, 100], [100, 62]], draw: k => [k.path("M40 62L40 4M22 14L58 24M22 26L58 36", none), k.path("M10 100L70 100L40 62ZM100 40L100 84L40 62Z")] },

  ifr: { name: "Floating roof tank", cat: "Terminals and storage", w: 200, h: 170, tag: "TK", ports: [[0, 90], [100, 90], [0, 30], [100, 30], [50, 0]], props: LEVEL, draw: (k, p) => { const y = 100 - Math.min(100, Math.max(0, +p.level || 0)) * .8; return [k.path("M0 18C20 -5 80 -5 100 18Z"), ...k.vessel("M0 18L100 18L100 100L0 100Z", 20, 100), k.path(`M3 ${y}L97 ${y}`, { ...none, stroke: PALETTE.ink, "stroke-width": 4 }), k.path(`M12 ${y}L12 ${y - 4}M88 ${y}L88 ${y - 4}`, { ...none, "stroke-width": 3 })]; } },
  conetank: { name: "Cone roof tank", cat: "Terminals and storage", w: 200, h: 160, tag: "TK", ports: [[0, 90], [100, 90], [0, 30], [100, 30], [50, 0]], props: LEVEL, draw: k => [k.path("M0 16L50 0L100 16Z"), ...k.vessel("M0 16L100 16L100 100L0 100Z", 18, 100)] },
  railcar: { name: "Rail tank car", cat: "Terminals and storage", w: 230, h: 100, tag: "RC", ports: [[50, 0], [50, 78]], props: LEVEL, s: "level value", draw: k => [k.rect(43, 0, 14, 10), ...k.vessel("M10 8L90 8C101 8 101 70 90 70L10 70C-1 70 -1 8 10 8Z", 8, 70), k.path("M0 76L100 76M46 70L46 78L54 78L54 70", { ...none, "stroke-width": 3.5 }), ...[12, 24, 76, 88].map(x => k.ell(x, 90, 4.4, 10, { fill: PALETTE.mid }))] },
  tanktruck: { name: "Tank truck", cat: "Terminals and storage", w: 260, h: 110, tag: "TR", ports: [[45, 0], [35, 80]], props: LEVEL, s: "level value", draw: k => [...k.vessel("M4 8L72 8C78 8 78 68 72 68L4 68C-2 68 -2 8 4 8Z", 8, 68), k.path("M22 8L22 68M40 8L40 68M58 8L58 68", none), k.path("M0 76L78 76", { ...none, "stroke-width": 4 }), k.path("M80 76L80 24L91 24L97 48L100 52L100 80L80 80Z"), k.path("M84 30L90 30L94 48L84 48Z", { fill: PALETTE.white }), ...[8, 18, 66, 90].map(x => k.ell(x, 88, 4.6, 11, { fill: PALETTE.mid }))] },
  ship: { name: "Marine vessel", cat: "Terminals and storage", w: 460, h: 170, tag: "VS", ports: [[42, 40], [56, 40], [30, 40]], props: LEVEL, s: "level value", draw: k => [k.path("M4 46L18 46L18 8L22 8L22 0L26 0L26 8L30 8L30 46Z"), k.path("M20 16L28 16M20 26L28 26M20 36L28 36", { ...none, "stroke-width": 1.5 }), k.path("M0 46L96 46L100 40L92 92C91 98 88 100 84 100L10 100C4 100 2 96 2 90Z"), ...k.vessel("M32 52L88 52L84 92L32 92Z", 52, 92), k.path("M46 52L46 92M60 52L60 92M74 52L73 92", none), k.path("M34 46L34 40L88 40L88 46M42 40L42 46M56 40L56 46", none)] },
  loadarm: { name: "Loading arm", cat: "Terminals and storage", w: 110, h: 130, tag: "LA", ports: [[12, 100], [94, 88]], s: "open value", draw: k => [k.path("M6 100L6 40L18 40L18 100Z"), k.path("M12 44L56 8L94 48L94 86", { ...none, "stroke-width": 7 }), k.path("M12 44L56 8L94 48L94 86", { ...none, stroke: PALETTE.body, "stroke-width": 3 }), k.ell(12, 44, 8, 7), k.ell(56, 8, 7, 6), k.ell(94, 48, 6, 5), k.path("M84 78L100 78L100 90L84 90Z")] },
  flowmeter: { name: "Flow meter", cat: "Terminals and storage", w: 64, h: 40, tag: "FE", ports: SIDES, s: "value value2", draw: k => [k.path("M0 20L12 20L12 80L0 80ZM88 20L100 20L100 80L88 80Z"), k.rect(12, 8, 76, 84), k.path("M50 50L34 24M50 50L66 24M50 50L34 76M50 50L66 76", { ...none, "stroke-width": 3 }), k.ell(50, 50, 6, 9, dark)] },
  strainer: { name: "Basket strainer", cat: "Terminals and storage", w: 60, h: 62, tag: "S", ports: [[0, 30], [100, 30]], s: "value", draw: k => [k.path("M0 14L100 14L100 46L72 46L72 100L28 100L28 46L0 46Z"), k.path("M36 14L36 90L64 90L64 14", { ...none, "stroke-dasharray": "4 3" }), k.rect(24, 0, 52, 14)] },
  pigtrap: { name: "Pig launcher or receiver", cat: "Terminals and storage", w: 220, h: 50, tag: "V", ports: [[100, 50], [0, 50], [62, 100], [28, 0]], s: "value", draw: k => [k.path("M8 0L62 0L74 24L100 24L100 76L74 76L62 100L8 100Z"), k.path("M0 -6L8 -6L8 106L0 106Z", { fill: PALETTE.mid }), k.path("M22 100L22 124M50 100L50 124", { ...none, "stroke-width": 4 })] },
  prover: { name: "Meter prover", cat: "Terminals and storage", w: 200, h: 80, tag: "PR", ports: [[0, 20], [0, 80]], s: "value", draw: k => [k.path("M0 20L88 20C102 20 102 80 88 80L0 80", { ...none, "stroke-width": 13 }), k.path("M0 20L88 20C102 20 102 80 88 80L0 80", { ...none, stroke: PALETTE.body, "stroke-width": 8 }), k.path("M22 6L22 34M70 6L70 34M22 66L22 94M70 66L70 94", { ...none, "stroke-width": 3 })] },
  aireliminator: { name: "Air eliminator", cat: "Terminals and storage", w: 60, h: 100, tag: "V", ports: [[0, 75], [100, 75], [50, 0]], s: "value", draw: k => [k.path("M0 22C0 -5 100 -5 100 22L100 88C100 104 0 104 0 88Z"), k.path("M0 50L100 50", { ...none, "stroke-dasharray": "5 4" }), k.ell(50, 40, 12, 7, { fill: PALETTE.mid })] },
  offpage: { name: "Off-page connector", cat: "Instruments", w: 190, h: 46, ports: SIDES, s: "", props: { text: "To tank farm", text2: "" }, draw: (k, p) => [k.path("M0 0L86 0L100 50L86 100L0 100Z"), k.text(47, p.text2 ? 34 : 52, p.text || "", .36), p.text2 && k.text(47, 72, p.text2, .3, { "font-weight": 400 })] },

  exchanger: { name: "Heat exchanger", cat: "Heating and treatment", w: 80, h: 80, tag: "E", ports: FOUR, draw: k => [k.ell(50, 50, 50, 50), k.path("M0 50L28 50L40 24L60 76L72 50L100 50", none)] },
  heater: { name: "Electric heater", cat: "Heating and treatment", w: 90, h: 50, tag: "H", ports: SIDES, draw: k => [k.rect(0, 0, 100, 100), k.path("M12 50L22 24L36 76L50 24L64 76L78 24L88 50", none)] },
  cooler: { name: "Fan cooler", cat: "Heating and treatment", w: 130, h: 70, tag: "E", ports: [[0, 25], [100, 25]], draw: k => [k.rect(0, 0, 100, 50), k.path("M8 25L20 10L32 40L44 10L56 40L68 10L80 40L92 25", none), k.path("M50 78C24 58 24 98 50 78C76 58 76 98 50 78Z", { fill: PALETTE.mid }), k.path("M50 78L50 50", none)] },
  filter: { name: "Filter", cat: "Heating and treatment", w: 60, h: 80, tag: "F", ports: FOUR, draw: k => [k.path("M0 0L100 0L100 70L50 100L0 70Z"), k.path("M0 35L100 35", { ...none, "stroke-dasharray": "6 4" })] },
  boiler: { name: "Boiler", cat: "Heating and treatment", w: 160, h: 150, tag: "B", ports: [[25, 20], [75, 20], [0, 85], [100, 85]], draw: k => [k.path("M80 20L80 0L92 0L92 20"), k.rect(0, 20, 100, 80), k.path("M50 90C22 84 40 62 48 48C50 60 60 56 58 44C76 60 78 84 50 90Z", { fill: PALETTE.mid })] },

  instrument: { name: "Field instrument", cat: "Instruments", w: 56, h: 56, ports: FOUR, props: { letters: "FT", loop: "101", mount: "field" }, draw: (k, p) => [k.ell(50, 50, 50, 50), ...tagText(k, p)] },
  shared: { name: "DCS display", cat: "Instruments", w: 56, h: 56, ports: FOUR, props: { letters: "FIC", loop: "101", mount: "main" }, draw: (k, p) => [k.rect(0, 0, 100, 100), k.ell(50, 50, 50, 50), ...tagText(k, p)] },
  computer: { name: "Computer function", cat: "Instruments", w: 64, h: 56, ports: FOUR, props: { letters: "FY", loop: "101", mount: "field" }, draw: (k, p) => [k.path("M25 0L75 0L100 50L75 100L25 100L0 50Z"), ...tagText(k, p)] },
  plc: { name: "PLC function", cat: "Instruments", w: 60, h: 60, ports: FOUR, props: { letters: "YS", loop: "101", mount: "field" }, draw: (k, p) => [k.rect(0, 0, 100, 100), k.path("M50 0L100 50L50 100L0 50Z"), ...tagText(k, p, .22)] },

  value: { name: "Value", cat: "Live displays", w: 130, h: 34, ports: [], props: { decimals: 1, unit: true, box: true }, plain: true, draw: (k, p, d) => [p.box !== false && k.rect(0, 0, 100, 100, { fill: PALETTE.body, stroke: PALETTE.mid, "stroke-width": 1.5 }), !d.value && k.text(50, 53, "0.0", .6), d.value && k.text(50, 53, d.value.text, d.value.ok ? .6 : .46, { fill: d.value.ok ? PALETTE.value : PALETTE.ink, "font-weight": d.value.ok ? 600 : 400 })] },
  bar: { name: "Range bar", cat: "Live displays", w: 40, h: 180, ports: [], props: { decimals: 1 }, plain: true, draw(k, p, d) {
    const f = d.value?.ok ? d.value.part * 100 : d.value ? 0 : 50, wide = k.w > k.h, ink = { fill: PALETTE.ink, stroke: "none" };
    return [k.rect(0, 0, 100, 100), wide ? k.rect(0, 0, f, 100, { fill: PALETTE.liquid, stroke: "none" }) : k.rect(0, 100 - f, 100, f, { fill: PALETTE.liquid, stroke: "none" }), k.rect(0, 0, 100, 100, none),
      ...[25, 50, 75].map(v => wide ? k.path(`M${v} 70L${v} 100`, { ...none, "stroke-width": 1.5 }) : k.path(`M70 ${v}L100 ${v}`, { ...none, "stroke-width": 1.5 })), (!d.value || d.value.ok) && (wide ? k.rect(f, 0, 0, 100, { stroke: PALETTE.ink, "stroke-width": 4 }) : k.rect(0, 100 - f, 100, 0, { stroke: PALETTE.ink, "stroke-width": 4 }))]; } },
  state: { name: "State", cat: "Live displays", w: 130, h: 34, ports: [], plain: true, props: { onText: "", offText: "", abnormal: "never" }, draw(k, p, d) { const said = d.value?.ok && typeof d.value.v === "boolean" ? (d.value.v ? p.onText : p.offText) || d.value.text : d.value?.text; if (d.value?.ok && (p.abnormal === "on" ? !!d.value.v : p.abnormal === "off" && !d.value.v)) return [k.rect(0, 0, 100, 100, { fill: PALETTE.abnormal }), k.text(50, 53, said, .5, { fill: PALETTE.white })]; const on = d.value?.ok && d.value.v; return [k.rect(0, 0, 100, 100, { fill: d.value?.ok ? on ? PALETTE.white : PALETTE.stopped : PALETTE.body }), !d.value && k.text(50, 53, "State", .5), d.value && k.text(50, 53, said, .5, { fill: d.value.ok && !on ? PALETTE.white : PALETTE.ink })]; } },

  trend: { name: "Trend", cat: "Live displays", w: 360, h: 190, ports: [], props: { minutes: 10 }, plain: true, s: "value value2 value3 value4", draw(k, p, d) {
    const to = Date.now(), from = to - Math.max(1, +p.minutes || 10) * 60000, pens = ["value", "value2", "value3", "value4"].filter(q => d[q]), cols = k.w < 440 ? 1 : 2, top = pens.length ? Math.ceil(pens.length / cols) * 18 + 6 : 0;
    const wave = { tag: { min: 0, max: 100 }, points: Array.from({ length: 40 }, (_, i) => [from + (to - from) * i / 39, 50 + 28 * Math.sin(i / 5)]) }, list = pens.map(q => d[q].hist ? { tag: d[q].tag, points: d[q].hist.filter((x, i, l) => x[0] >= from || l[i + 1]?.[0] > from) } : { ...wave, tag: d[q].tag || wave.tag, points: d[q].sample ? wave.points : [] });
    const g = chart(list.length ? list : [wave], { from, to, w: k.w, h: Math.max(20, k.h - top) }); g.setAttribute("transform", `translate(0 ${top})`); g.setAttribute("stroke", "none");
    return [s("rect", { width: k.w, height: k.h, fill: "#fff", stroke: "none" }), g, pens.map((q, i) => { const x = 8 + (i % cols) * k.w / 2, y = 15 + Math.floor(i / cols) * 18; return [s("path", { d: `M${x} ${y - 4}h20`, stroke: PENS[i][0], "stroke-width": 2.5, "stroke-dasharray": PENS[i][1] }), s("text", { x: x + 26, y, "font-size": 14, fill: PALETTE.ink, stroke: "none" }, `${d[q].tag?.name || ""} ${d[q].sample ? "" : d[q].text}`)]; })]; } },

  button: { name: "Button", cat: "Controls", w: 150, h: 44, ports: [], plain: true, s: "command permit", props: { text: "Button", action: "set", value: "1", screen: "", confirm: true }, draw(k, p, d) { const now = p.action === "toggle" && d.command?.ok ? `: ${d.command.text}` : ""; return [k.rect(0, 0, 100, 100, { rx: 4 }), k.rect(0, 92, 100, 8, { fill: PALETTE.line, stroke: "none" }), s("text", { x: k.w / 2, y: k.h * .5, "font-size": Math.min(20, k.h * .42), "font-weight": 600, "text-anchor": "middle", "dominant-baseline": "central", fill: PALETTE.ink, stroke: "none" }, (p.text || "") + now)]; } },
  setpoint: { name: "Setpoint entry", cat: "Controls", w: 130, h: 38, ports: [], plain: true, s: "setpoint", props: { decimals: 1, unit: true }, draw: (k, p, d) => [k.rect(0, 0, 100, 100, { fill: PALETTE.white, stroke: PALETTE.ink }), k.text(50, 53, d.setpoint ? d.setpoint.text : "0.0", d.setpoint?.ok === false ? .42 : .55, { fill: d.setpoint?.ok === false ? PALETTE.ink : PALETTE.value }), k.path("M91 38L97 38L94 64Z", dark)] },

  separator: { name: "Three-phase separator", cat: "Oil, gas and chemical", w: 240, h: 110, tag: "V", ports: [[12, 0], [88, 0], [0, 40], [30, 100], [80, 80]], props: LEVEL, draw: k => [...k.vessel("M10 0L90 0C103 0 103 80 90 80L10 80C-3 80 -3 0 10 0Z", 0, 80), k.path("M62 30L62 80", none), k.path("M24 80L24 100L36 100L36 80")] },
  knockout: { name: "Knock-out drum", cat: "Oil, gas and chemical", w: 90, h: 200, tag: "V", ports: [[50, 0], [50, 100], [0, 55], [100, 80]], props: LEVEL, draw: k => [...k.vessel(DOME), k.path("M0 22L100 22M0 30L100 30M10 22L25 30M35 22L50 30M60 22L75 30M85 22L98 30", none)] },
  sphere: { name: "Storage sphere", cat: "Oil, gas and chemical", w: 160, h: 170, tag: "TK", ports: [[50, 0], [50, 94]], props: LEVEL, draw: k => [k.path("M12 60L6 100M88 60L94 100M34 88L32 100M66 88L68 100", none), ...k.vessel("M50 0C77.6 0 100 21 100 47C100 73 77.6 94 50 94C22.4 94 0 73 0 47C0 21 22.4 0 50 0Z", 0, 94)] },
  flare: { name: "Flare", cat: "Oil, gas and chemical", w: 60, h: 220, tag: "FL", ports: [[42, 100]], draw: k => [k.path("M42 28L58 28L64 100L36 100Z"), k.path("M50 26C22 22 36 12 52 0C48 10 78 14 62 25Z", { fill: PALETTE.mid })] },
  firedheater: { name: "Fired heater", cat: "Oil, gas and chemical", w: 130, h: 200, tag: "H", ports: [[0, 45], [100, 65]], draw: k => [k.path("M40 0L60 0L60 25L100 38L100 100L0 100L0 38L40 25Z"), k.path("M0 45L80 45C92 45 92 55 80 55L20 55C8 55 8 65 20 65L100 65", none), k.path("M50 94C32 90 42 80 50 72C54 80 68 86 50 94Z", { fill: PALETTE.mid })] },
  ejector: { name: "Ejector", cat: "Oil, gas and chemical", w: 110, h: 50, tag: "J", ports: [[0, 65], [100, 65], [25, 0]], draw: k => k.path("M0 45L18 45L18 0L32 0L32 45L55 55L100 40L100 90L55 75L32 85L0 85Z") },
  plates: { name: "Plate exchanger", cat: "Oil, gas and chemical", w: 90, h: 90, tag: "E", ports: [[0, 15], [0, 85], [100, 15], [100, 85]], draw: k => [k.rect(0, 0, 100, 100), k.path("M20 0L20 100M35 0L35 100M50 0L50 100M65 0L65 100M80 0L80 100", none)] },

  clarifier: { name: "Clarifier", cat: "Water and wastewater", w: 280, h: 120, tag: "CL", ports: [[0, 20], [100, 20], [50, 100]], props: LEVEL, draw: k => [...k.vessel("M0 0L100 0L100 45L56 100L44 100L0 45Z"), k.path("M50 -8L50 72M16 58L50 72L84 58M36 -8L64 -8", { ...none, stroke: PALETTE.ink })] },
  aeration: { name: "Aeration basin", cat: "Water and wastewater", w: 280, h: 110, tag: "AB", ports: [[0, 25], [100, 25], [50, 100]], props: LEVEL, draw: k => [...k.vessel("M0 0L100 0L100 100L0 100Z"), k.path("M8 90L92 90M50 0L50 90", none), ...[15, 27, 39, 61, 73, 85].flatMap((x, i) => [72, 54].map((y, j) => k.ell(x + (i + j) % 2 * 3, y, 1.6, 4, { fill: PALETTE.white, "stroke-width": 1.2 })))] },
  sandfilter: { name: "Media filter", cat: "Water and wastewater", w: 110, h: 170, tag: "F", ports: [[50, 0], [50, 100], [0, 20], [100, 80]], draw: k => [k.path(DOME), k.rect(0, 42, 100, 30, { fill: PALETTE.mid }), k.path("M0 78L100 78", { ...none, "stroke-dasharray": "5 4" })] },
  blower: { name: "Lobe blower", cat: "Water and wastewater", w: 70, h: 70, tag: "BL", ports: SIDES, draw: k => [k.ell(50, 50, 50, 50), k.path("M50 48C30 40 30 14 50 14C70 14 70 40 50 48ZM50 52C24 52 20 72 36 80C54 88 62 66 50 52Z", { fill: PALETTE.mid })] },
  dosing: { name: "Dosing pump", cat: "Water and wastewater", w: 70, h: 60, tag: "DP", ports: [[80, 0], [80, 100]], draw: k => [k.rect(0, 20, 60, 60), k.path("M60 30L70 30L70 70L60 70Z"), k.path("M70 0L90 0L90 100L70 100Z"), k.text(30, 51, "D", .4)] },
  liftstation: { name: "Lift station", cat: "Water and wastewater", w: 150, h: 180, tag: "LS", ports: [[0, 25], [70, 0]], props: LEVEL, draw: k => [...k.vessel("M0 10L100 10L100 100L0 100Z", 10, 100), k.path("M70 0L70 76", { ...none, "stroke-width": 5 }), k.ell(60, 85, 14, 11)] },
  barscreen: { name: "Bar screen", cat: "Water and wastewater", w: 90, h: 110, tag: "SC", ports: [[0, 80], [100, 80]], draw: k => [k.path("M0 60L0 100L100 100L100 60", none), k.path("M28 100L62 0L74 0L40 100Z"), k.path("M33 84L45 84M39 66L51 66M45 48L57 48M51 30L63 30M57 14L68 14", none)] },

  turbine: { name: "Turbine", cat: "Power and boilers", w: 120, h: 100, tag: "TG", ports: [[0, 38], [100, 100], [100, 50]], draw: k => [k.path("M0 28L100 0L100 100L0 72Z"), k.path("M30 20L30 80M65 10L65 90", none)] },
  generator: { name: "Generator", cat: "Power and boilers", w: 80, h: 80, tag: "G", ports: FOUR, draw: k => [k.ell(50, 50, 50, 50), k.text(50, 42, "G", .4), k.path("M30 70C38 56 44 56 50 70C56 84 62 84 70 70", none)] },
  condenser: { name: "Condenser", cat: "Power and boilers", w: 180, h: 90, tag: "CD", ports: [[50, 0], [50, 100], [0, 30], [0, 70]], props: LEVEL, draw: k => [...k.vessel("M8 0L92 0C103 0 103 100 92 100L8 100C-3 100 -3 0 8 0Z"), k.path("M0 30L80 30C90 30 90 55 80 55L0 55", none)] },
  coolingtower: { name: "Cooling tower", cat: "Power and boilers", w: 150, h: 170, tag: "CT", ports: [[0, 90], [100, 90]], draw: k => [k.path("M14 0L86 0C70 40 82 70 100 100L0 100C18 70 30 40 14 0Z"), k.path("M4 90L96 90", none)] },
  stack: { name: "Stack", cat: "Power and boilers", w: 50, h: 220, tag: "ST", ports: [[4, 88]], draw: k => k.path("M30 0L70 0L100 100L0 100Z") },
  deaerator: { name: "Deaerator", cat: "Power and boilers", w: 200, h: 140, tag: "DA", ports: [[50, 0], [25, 100], [75, 100], [0, 70]], props: LEVEL, draw: k => [k.path("M38 48L38 10C38 -3 62 -3 62 10L62 48Z"), ...k.vessel("M10 42L90 42C103 42 103 100 90 100L10 100C-3 100 -3 42 10 42Z", 42, 100)] },

  jacketed: { name: "Jacketed vessel", cat: "Batch and pharma", w: 150, h: 220, tag: "R", ports: [[50, 100], [0, 45], [100, 80], [25, 14], [75, 14]], props: LEVEL, draw: k => [k.path("M0 36L0 88C0 104 100 104 100 88L100 36Z", { fill: PALETTE.mid }), ...k.vessel("M9 24C9 8 91 8 91 24L91 85C91 98 9 98 9 85Z", 12, 95), k.path("M50 6L50 74M30 74L70 74M30 70L30 78M70 70L70 78", { ...none, stroke: PALETTE.ink }), k.rect(40, 0, 20, 8)] },
  blender: { name: "V blender", cat: "Batch and pharma", w: 140, h: 120, tag: "BL", ports: [[50, 100]], draw: k => [k.path("M0 14L24 0L50 46L76 0L100 14L58 100L42 100Z"), k.path("M-6 55L22 55M78 55L106 55", { ...none, "stroke-width": 5 })] },
  centrifuge: { name: "Centrifuge", cat: "Batch and pharma", w: 110, h: 110, tag: "CF", ports: [[50, 0], [50, 100], [0, 70]], draw: k => [k.path("M0 20L100 20L100 75L70 100L30 100L0 75Z"), k.path("M22 32L78 32L68 78L32 78ZM50 0L50 60", none)] },
  traydryer: { name: "Dryer", cat: "Batch and pharma", w: 110, h: 130, tag: "DR", ports: [[0, 85], [100, 15]], draw: k => [k.rect(0, 0, 100, 100), k.path("M15 25L85 25M15 45L85 45M15 65L85 65M15 85L85 85", { ...none, "stroke-width": 4 })] },
  mixer: { name: "Static mixer", cat: "Batch and pharma", w: 110, h: 36, tag: "MX", ports: SIDES, draw: k => [k.rect(0, 0, 100, 100), k.path("M5 90L25 10L45 90L65 10L85 90L95 50", none)] },
  toteunit: { name: "Tote", cat: "Batch and pharma", w: 90, h: 100, tag: "TB", ports: [[50, 90]], props: LEVEL, draw: k => [...k.vessel("M0 0L100 0L100 88L0 88Z", 0, 88), k.path("M33 0L33 88M66 0L66 88M0 44L100 44", { ...none, "stroke-width": 1.2 }), k.rect(0, 88, 100, 12)] },

  robot: { name: "Robot", cat: "Conveyors and packaging", w: 120, h: 130, tag: "RB", ports: [], draw: k => [k.path("M20 100L60 100L52 82L28 82Z"), k.path("M36 82L30 40L42 36L48 82ZM32 34L78 8L84 20L42 46Z"), k.ell(37, 40, 9, 8), k.ell(80, 14, 7, 7), k.path("M80 20L80 42M70 42L90 42M70 42L70 54M90 42L90 54", none)] },
  filler: { name: "Filler", cat: "Conveyors and packaging", w: 110, h: 130, tag: "FI", ports: [[50, 0]], props: LEVEL, draw: k => [...k.vessel("M0 0L100 0L100 45L0 45Z", 0, 45), k.path("M20 45L20 62M50 45L50 62M80 45L80 62", { ...none, "stroke-width": 5 }), ...[20, 50, 80].map(x => k.path(`M${x - 8} 100L${x - 8} 78L${x - 3} 72L${x + 3} 72L${x + 8} 78L${x + 8} 100Z`))] },
  bucket: { name: "Bucket elevator", cat: "Conveyors and packaging", w: 60, h: 220, tag: "BE", ports: [[0, 88], [100, 14]], draw: k => [k.path("M0 0L100 0L100 100L0 100Z"), k.ell(50, 12, 28, 8, { fill: PALETTE.mid }), k.ell(50, 88, 28, 8, { fill: PALETTE.mid }), k.path("M22 12L22 88M78 12L78 88", none)] },
  photoeye: { name: "Sensor", cat: "Conveyors and packaging", w: 34, h: 34, tag: "ZS", ports: [], s: "open value", draw: k => [k.path("M50 0L100 50L50 100L0 50Z"), k.ell(50, 50, 14, 14, dark)] },
  diverter: { name: "Diverter", cat: "Conveyors and packaging", w: 90, h: 70, tag: "DV", ports: [[0, 50], [100, 15], [100, 85]], s: "open fault command", draw: k => [k.path("M0 30L35 30L100 0L100 30L55 50L100 70L100 100L35 70L0 70Z"), k.path("M38 50L80 26", { ...none, "stroke-width": 5 })] },
  scale: { name: "Scale", cat: "Conveyors and packaging", w: 120, h: 60, tag: "WT", ports: [], s: "value", draw: k => [k.rect(0, 0, 100, 22), k.path("M20 22L80 22L92 100L8 100Z"), k.text(50, 62, "W", .5)] },

  airhandler: { name: "Air handler", cat: "Heating and cooling", w: 260, h: 100, tag: "AHU", ports: SIDES, draw: k => [k.rect(0, 0, 100, 100), k.path("M22 0L22 100M46 0L46 100M70 0L70 100", none), k.path("M3 100L10 0L17 100", none), k.path("M28 90L40 74L28 58L40 42L28 26L40 10", none), k.path("M52 90L64 74L52 58L64 42L52 26L64 10", none), k.ell(85, 50, 11, 28), k.path("M85 50C78 26 92 26 85 50C78 74 92 74 85 50Z", { fill: PALETTE.mid })] },
  coil: { name: "Heating or cooling coil", cat: "Heating and cooling", w: 50, h: 100, tag: "HC", ports: SIDES, s: "position value setpoint", draw: k => [k.rect(0, 0, 100, 100), k.path("M20 92L80 76L20 60L80 44L20 28L80 8", none)] },
  damper: { name: "Damper", cat: "Heating and cooling", w: 60, h: 80, tag: "DM", ports: SIDES, s: "open position fault command setpoint", draw: k => [k.rect(0, 0, 100, 100), ...[17, 50, 83].map(y => k.path(`M25 ${y + 12}L75 ${y - 12}`, { ...none, "stroke-width": 4 }))] },
  chiller: { name: "Chiller", cat: "Heating and cooling", w: 170, h: 110, tag: "CH", ports: [[0, 72], [100, 72], [0, 92], [100, 92]], draw: k => [k.rect(0, 58, 100, 42), k.path("M0 79L100 79", none), k.path("M20 8L62 20L62 46L20 58Z"), k.ell(82, 32, 11, 17), k.text(82, 33, "M", .16)] },
  boilerhw: { name: "Hot water boiler", cat: "Heating and cooling", w: 100, h: 130, tag: "B", ports: [[0, 25], [0, 80]], draw: k => [k.path("M40 0L60 0L60 14L100 14L100 100L0 100L0 14L40 14Z"), k.path("M50 88C26 82 40 64 50 50C54 64 74 74 50 88Z", { fill: PALETTE.mid })] },
  room: { name: "Room or zone", cat: "Heating and cooling", w: 200, h: 130, tag: "Z", ports: [[25, 0], [75, 0]], s: "value setpoint", draw: k => [k.rect(0, 0, 100, 100), k.path("M80 100L80 60L93 60L93 100", none)] },

  breaker: { name: "Circuit breaker", cat: "Electrical", w: 44, h: 80, tag: "CB", ports: [[50, 0], [50, 100]], s: "closed fault command", draw: (k, p, d) => [k.path("M50 0L50 20M50 80L50 100", none), k.rect(0, 20, 100, 60), k.path(!d.closed?.ok || d.closed.v ? "M50 20L50 80" : "M50 80L16 34M50 20L50 30", { ...none, stroke: PALETTE.ink, "stroke-width": 4 })] },
  transformer: { name: "Transformer", cat: "Electrical", w: 60, h: 90, tag: "T", ports: [[50, 0], [50, 100]], s: "fault value", draw: k => [k.ell(50, 34, 50, 34, none), k.ell(50, 66, 50, 34, none)] },
  busbar: { name: "Bus bar", cat: "Electrical", w: 300, h: 10, tag: "BUS", ports: [[10, 50], [30, 50], [50, 50], [70, 50], [90, 50]], s: "closed value", draw: k => k.rect(0, 0, 100, 100, { "stroke-width": 1.5 }) },
  meter: { name: "Power meter", cat: "Electrical", w: 56, h: 56, tag: "PM", ports: FOUR, s: "value value2", draw: k => [k.rect(0, 0, 100, 100), k.text(50, 52, "kW", .36)] },
  drive: { name: "Variable speed drive", cat: "Electrical", w: 70, h: 80, tag: "VFD", ports: [[50, 0], [50, 100]], s: "run fault value command setpoint", draw: k => [k.rect(0, 0, 100, 100), k.path("M0 100L100 0", none), k.path("M12 28C20 12 26 12 32 28C38 44 44 44 50 28", none), k.path("M55 74L90 74M55 84L90 84", none)] },
  battery: { name: "Battery or UPS", cat: "Electrical", w: 80, h: 50, tag: "UPS", ports: [[0, 50], [100, 50]], props: LEVEL, s: "level value", draw: k => [...k.vessel("M4 14L96 14L96 100L4 100Z", 14, 100), k.rect(14, 0, 14, 14), k.rect(72, 0, 14, 14)] },

  rect: { name: "Rectangle", cat: "Shapes", w: 160, h: 100, ports: [], draw: k => k.rect(0, 0, 100, 100) },
  ellipse: { name: "Ellipse", cat: "Shapes", w: 100, h: 100, ports: [], draw: k => k.ell(50, 50, 50, 50) },
  triangle: { name: "Triangle", cat: "Shapes", w: 60, h: 60, ports: [], draw: k => k.path("M0 0L100 50L0 100Z") }
};
// ISA-5.1: a line across means the operator can reach it, a dashed line means it is behind the panel.
function tagText(k, p, size = .27) {
  return [p.mount !== "field" && k.path("M0 50L100 50", { ...none, "stroke-dasharray": p.mount === "behind" ? "5 4" : null }), k.text(50, 31, p.letters || "", size), k.text(50, 71, p.loop || "", size)].filter(Boolean);
}
export const CATEGORIES = [...new Set(Object.values(SYMBOLS).map(x => x.cat))];
// What each kind of symbol can show. "match" lists the usual endings of tag names.
const SLOTS = {
  level: { name: "Level", tag: "Level", match: ["level", "lvl", "lt", "pv"], number: true },
  run: { name: "Running", tag: "Run", match: ["run", "running", "runfb", "on"] },
  open: { name: "Open", tag: "Open", match: ["open", "opened", "openfb"] },
  closed: { name: "Closed", tag: "Closed", match: ["closed", "closedfb"] },
  position: { name: "Position", tag: "Position", match: ["position", "pos", "zt"], number: true },
  fault: { name: "Fault", tag: "Fault", match: ["fault", "flt", "trip", "alarm"] },
  value: { name: "Value", tag: "PV", match: ["pv", "value", "speed", "flow", "temp", "temperature", "pressure"] },
  value2: { name: "Second value", tag: "PV2", match: [] }, value3: { name: "Third value", tag: "PV3", match: [] }, value4: { name: "Fourth value", tag: "PV4", match: [] },
  permit: { name: "Works only while this is on", tag: "Permit", match: ["permit", "ready"] },
  command: { name: "Command", tag: "Cmd", match: ["cmd", "command", "start", "startcmd", "opencmd"] },
  setpoint: { name: "Setpoint", tag: "SP", match: ["sp", "setpoint", "tempsp"] }
};
const BYCAT = { Vessels: "level value", "Pumps and drives": "run fault value command", Valves: "open position fault command setpoint", Instruments: "value setpoint", Shapes: "", "Live displays": "value" };
let components = new Map();
export const useComponents = list => { components = new Map((list || []).map(c => [c.id, c])); };
export const componentOf = e => components.get(e.props?.component);
export function slots(type) {
  const d = SYMBOLS[type]; if (!d) return [];
  return (d.s ?? (d.props?.level !== undefined ? "level value" : BYCAT[d.cat] ?? "run fault value command")).split(" ").filter(q => q && (q !== "level" || d.props?.level !== undefined)).map(id => ({ id, ...SLOTS[id] }));
}
export const isPath = e => Array.isArray(e.pts);

export function defaults(type) {
  if (type === "text") return { w: 160, h: 32, props: { text: "Text", size: 20, bold: false, align: "left", fill: PALETTE.ink } };
  if (type === "pipe") return { props: { stroke: PALETTE.pipe, width: 7, arrow: false } };
  if (type === "line") return { props: { stroke: PALETTE.line, width: 2, arrow: false, dashed: false } };
  if (type === "component") return { w: 100, h: 100, props: { component: "", unit: "", label: "", labelPos: "below" } };
  const d = SYMBOLS[type];
  if (type === "value") return { w: d.w, h: d.h, props: { ...d.props } };
  if (type === "offpage") return { w: d.w, h: d.h, props: { fill: PALETTE.white, stroke: PALETTE.line, ...d.props } };
  return { w: d.w, h: d.h, props: { fill: PALETTE.body, stroke: PALETTE.line, ...(!d.plain && d.cat !== "Instruments" && d.cat !== "Shapes" ? { label: "", labelPos: "below" } : {}), ...d.props } };
}
export const center = e => [e.x + e.w / 2, e.y + e.h / 2];
export function turn([x, y], deg, [cx, cy] = [0, 0]) { const a = deg * Math.PI / 180, c = Math.cos(a), n = Math.sin(a), dx = x - cx, dy = y - cy; return [cx + dx * c - dy * n, cy + dx * n + dy * c]; }
export function ports(e) { // connection points of a symbol, in screen coordinates
  return (SYMBOLS[e.type]?.ports || []).map(([px, py]) => turn([e.x + (e.props.flip ? 100 - px : px) * e.w / 100, e.y + py * e.h / 100], e.rot || 0, center(e)));
}
export function leaves(e, i) { // does a pipe leave this connection point sideways, rather than up or down?
  const [px, py] = SYMBOLS[e.type].ports[i], side = Math.min(px, 100 - px) <= Math.min(py, 100 - py); return (Math.round((e.rot || 0) / 90) % 2 === 0) === side;
}

// Looks up what a symbol should show right now. "data" turns a tag id into { tag, q, v }.
function read(e, data) {
  const out = {}, p = e.props || {};
  for (const [slot, id] of Object.entries(e.bind || {})) {
    const x = data(id); if (!x) { out[slot] = { ok: false, missing: true, text: "No tag" }; continue; }
    const lo = x.tag.min ?? 0, hi = x.tag.max ?? lo + 100;
    out[slot] = x.q === "sample" ? { ok: false, sample: true, text: x.tag.name, tag: x.tag } : x.q === "none" ? { ok: false, missing: true, text: x.tag.name } : x.q !== "good" || x.v === null ? { ok: false, bad: true, text: x.q === "uncertain" ? "Uncertain" : "Bad" }
      : { ok: true, v: x.v, tag: x.tag, text: show(x.v, p.unit === false ? { ...x.tag, unit: "" } : x.tag, p.decimals ?? (typeof x.v === "number" ? (hi - lo >= 1000 ? 0 : 1) : undefined)), named: x.tag.states?.length > 0, part: typeof x.v === "number" ? Math.min(1, Math.max(0, (x.v - lo) / (hi - lo || 1))) : Number(!!x.v) };
    if (e.type === "trend" && x.q !== "sample") { out[slot].hist = data.hist?.(id) || []; out[slot].tag = x.tag; }
  }
  return out;
}
const TEST = { on: v => !!v, off: v => !v, eq: (v, n) => Number(v) === n, gt: (v, n) => v > n, lt: (v, n) => v < n };
export const tagsOf = e => [...Object.values(e.bind || {}), ...(e.rules || []).map(r => r.tag)];

const HUSH = { shelved: "S", suppressed: "D", out: "O" }, STATE = { new: 0, acked: 1, gone: 2 };
// Draws one element as an SVG group. Without "data" it is drawn as designed.
// alarms(tagId) lists the alarms of a tag, for the marks around a symbol.
// related: other tags of the same equipment, whose alarms also mark the symbol.
export function draw(e, data, { editing, alarms, related } = {}) {
  let look = e.props || {}, d = {}, hide = false, blink = false, move = "";
  if (data) {
    d = read(e, data); look = { ...look };
    if (d.level && !d.level.sample) look.level = d.level.ok ? d.level.part * 100 : 0;
    // ISA-101: running or open is light, stopped or closed is dark. Color stays free for alarms.
    const pair = d.open?.ok && d.closed?.ok, moving = pair && !d.open.v && !d.closed.v; // a valve with both limit switches
    if (pair) { look.fill = d.open.v && !d.closed.v ? PALETTE.white : d.closed.v && !d.open.v ? PALETTE.stopped : PALETTE.liquid; d.both = { ok: true, text: moving ? "Travelling" : d.open.v && d.closed.v ? "Limit switch fault" : d.open.v ? "Open" : "Closed" }; }
    const on = pair ? null : d.run || d.open || d.closed || (d.position?.ok && { ok: true, v: d.position.v > 0 }); if (on?.ok && e.type !== "coil") look.fill = on.v ? PALETTE.white : PALETTE.stopped;
    for (const r of e.rules || []) {
      const x = data(r.tag), good = x?.q === "good" && x.v !== null; if (!good) continue;
      if (["turn", "right", "down"].includes(r.then)) { const lo = x.tag.min ?? 0, hi = x.tag.max ?? lo + 100, k = (typeof x.v === "number" ? Math.min(1, Math.max(0, (x.v - lo) / (hi - lo || 1))) : Number(!!x.v)) * (r.value ?? 0), b = bounds(e); move += r.then === "turn" ? ` rotate(${k} ${b.x + b.w / 2} ${b.y + b.h / 2})` : ` translate(${r.then === "right" ? k : 0} ${r.then === "down" ? k : 0})`; continue; }
      const yes = TEST[r.op]?.(x.v, r.value ?? 0);
      if (r.then === "show" ? !yes : yes && r.then === "hide") hide = true;
      if (yes && r.then === "blink") blink = true; if (yes && (r.then === "fill" || r.then === "outline")) look[r.then === "fill" ? "fill" : "stroke"] = r.color;
    }
  }
  if (e.props?.lines === "none") d = { ...d, hush: true };
  const g = shape({ ...e, props: look }, d);
  if (e.type === "button" && d.permit?.ok && !d.permit.v) g.setAttribute("opacity", .4);
  if (move) g.setAttribute("transform", move.trim());
  if (hide) g.setAttribute(editing ? "opacity" : "display", editing ? .25 : "none"); if (blink) g.classList.add("blink");
  if (!data) return g;
  const seen = Object.entries(d).filter(([k, x]) => x && typeof x === "object" && k !== "both").filter(([k]) => e.type === "setpoint" || e.type === "button" || (k !== "command" && k !== "setpoint" && k !== "permit" && k !== "both")).map(x => x[1]), b = bounds(e);
  if (!isPath(e)) {
    if (seen.some(x => x.bad || x.missing)) g.append(s("rect", { x: b.x - 5, y: b.y - 5, width: b.w + 10, height: b.h + 10, fill: "none", stroke: PALETTE.ink, "stroke-width": 1.5, "stroke-dasharray": "6 5", "pointer-events": "none" }));
    if (!SYMBOLS[e.type]?.plain && e.type !== "component" && !d.hush) {
      const say = (x, yes, no) => x && (x.ok && !x.named ? { ...x, text: x.v ? yes : no } : x), named = look.label && look.labelPos === "below";
      const lines = [d.level, say(d.run, "Running", "Stopped"), ...(d.both ? [d.both, (d.both.text === "Travelling" || e.props.lines === "all") && d.position] : [say(d.open, "Open", "Closed"), !d.open && say(d.closed, "Closed", "Open"), d.position]), d.value, d.value2, d.fault && !d.fault.ok ? d.fault : say(d.fault?.v ? d.fault : null, "Fault", "")].filter(Boolean), said = new Set();
      let y = b.y + b.h + (named ? 41 : 21);
      for (const x of lines) { if (!x.ok && !x.missing && !x.sample && said.has(x.text)) continue; said.add(x.text); g.append(s("text", { x: b.x + b.w / 2, y, "font-size": 16, "font-weight": x.ok ? 600 : 400, "text-anchor": "middle", fill: x.ok ? PALETTE.value : PALETTE.ink }, x.text)); y += 18; }
    }
  }
  const list = alarms ? [...new Set(related || tagsOf(e))].flatMap(t => alarms(t)) : [], top = list.filter(a => a.state in STATE).sort((p, q) => p.priority - q.priority || STATE[p.state] - STATE[q.state])[0], quiet = !top && list.find(a => HUSH[a.state]);
  const badge = (text, fill, ink) => s("g", { transform: `translate(${b.x - 6} ${b.y - 30})` }, s("rect", { width: 24, height: 24, fill, stroke: PALETTE.ink, "stroke-width": 1 }), s("text", { x: 12, y: 18, "font-size": 18, "font-weight": 600, "text-anchor": "middle", fill: ink }, text));
  if (top) { const c = PRIORITY[top.priority]; g.append(s("g", { class: top.state === "new" ? "blink" : null, "pointer-events": "none" }, s("rect", { x: b.x - 6, y: b.y - 6, width: b.w + 12, height: b.h + 12, fill: "none", stroke: PALETTE.ink, "stroke-width": 6 }), s("rect", { x: b.x - 6, y: b.y - 6, width: b.w + 12, height: b.h + 12, fill: "none", stroke: c.color, "stroke-width": 4, "stroke-dasharray": top.state === "gone" ? "10 7" : null }), badge(top.priority, c.color, c.ink))); }
  else if (d.fault?.ok && d.fault.v) g.append(badge("!", PALETTE.abnormal, "#fff"));
  else if (quiet) g.append(badge(HUSH[quiet.state], PALETTE.white, PALETTE.ink));
  return g;
}
function shape(e, d) {
  const p = e.props || {}, g = s("g", { "data-id": e.id });
  if (isPath(e)) {
    const points = e.pts.map(q => q.join(",")).join(" "), w = Math.max(1, +p.width || 2);
    g.append(s("polyline", { points, fill: "none", stroke: "transparent", "stroke-width": Math.max(w, 14) }),
      s("polyline", { points, fill: "none", stroke: p.stroke || PALETTE.pipe, "stroke-width": w, "stroke-linejoin": "round", "stroke-dasharray": p.dashed ? `${w * 4} ${w * 3}` : null }));
    if (p.arrow) { const b = e.pts.at(-1), a = e.pts.at(-2), r = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, z = Math.max(9, w * 1.7); g.append(s("path", { d: `M0 0L${-z * 1.5} ${-z}L${-z * 1.5} ${z}Z`, fill: p.stroke || PALETTE.pipe, transform: `translate(${b}) rotate(${r})` })); }
    return g;
  }
  const [cx, cy] = center(e), spin = e.rot ? `rotate(${e.rot} ${cx} ${cy}) ` : "", hit = () => s("rect", { width: e.w, height: e.h, fill: "transparent", stroke: "none" });
  if (e.type === "text") {
    const size = +p.size || 20, lines = String(p.text ?? "").split("\n"), anchor = { left: "start", center: "middle", right: "end" }[p.align] || "start", x = { start: 0, middle: e.w / 2, end: e.w }[anchor];
    g.append(s("g", { transform: `${spin}translate(${e.x} ${e.y})` }, hit(), s("text", { "font-size": size, "font-weight": p.bold ? 600 : 400, fill: p.fill || PALETTE.ink, "text-anchor": anchor }, lines.map((t, i) => s("tspan", { x, y: size * (.95 + i * 1.25) }, t || " ")))));
    return g;
  }
  if (e.type === "image") {
    const ok = /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/.test(p.src || "");
    g.append(s("g", { transform: `${spin}translate(${e.x} ${e.y})` }, hit(), ok && s("image", { href: p.src, width: e.w, height: e.h, preserveAspectRatio: p.stretch ? "none" : "xMidYMid meet" })));
    return g;
  }
  if (e.type === "component") { const c = componentOf(e); g.append(s("g", { transform: `${spin}translate(${e.x} ${e.y})` }, hit(), c ? drawComponent(c, e.w, e.h, Object.keys(d).length ? i => d["p" + i] : null) : s("rect", { width: e.w, height: e.h, fill: "none", stroke: PALETTE.line, "stroke-dasharray": "4 4" }))); caption(g, e, p, cx, cy); return g; }
  const sym = SYMBOLS[e.type];
  if (!sym) return g.append(s("rect", { x: e.x, y: e.y, width: e.w, height: e.h, fill: "none", stroke: PALETTE.line, "stroke-dasharray": "4 4" })), g;
  g.append(s("g", { transform: `${spin}translate(${e.x} ${e.y})${p.flip ? ` translate(${e.w} 0) scale(-1 1)` : ""}`, fill: p.fill || PALETTE.body, stroke: p.stroke || PALETTE.line, "stroke-width": 2.5, "stroke-linejoin": "round" }, hit(), sym.draw(pen(e.w, e.h, p, e.rot), p, d)));
  // Letters must stay readable when a symbol is mirrored.
  if (p.flip) for (const t of g.querySelectorAll("text")) t.setAttribute("transform", `translate(${2 * t.getAttribute("x")} 0) scale(-1 1)`);
  caption(g, e, p, cx, cy); return g;
}
function caption(g, e, p, cx, cy) {
  if (p.label && p.labelPos !== "none") {
    const c = [[e.x, e.y], [e.x + e.w, e.y], [e.x, e.y + e.h], [e.x + e.w, e.y + e.h]].map(q => turn(q, e.rot || 0, [cx, cy])), ys = c.map(q => q[1]);
    g.append(s("text", { x: cx, y: p.labelPos === "above" ? Math.min(...ys) - 9 : Math.max(...ys) + 21, "font-size": 17, "font-weight": 600, "text-anchor": "middle", fill: PALETTE.ink }, p.label));
  }
}
export function bounds(e) {
  const q = isPath(e) ? e.pts : [[e.x, e.y], [e.x + e.w, e.y], [e.x, e.y + e.h], [e.x + e.w, e.y + e.h]].map(c => turn(c, e.rot || 0, center(e)));
  const x = q.map(c => c[0]), y = q.map(c => c[1]), l = Math.min(...x), t = Math.min(...y);
  return { x: l, y: t, w: Math.max(...x) - l, h: Math.max(...y) - t };
}
export function union(list) { const l = Math.min(...list.map(b => b.x)), t = Math.min(...list.map(b => b.y)); return { x: l, y: t, w: Math.max(...list.map(b => b.x + b.w)) - l, h: Math.max(...list.map(b => b.y + b.h)) - t }; }
