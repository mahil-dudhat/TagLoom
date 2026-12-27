// Long-term history of the deployed tags: one small text file per tag and day.
const fs = require("fs"), path = require("path"), readline = require("readline");
const DAY = 86400e3, day = t => new Date(t).toISOString().slice(0, 10);

module.exports = function createHistory(root, keepDays) {
  const last = new Map(), waiting = new Map(); let warned = false, busy = Promise.resolve();
  function add(tag, x, simulated) {
    if (tag.log === false) return; const v = x.q === "good" && (typeof x.v === "number" || typeof x.v === "boolean") ? Number(x.v) : null, now = Date.now(), old = last.get(tag.id);
    if (typeof x.v === "string") return;
    // Skip changes too small to see, and anything faster than once a second.
    if (old && v !== null && old.v !== null) { const span = tag.max !== null && tag.min !== null ? tag.max - tag.min : Math.abs(old.v) || 1; if (typeof x.v === "number" && (now - old.t < 1000 || (Math.abs(v - old.v) < span * .002 && now - old.t < 60000))) return; } else if (old && old.v === v) return;
    last.set(tag.id, { v, t: now }); const f = path.join(tag.id, day(now) + ".csv"), end = simulated ? ",s\n" : "\n", held = old && old.v !== null && v !== null && now - old.t > 2500 ? `${now - 1},${old.v}${end}` : ""; waiting.set(f, (waiting.get(f) || "") + held + `${now},${v ?? ""}${end}`);
  }
  function flush() {
    const todo = [...waiting]; waiting.clear();
    return busy = busy.then(async () => { for (const [f, text] of todo) try { await fs.promises.mkdir(path.dirname(path.join(root, f)), { recursive: true }); await fs.promises.appendFile(path.join(root, f), text); warned = false; } catch (e) { if (!warned) console.error("History could not be saved: " + e.message); warned = true; } });
  }
  async function tidy() {
    const oldest = day(Date.now() - keepDays * DAY);
    for (const d of await fs.promises.readdir(root).catch(() => [])) for (const f of await fs.promises.readdir(path.join(root, d)).catch(() => [])) if (/^\d{4}-\d\d-\d\d\.csv$/.test(f) && f.slice(0, 10) < oldest) await fs.promises.rm(path.join(root, d, f)).catch(() => {});
  }
  // Reads [time, value, simulated] rows. The row just before "from" is included so a line starts at the edge.
  async function read(id, from, to, each) {
    await flush(); let before = null; const start = Math.max(from - DAY, to - 400 * DAY);
    for (let t = Date.parse(day(start)); t <= to; t += DAY) {
      const f = path.join(root, id, day(t) + ".csv"); if (!fs.existsSync(f)) continue;
      for await (const line of readline.createInterface({ input: fs.createReadStream(f) })) {
        const [a, b, s] = line.split(","), at = Number(a); if (!at) continue; const row = [at, b === "" ? null : Number(b), s === "s"];
        if (at < from) before = row; else if (at <= to) { if (before) { each([from, before[1], before[2]]); before = null; } each(row); } else return;
      }
    }
    if (before) each([from, before[1], before[2]]);
  }
  // At most about 800 points: the lowest and highest of each slice, so spikes are never lost.
  async function trend(id, from, to, slices = 400) {
    const out = [], width = Math.max(1, (to - from) / slices); let n = -1, lo, hi, simulated = false;
    const close = () => { if (n < 0 || !lo) return; const two = lo[0] <= hi[0] ? [lo, hi] : [hi, lo]; out.push([two[0][0], two[0][1]]); if (two[0] !== two[1]) out.push([two[1][0], two[1][1]]); lo = hi = null; };
    await read(id, from, to, row => { if (row[2]) simulated = true; const k = Math.floor((row[0] - from) / width); if (k !== n) { close(); n = k; } if (row[1] === null) { close(); out.push([row[0], null]); return; } if (!lo || row[1] < lo[1]) lo = row; if (!hi || row[1] >= hi[1]) hi = row; });
    close(); return { points: out, simulated };
  }
  const timers = [setInterval(flush, 5000), setInterval(tidy, DAY / 4)]; tidy();
  return { add, read, trend, forget: () => last.clear(), async close() { timers.forEach(clearInterval); await flush(); } };
};
