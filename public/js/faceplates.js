// Faceplates: small screens drawn once for a kind of equipment and opened for any of it.
// Their tags are names with a placeholder, such as {unit}.Run, kept as "~{unit}.Run".
import { PALETTE } from "./symbols.js";
import { newId } from "./ui.js";
import { squash } from "./format.js";
export const isPattern = id => typeof id === "string" && id[0] === "~";
const fill = (t, unit) => String(t).replace(/\{unit\}/gi, unit);
// Which equipment a symbol stands for: as typed, else the front part of its first tag, else its own name.
export function unitOf(e, tagName) {
  const front = Object.values(e.bind || {}).map(id => { const n = tagName(id) || "", i = n.lastIndexOf("."); return i > 0 ? n.slice(0, i) : ""; }).find(Boolean);
  return e.props.fpUnit || (e.type === "component" && e.props.unit) || front || e.props.label || (e.props.letters ? `${e.props.letters}-${e.props.loop}` : "");
}
// The faceplate a symbol opens: the one chosen for it, or the one made for its kind.
export function faceplateFor(e, screens) {
  const click = e.type === "button" ? e.props.action : e.props.click || ""; if (click === "faceplate") return screens.find(x => x.id === e.props.faceplate) || null;
  return click ? null : screens.find(x => x.faceplate && x.for?.includes(e.type === "component" ? "component:" + e.props.component : e.type)) || null;
}
// Fills in the unit name, and finds the tags that go with it. byName: tag name, letters and digits only, to tag id.
export function resolve(elements, unit, byName) {
  const tag = id => { if (!isPattern(id)) return id; const name = fill(id.slice(1), unit); return byName.get(squash(name)) || "~" + name; };
  return elements.map(e => ({ ...e, ...(e.bind && { bind: Object.fromEntries(Object.entries(e.bind).map(([k, v]) => [k, tag(v)])) }), ...(e.rules && { rules: e.rules.map(r => ({ ...r, tag: tag(r.tag) })) }), props: Object.fromEntries(Object.entries(e.props).map(([k, v]) => [k, typeof v === "string" && (k === "text" || k === "text2" || k === "label" || k === "fpUnit") ? fill(v, unit) : v])) }));
}

// ---------- starting points for a new faceplate ----------
const T = (x, y, text, size = 15, bold = false, w = 200) => ({ type: "text", x, y, w, h: size * 1.5, props: { text, size, bold, align: "left", fill: PALETTE.ink } });
const V = (x, y, tag, w = 130, props = {}) => ({ type: "value", x, y, w, h: 28, bind: { value: "~{unit}." + tag }, props: { decimals: 1, unit: true, box: true, ...props } });
const S = (x, y, tag, onText, offText, abnormal = "never", w = 130) => ({ type: "state", x, y, w, h: 28, bind: { value: "~{unit}." + tag }, props: { fill: PALETTE.body, stroke: PALETTE.line, onText, offText, abnormal } });
const B = (x, y, w, text, tag, value, permit, h = 40) => ({ type: "button", x, y, w, h, bind: { command: "~{unit}." + tag, ...(permit && { permit: "~{unit}." + permit }) }, props: { fill: PALETTE.body, stroke: PALETTE.line, text, action: "set", value: String(value), screen: "", confirm: true } });
const SP = (x, y, tag, w = 130) => ({ type: "setpoint", x, y, w, h: 30, bind: { setpoint: "~{unit}." + tag }, props: { fill: PALETTE.white, stroke: PALETTE.line, unit: true } }); // decimals follow the range of the tag
const TR = (x, y, w, h, minutes, ...tags) => ({ type: "trend", x, y, w, h, bind: Object.fromEntries(tags.map((t, i) => [i ? "value" + (i + 1) : "value", "~{unit}." + t])), props: { fill: PALETTE.body, stroke: PALETTE.line, minutes } });
const BAR = (x, y, w, h, tag) => ({ type: "bar", x, y, w, h, bind: { value: "~{unit}." + tag }, props: { fill: PALETTE.body, stroke: PALETTE.line, decimals: 1 } });
const LINE = (y, w) => ({ type: "line", pts: [[16, y], [w - 16, y]], props: { stroke: PALETTE.mid, width: 1.5, arrow: false, dashed: false } });
const desc = w => ({ type: "value", x: 16, y: 10, w: w - 32, h: 26, bind: { value: "~{unit}.Desc" }, props: { decimals: 1, unit: true, box: false } });
const rows = (y, list) => list.flatMap(([label, tag, props], i) => [T(20, y + 4 + i * 34, label, 15), V(210, y + i * 34, tag, 150, props)]);

