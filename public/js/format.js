// How values are written, the same way on every page.
export function show(v, tag, decimals) {
  if (v === null || v === undefined) return "Empty";
  if (typeof v === "boolean") { const s = tag?.states?.find(x => x.value === Number(v)); return s?.name || (v ? "On" : "Off"); }
  if (typeof v === "number") {
    if (tag?.states?.length) return tag.states.find(x => x.value === v)?.name || String(v);
    const d = decimals === undefined ? { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(v) ? 0 : 1 } : { maximumFractionDigits: decimals, minimumFractionDigits: decimals };
    return v.toLocaleString("en-US", d) + (tag?.unit ? " " + tag.unit : "");
  }
  if (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v)) return new Date(v).toLocaleString();
  return String(v);
}
const REASON = { BadNodeIdUnknown: "This point is no longer on the server", BadUserAccessDenied: "The server does not allow reading this", BadNotConnected: "The device is not connected to the server" };
export const reason = e => REASON[e] || e || "No value yet";
export const squash = t => String(t).toLowerCase().replace(/[^a-z0-9]/g, "");
