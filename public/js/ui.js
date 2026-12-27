// Small helpers shared by every page.
// h("div.cls", {attrs}, ...children): text is always set as text, never as HTML.
export function h(tag, props, ...kids) {
  const [t, ...cls] = tag.split("."), e = document.createElement(t);
  if (cls.length) e.className = cls.join(" ");
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v === undefined) continue;
    else if (k.startsWith("aria-")) { if (v !== null && (v !== false || k === "aria-pressed")) e.setAttribute(k, String(v)); }
    else if (k in e && k !== "list") e[k] = v; else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids.flat(9).filter(x => x !== null && x !== undefined && x !== false)); return e;
}
let signedOut = () => {};
export const onSignedOut = fn => { signedOut = fn; };
let toastT; export const toast = m => { const t = document.getElementById("toast"); t.textContent = m; clearTimeout(toastT); toastT = setTimeout(() => t.textContent = "", 5000); };
export async function api(url, body, method) {
  let r; try { r = await fetch("/api/" + url, body === undefined && !method ? {} : { method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }); }
  catch { throw new Error("The gateway is not answering."); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) signedOut();
  if (!r.ok) throw Object.assign(new Error(j.error || "That did not work."), { status: r.status });
  return j;
}
export const attempt = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

export function dialog(...kids) { const d = h("dialog", {}, kids); d.addEventListener("close", () => d.remove()); document.body.append(d); d.showModal(); return d; }
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, "0")).join("");
export function download(name, data, type = "text/csv;charset=utf-8") { const a = h("a", { href: URL.createObjectURL(new Blob([data], { type })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
export function pickFile(accept) { return new Promise(ok => { const f = h("input", { type: "file", accept }); f.onchange = async () => ok(f.files[0] ? { name: f.files[0].name, text: await f.files[0].text() } : null); f.oncancel = () => ok(null); f.click(); }); }
// Spreadsheet files. A quote in front stops a cell from being run as a formula, and is taken off again on the way back.
const cell = v => { v = v === null || v === undefined ? "" : String(v); if (/^[=+@\t\r]|^-(?!\d)/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
export const csvText = rows => "\ufeff" + rows.map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";
export function readCsv(text) {
  text = text.replace(/^\ufeff/, ""); const line = text.slice(0, text.indexOf("\n") + 1 || undefined), sep = line.split(";").length > line.split(",").length ? ";" : ",", rows = []; let row = [], v = "", q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; } else if (c === '"' && v === "") q = true; else if (c === sep) { row.push(v); v = ""; } else if (c === "\n") { row.push(v.replace(/\r$/, "")); rows.push(row); row = []; v = ""; } else v += c; }
  if (v !== "" || row.length) { row.push(v.replace(/\r$/, "")); rows.push(row); } const [head, ...rest] = rows.filter(r => r.some(x => x.trim() !== "")); if (!head) return [];
  return rest.map(r => Object.fromEntries(head.map((k, i) => [k.trim().toLowerCase(), (r[i] ?? "").trim().replace(/^'(?=[=+@-])/, "")])));
}

// Small preferences of this browser, such as which panels are folded. Works without storage too.
export function kept(key, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem("tagloom." + key)); localStorage.setItem("tagloom." + key, JSON.stringify(v)); } catch { /* not kept */ } return v ?? null; }
// A side panel that folds away to a narrow strip. side: "left" or "right".
export function fold(box, key, name, side = "left") {
  let open; const word = h("span", {}, name), arrow = h("i", { "aria-hidden": "true" }), tab = h("button.foldtab", { type: "button", onclick: () => set(!open) }, arrow, word), el = h("div.fold." + side, {}, side === "left" ? [box, tab] : [tab, box]);
  function set(v, keep = true) { open = v; box.hidden = !v; word.hidden = v; el.classList.toggle("shut", !v); tab.setAttribute("aria-expanded", v); tab.setAttribute("aria-label", `${v ? "Hide" : "Show"} ${name.toLowerCase()}`); tab.title = tab.getAttribute("aria-label"); if (keep) kept("fold." + key, v); }
  set(kept("fold." + key) ?? true, false); return { el, set, get open() { return open; } };
}
// A window that floats over the working area. It can be moved, folded to its title and closed.
let top = 10;
export function win(host, title, content, { w = 340, side = "right", onclose } = {}) {
  const back = document.activeElement, n = host.querySelectorAll(".win").length, small = h("button", { type: "button", onclick: () => shrink(!el.classList.contains("small")) }), body = h("div.winbody", {}, content);
  const bar = h("div.winbar", {}, h("h2", {}, title), small, h("button", { type: "button", "aria-label": `Close ${title}`, title: "Close", onclick: () => close() }, "×")), el = h("section.win", { tabIndex: -1, "aria-label": title, onpointerdown: () => { el.style.zIndex = ++top; } }, bar, body);
  function shrink(v) { el.classList.toggle("small", v); small.textContent = v ? "+" : "−"; small.title = v ? "Open up" : "Fold to the title"; small.setAttribute("aria-label", `${small.title}: ${title}`); }
  const put = (x, y) => { el.style.left = Math.max(0, Math.min(host.clientWidth - Math.min(120, el.offsetWidth), x)) + "px"; el.style.top = Math.max(0, Math.min(host.clientHeight - 34, y)) + "px"; };
  bar.addEventListener("pointerdown", e => { if (e.target.closest("button")) return; const x = e.clientX - el.offsetLeft, y = e.clientY - el.offsetTop, move = q => put(q.clientX - x, q.clientY - y); bar.setPointerCapture(e.pointerId); bar.addEventListener("pointermove", move); bar.addEventListener("lostpointercapture", () => bar.removeEventListener("pointermove", move), { once: true }); });
  bar.addEventListener("dblclick", e => { if (!e.target.closest("button")) shrink(!el.classList.contains("small")); });
  function close() { if (!el.isConnected) return; el.remove(); onclose?.(); if (back?.isConnected) back.focus({ preventScroll: true }); }
  shrink(false); el.style.width = Math.min(w, host.clientWidth) + "px"; el.style.zIndex = ++top; host.append(el); put(side === "right" ? host.clientWidth - el.offsetWidth - 12 - n * 26 : 12 + n * 26, 10 + n * 26); el.focus({ preventScroll: true });
  return { el, close, raise() { shrink(false); el.style.zIndex = ++top; el.focus({ preventScroll: true }); } };
}