export const TEMPLATES = {
  blank: { name: "Empty", width: 380, height: 420, for: [], make: () => [T(20, 16, "{unit}", 22, true)] },
  pump: { name: "Pump or motor", width: 380, height: 716, for: ["pump", "pdpump", "blower", "fan", "compressor", "motor"], make: () => [desc(380),
    S(16, 44, "Run", "Running", "Stopped", "never", 170), S(194, 44, "Remote", "Remote", "Local", "never", 170), S(16, 78, "Permit", "Ready to start", "Not ready", "never", 170), S(194, 78, "Fault", "Fault", "No fault", "on", 170), T(20, 116, "Held by", 15), V(110, 112, "Interlock", 254), LINE(152, 380),
    ...rows(162, [["Motor current", "Amps"], ["Suction pressure", "SuctP"], ["Discharge pressure", "DischP"], ["Bearing temperature", "BearingT"], ["Vibration", "Vib", { decimals: 2 }], ["Hours run", "Hours", { decimals: 0 }], ["Starts", "Starts", { decimals: 0 }]]),
    TR(16, 408, 348, 170, 10, "Amps", "DischP"), B(16, 592, 170, "Start", "Cmd", 1, "Permit", 48), B(194, 592, 170, "Stop", "Cmd", 0, "", 48), B(16, 652, 348, "Reset fault", "Reset", 1, "Fault", 44)] },
  mov: { name: "Motor operated valve", width: 380, height: 600, for: ["mov"], make: () => [desc(380),
    S(16, 44, "Open", "Open limit", "Not open", "never", 170), S(194, 44, "Closed", "Closed limit", "Not closed", "never", 170), S(16, 78, "Remote", "Remote", "Local", "never", 170), S(194, 78, "Fault", "Fault", "No fault", "on", 170), LINE(120, 380),
    { type: "mov", x: 40, y: 142, w: 112, h: 132, bind: { open: "~{unit}.Open", closed: "~{unit}.Closed", position: "~{unit}.Position" }, props: { fill: PALETTE.body, stroke: PALETTE.line, label: "", labelPos: "none", click: "none", decimals: 0 } }, T(196, 140, "Position"), BAR(196, 166, 168, 26, "Position"), V(196, 200, "Position", 168, { decimals: 0 }), T(196, 240, "Torque"), V(196, 264, "Torque", 168, { decimals: 0 }),
    T(20, 342, "Held by"), V(110, 338, "Interlock", 254), TR(16, 376, 348, 108, 5, "Position"), B(16, 496, 110, "Open", "Cmd", 1, "Remote", 44), B(135, 496, 110, "Stop", "Cmd", 0, "Remote", 44), B(254, 496, 110, "Close", "Cmd", 2, "Remote", 44), B(16, 548, 348, "Reset fault", "Reset", 1, "Fault", 40)] },
  loop: { name: "Controller, PV SP OP", width: 380, height: 560, for: ["controlvalve"], make: () => [desc(380),
    S(16, 44, "Auto", "Automatic", "Manual", "never", 348), T(26, 84, "PV", 16, true), T(92, 84, "SP", 16, true), T(158, 84, "OP", 16, true), BAR(20, 110, 40, 200, "PV"), BAR(86, 110, 40, 200, "SP"), BAR(152, 110, 40, 200, "OP"), T(214, 110, "Measured"), V(214, 132, "PV", 150, { decimals: undefined }), T(214, 172, "Setpoint"), SP(214, 194, "SP", 150), T(214, 240, "Output"), SP(214, 262, "OP", 150),
    TR(16, 326, 348, 160, 10, "PV", "SP", "OP"), B(16, 502, 170, "Automatic", "Auto", 1, "", 44), B(194, 502, 170, "Manual", "Auto", 0, "", 44)] },
  tank: { name: "Storage tank", width: 380, height: 560, for: ["tank", "ifr", "conetank"], make: () => [desc(380),
    BAR(24, 52, 56, 280, "Level"), ...[["Level", "Level", {}], ["Gauge", "Gauge", { decimals: 2 }], ["Volume", "Volume", { decimals: 0 }], ["Space left", "Ullage", { decimals: 0 }], ["Temperature", "Temp", {}], ["Net flow", "Flow", { decimals: 0 }]].flatMap(([l, t, p], i) => [T(104, 56 + i * 38, l), V(218, 52 + i * 38, t, 146, p)]), S(104, 290, "HH", "High-high switch", "Switch normal", "on", 260), TR(16, 350, 348, 194, 60, "Level", "Flow")] }
};
export function fromTemplate(kind, name) {
  const t = TEMPLATES[kind]; return { id: newId(), name, width: t.width, height: t.height, background: "#EEF0F1", level: 3, faceplate: true, for: [...t.for], elements: t.make().map(e => ({ id: newId(), ...(e.pts ? {} : { rot: 0 }), ...e })) };
}
