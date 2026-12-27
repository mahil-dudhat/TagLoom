// A petroleum products terminal, simulated. Gasoline, diesel and ethanol arrive by pipeline, rail and
// truck, are kept in seven tanks and leave by truck, ship and pipeline. It runs by itself until someone
// takes over: pumps, motor operated valves, controllers and movements all accept commands.
const units = {}, meta = {};
const A = (v, unit, lo, hi, d = 1, write) => ({ v, type: "Double", unit, lo, hi, d, write }), B = (v, write) => ({ v, type: "Boolean", write }), T = v => ({ v, type: "String" }), N = (v, names, write) => ({ v, type: "Int32", names, write }); // names: the text for 0, 1, 2 ...
function unit(id, desc, points) { const u = units[id] = {}; for (const [p, m] of Object.entries({ Desc: T(desc), ...points })) { u[p] = m.v; meta[`${id}.${p}`] = m; } return u; }
const rnd = n => (Math.random() - .5) * n, go = (a, b, k) => a + (b - a) * k, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), BPH = 60 / 42; // gpm to barrels an hour

// ---------- equipment ----------
const TANKS = { "TK-101": ["Regular gasoline tank", "REG", 2014, 40, 27, 59], "TK-102": ["Regular gasoline tank", "REG", 2014, 40, 14, 59], "TK-103": ["Premium gasoline tank", "PREM", 1399, 40, 24, 57], "TK-201": ["Diesel tank", "ULSD", 2014, 40, 30, 36], "TK-202": ["Diesel tank", "ULSD", 2014, 40, 17, 36], "TK-301": ["Ethanol tank", "ETH", 350, 40, 25, 47], "TK-401": ["Transmix tank", "MIX", 126, 32, 11, 47] };
const PRODUCT = { REG: "Regular gasoline", PREM: "Premium gasoline", ULSD: "Diesel", ETH: "Ethanol", MIX: "Transmix" }, API = { REG: 60, PREM: 57, ULSD: 36, ETH: 47, MIX: 47 };
for (const [id, [desc, group, bbl, top, gauge]] of Object.entries(TANKS)) Object.assign(unit(id, desc, { Product: T(PRODUCT[group]), Level: A(gauge / top * 100, "%", 0, 100), Gauge: A(gauge, "ft", 0, top, 2), Volume: A(gauge * bbl, "bbl", 0, top * bbl, 0), Ullage: A(0, "bbl", 0, top * bbl, 0), Temp: A(68 + rnd(4), "°F", 0, 120), Flow: A(0, "bbl/h", -15000, 15000, 0), HH: B(false) }), {});
const gauge = Object.fromEntries(Object.entries(TANKS).map(([id, t]) => [id, t[4]])), net = {};

const pumps = {}; // rated gpm, head in psi, full load amps, product it moves
for (const [id, desc, gpm, head, amps, group] of [["P-101A", "Regular gasoline rack pump", 1800, 85, 124, "REG"], ["P-101B", "Regular gasoline rack pump, standby", 1800, 85, 124, "REG"], ["P-103", "Premium gasoline rack pump", 1200, 85, 96, "PREM"], ["P-201A", "Diesel rack pump", 1800, 85, 124, "ULSD"], ["P-201B", "Diesel rack pump, standby", 1800, 85, 124, "ULSD"], ["P-305", "Ethanol blending pump", 400, 95, 40, "ETH"], ["P-501", "Additive injection pump", 6, 120, 6, ""],
  ["P-301A", "Rail unloading pump", 700, 60, 48, ""], ["P-301B", "Rail unloading pump, standby", 700, 60, 48, ""], ["P-351", "Truck unloading pump", 500, 60, 40, ""], ["P-601A", "Gasoline ship loading pump", 4200, 110, 390, "REG"], ["P-601B", "Gasoline ship loading pump", 4200, 110, 390, "REG"], ["P-602A", "Diesel ship loading pump", 4200, 110, 390, "ULSD"], ["P-602B", "Diesel ship loading pump", 4200, 110, 390, "ULSD"],
  ["P-751A", "Pipeline delivery pump", 3500, 620, 168, "LINE"], ["P-751B", "Pipeline delivery pump, standby", 3500, 620, 168, "LINE"], ["P-901", "Vapor recovery vacuum pump", 60, 20, 72, ""], ["P-905", "Lean gasoline supply pump", 250, 55, 26, ""], ["P-951", "Fire water main pump", 2500, 150, 260, ""], ["P-952", "Fire water jockey pump", 50, 150, 8, ""], ["P-961", "Oily water transfer pump", 80, 40, 9, ""]]) {
  pumps[id] = { u: unit(id, desc, { Run: B(false), Cmd: B(false, "operator"), Auto: B(true, "operator"), Remote: B(true), Permit: B(true), Fault: B(false), Reset: B(false, "operator"), Interlock: T("None"), Flow: A(0, "gpm", 0, Math.ceil(gpm * 1.3), gpm < 10 ? 1 : 0), Amps: A(0, "A", 0, Math.ceil(amps * 1.5)), SuctP: A(8, "psi", -10, 60), DischP: A(8, "psi", 0, Math.ceil(head * 1.4)), BearingT: A(80, "°F", 0, 250, 0), Vib: A(0, "in/s", 0, .6, 2), Hours: A(1200 + Math.random() * 9000, "h", 0, 100000, 0), Starts: A(Math.round(60 + Math.random() * 400), "", 0, 1e6, 0) }), gpm, head, amps, group, want: false, s: 0, q: 0, on: 0 };
}
const movs = {};
const mov = (id, desc, open = false, esd = false) => { movs[id] = { u: unit(id, desc, { Open: B(open), Closed: B(!open), Position: A(open ? 100 : 0, "%", 0, 100, 0), Torque: A(8, "%", 0, 120, 0), Remote: B(true), Fault: B(false), Interlock: T("None"), Cmd: N(open ? 1 : 2, ["Stop", "Open", "Close"], "operator"), Reset: B(false, "operator") }), esd }; };
for (const t of Object.keys(TANKS)) { mov(`MOV-${t.slice(3)}1`, `${t} inlet valve`); mov(`MOV-${t.slice(3)}2`, `${t} outlet valve`, ["TK-101", "TK-103", "TK-201", "TK-301"].includes(t)); }
for (const [id, d, esd] of [["MOV-701", "Pipeline station inlet valve", 1], ["MOV-702A", "Receipt meter run A inlet valve"], ["MOV-702B", "Receipt meter run B inlet valve"], ["MOV-711", "Receipt to regular gasoline header"], ["MOV-712", "Receipt to diesel header"], ["MOV-713", "Receipt to transmix"], ["MOV-714", "Receipt to premium header"], ["MOV-301", "Rail unloading header valve", 1], ["MOV-351", "Truck unloading header valve", 1], ["MOV-601", "Gasoline dock line valve"], ["MOV-602", "Diesel dock line valve"], ["MOV-603", "Loading arm A shore valve", 1], ["MOV-604", "Loading arm B shore valve", 1], ["MOV-751", "Gasoline to pipeline pumps"], ["MOV-752", "Diesel to pipeline pumps"], ["MOV-753", "Pipeline station outlet valve", 1]]) mov(id, d, false, !!esd);

const loops = {};
for (const [id, desc, u, hi, sp] of [["FIC-701", "Pipeline receipt flow", "bbl/h", 12000, 8000], ["FIC-601", "Ship loading flow", "bbl/h", 14000, 9000], ["FIC-751", "Pipeline delivery flow", "bbl/h", 7000, 4500], ["PIC-101", "Gasoline rack header pressure, spillback", "psi", 150, 85]]) loops[id] = unit(id, desc, { PV: A(0, u, 0, hi, hi > 500 ? 0 : 1), SP: A(sp, u, 0, hi, hi > 500 ? 0 : 1, "operator"), OP: A(0, "%", 0, 100, 1, "operator"), Auto: B(true, "operator") });
for (const [id, d] of [["FE-701A", "Receipt meter A"], ["FE-701B", "Receipt meter B"], ["FE-601", "Ship loading meter"], ["FE-751", "Pipeline delivery meter"], ["FE-301", "Rail unloading meter"], ["FE-351", "Truck unloading meter"]]) unit(id, d, { Flow: A(0, "bbl/h", 0, 14000, 0), Total: A(Math.round(4e5 + Math.random() * 3e6), "bbl", 0, 1e9, 0), Factor: A(1 + rnd(.002), "", .9, 1.1, 4) });
const gaugeUnit = (id, desc, v, u, lo, hi, d) => unit(id, desc, { PV: A(v, u, lo, hi, d) });
for (const g of [["PT-701", "Station inlet pressure", 0, "psi", 0, 600, 0], ["PT-702", "Meter outlet pressure", 0, "psi", 0, 200], ["TT-701", "Receipt temperature", 64, "°F", 0, 120], ["DT-701", "Receipt gravity", 60, "°API", 20, 80], ["PDT-701", "Strainer pressure drop", 1.2, "psi", 0, 25], ["PT-103", "Premium header pressure", 0, "psi", 0, 150], ["PT-201", "Diesel header pressure", 0, "psi", 0, 150], ["PT-305", "Ethanol header pressure", 0, "psi", 0, 150], ["PT-601", "Dock line pressure", 0, "psi", 0, 200], ["TT-601", "Dock line temperature", 66, "°F", 0, 120], ["PT-751", "Pipeline pump suction pressure", 0, "psi", -10, 60], ["PT-752", "Pipeline discharge pressure", 0, "psi", 0, 900, 0], ["TT-751", "Pipeline delivery temperature", 66, "°F", 0, 120], ["PT-901", "Vapor header pressure", 2, "inH2O", -10, 30], ["AT-901", "Vapor recovery outlet, hydrocarbons", 3, "mg/L", 0, 40], ["PT-951", "Fire water header pressure", 148, "psi", 0, 200, 0], ["LT-951", "Fire water tank level", 94, "%", 0, 100], ["LT-961", "Oil water separator level", 35, "%", 0, 100], ["LT-501", "Additive tank level", 71, "%", 0, 100]]) gaugeUnit(...g);
for (const [n, w] of [[1, "tank farm, gasoline"], [2, "tank farm, diesel"], [3, "truck rack"], [4, "pump station"], [5, "rail unloading"], [6, "dock"]]) gaugeUnit(`AE-${n}`, `Gas detector, ${w}`, 0, "%LEL", 0, 100, 0);
unit("PR-701", "Meter prover", { State: N(0, ["Ready", "Proving", "Passed"]), Factor: A(1.0004, "", .9, 1.1, 4), Cmd: B(false, "supervisor") });
unit("V-701", "Pig receiver", { Pressure: A(0, "psi", 0, 600, 0), Signal: B(false) });

// ---------- movements ----------
const STATE = ["Idle", "Lining up", "Running", "Stopping", "Complete", "Held"], tankNames = list => { const n = []; for (const t of list) n[+t.slice(3)] = t; return n; };
const moves = {};
for (const [id, desc, tanks, target, hi, first] of [["RCPT-PL", "Pipeline receipt", ["TK-101", "TK-102", "TK-103", "TK-201", "TK-202"], 30000, 80000, "TK-102"], ["RCPT-RAIL", "Rail unloading, ethanol", ["TK-301"], 2760, 2760, "TK-301"], ["RCPT-TRK", "Truck unloading, diesel", ["TK-201", "TK-202"], 190, 1000, "TK-202"], ["DLV-SHIP", "Ship loading", ["TK-101", "TK-102", "TK-201", "TK-202"], 35000, 80000, "TK-201"], ["DLV-PL", "Pipeline delivery", ["TK-101", "TK-102", "TK-201", "TK-202"], 15000, 80000, "TK-101"]])
  moves[id] = { id, tanks, u: unit(id, desc, { State: N(0, STATE), Tank: N(+first.slice(3), tankNames(tanks), "operator"), Product: T(PRODUCT[TANKS[first][1]]), Target: A(target, "bbl", 0, hi, 0, "operator"), Moved: A(0, "bbl", 0, hi, 0), Done: A(0, "%", 0, 100, 0), Rate: A(0, "bbl/h", 0, 14000, 0), Left: A(0, "h", 0, 99, 1), Active: B(false), Note: T("Ready"), Cmd: B(false, "operator") }), rest: 0, idle: 0, auto: true };
const M = moves, tankOf = m => `TK-${m.u.Tank}`, groupOf = t => TANKS[t][1], busy = m => [1, 2, 3, 5].includes(m.u.State);
const inlet = t => `MOV-${t.slice(3)}1`, outlet = t => `MOV-${t.slice(3)}2`, header = g => ({ REG: "MOV-711", PREM: "MOV-714", ULSD: "MOV-712" })[g];
const path = m => { const t = tankOf(m), oil = groupOf(t) === "ULSD"; return { "RCPT-PL": ["MOV-701", "MOV-702A", "MOV-702B", header(groupOf(t)), inlet(t)], "RCPT-RAIL": ["MOV-301", inlet(t)], "RCPT-TRK": ["MOV-351", inlet(t)], "DLV-SHIP": [outlet(t), oil ? "MOV-602" : "MOV-601", "MOV-603", "MOV-604"], "DLV-PL": [outlet(t), oil ? "MOV-752" : "MOV-751", "MOV-753"] }[m.id]; };
const receives = m => m.id.startsWith("RCPT"), rack = { REG: "TK-101", PREM: "TK-103", ULSD: "TK-201", ETH: "TK-301" };
let lastBatch = "REG", cut = null;

// ---------- truck rack, rail, dock, vapor recovery ----------
const LANE = ["Empty", "Checking", "Loading", "Complete", "Held"], LOADS = [["Regular E10", "REG", .1], ["Diesel", "ULSD", 0], ["Premium E10", "PREM", .1], ["Regular E10", "REG", .1]], lanes = {};
for (const n of [1, 2, 3]) lanes[n] = { u: unit(`LANE-${n}`, `Truck loading lane ${n}`, { State: N(0, LANE), Truck: T(""), Product: T(""), Preset: A(8000, "gal", 0, 12000, 0, "operator"), Loaded: A(0, "gal", 0, 12000, 0), Level: A(0, "%", 0, 100, 0), Rate: A(0, "gpm", 0, 800, 0), Valve: A(0, "%", 0, 100, 0), Ethanol: A(0, "%", 0, 20), Additive: A(0, "ppm", 0, 400, 0), Ground: B(false), Overfill: B(false), Vapor: B(false), Permit: B(false), OpenReg: B(false), OpenPrem: B(false), OpenDiesel: B(false), OpenEth: B(false), Open: B(true, "operator"), Stop: B(false, "operator") }), wait: n * 6, k: n - 1, load: LOADS[0] };
unit("RACK", "Truck rack", { Trucks: A(41, "", 0, 9999, 0), Gallons: A(327400, "gal", 0, 1e9, 0), Rate: A(0, "gpm", 0, 2400, 0) });
for (const n of [1, 2, 3, 4]) unit(`RC-${n}`, `Rail car, spot ${n}`, { Level: A(100, "%", 0, 100, 0), Connected: B(true) });
unit("TRK-1", "Truck at the unloading bay", { Level: A(100, "%", 0, 100, 0), Ground: B(true) });
const dock = unit("DOCK", "Berth 1", { Vessel: T("Barge at berth"), Berthed: B(true), Level: A(6, "%", 0, 100, 0), Draft: A(9, "ft", 0, 40), Loaded: A(0, "bbl", 0, 80000, 0), ArmA: B(true), ArmB: B(true), Wind: A(11, "mph", 0, 80, 0), Tide: A(3, "ft", -2, 10), Oxygen: A(4, "%", 0, 21) });
const BED = ["Adsorbing", "Regenerating", "Purging"], beds = { A: unit("V-901A", "Carbon bed A", { Mode: N(0, BED), Press: A(29, "inHg", 0, 32), Temp: A(82, "°F", 0, 200, 0), Inlet: B(true), Vacuum: B(false) }), B: unit("V-901B", "Carbon bed B", { Mode: N(1, BED), Press: A(4, "inHg", 0, 32), Temp: A(76, "°F", 0, 200, 0), Inlet: B(false), Vacuum: B(true) }) }; let bedTime = 0;
unit("C-901", "Absorber column", { Level: A(46, "%", 0, 100), Temp: A(74, "°F", 0, 150, 0) });
const esd = unit("ESD", "Terminal emergency shutdown", { Active: B(false), Cmd: B(false, "operator"), Reset: B(false, "supervisor") });
const sim = unit("SIM", "Simulation", { Speed: A(10, "x", 1, 60, 0, "engineer"), Auto: B(true, "engineer"), Event: N(0, ["None", "Trip P-101A", "Trip P-601A and P-602A", "Gas at the truck rack", "Blocked receipt strainer", "MOV-701 will not move"], "engineer") });
const total = unit("TOTAL", "Terminal", { Gasoline: A(0, "bbl", 0, 220000, 0), Diesel: A(0, "bbl", 0, 165000, 0), Received: A(18240, "bbl", 0, 1e9, 0), Delivered: A(24310, "bbl", 0, 1e9, 0) });

// ---------- commands from the screens ----------
function command(id, p, v) { // returns false when the equipment refuses it
  const u = units[id], pump = pumps[id], m = movs[id], mv = moves[id];
  if (pump && p === "Cmd") { u.Auto = false; pump.want = !!v; }
  if (loops[id] && p === "OP" && u.Auto) return false; // the controller moves it itself
  if (mv && p === "Tank") { if (busy(mv) || !TANKS[`TK-${v}`] || !mv.tanks.includes(`TK-${v}`)) return false; u.Product = PRODUCT[groupOf(`TK-${v}`)]; }
  if (mv && p === "Cmd") { if (v) begin(mv); else if (busy(mv)) { mv.auto = false; stop(mv, "Stopped by the operator"); } return true; }
  if (p === "Reset") { if (v && pump) u.Fault = false; if (v && m) u.Fault = false; if (v && id === "ESD") { esd.Active = false; esd.Cmd = false; } return true; }
  if (id === "ESD" && p === "Cmd" && v) esd.Active = true;
  if (id === "PR-701" && p === "Cmd") { if (v && units["PR-701"].State !== 1) { units["PR-701"].State = 1; proving = 20; } return true; }
  if (id === "SIM" && p === "Event") event(v);
  u[p] = v; return true;
}
let proving = 0, blocked = false, gas = 0;
function event(n) {
  if (n === 1) pumps["P-101A"].u.Fault = true; if (n === 2) pumps["P-601A"].u.Fault = pumps["P-602A"].u.Fault = true; if (n === 3) gas = 60; if (n === 4) blocked = true; if (n === 5) movs["MOV-701"].u.Fault = true;
  if (n === 0) { gas = 0; blocked = false; }
}
const order = (id, open) => { const m = movs[id]; if (m) m.u.Cmd = open ? 1 : 2; };
const needed = (id, but) => Object.values(moves).some(m => m !== but && busy(m) && m.u.State !== 3 && path(m).includes(id)) || Object.values(rack).some(t => outlet(t) === id);
function begin(m) {
  if (busy(m) || esd.Active) return; const u = m.u, g = groupOf(tankOf(m)); u.State = 1; u.Moved = 0; u.Note = "Opening valves"; m.auto = true; m.idle = 0;
  if (receives(m)) for (const o of m.tanks) if (o !== tankOf(m) && !needed(inlet(o), m)) order(inlet(o), false);
  if (m.id === "RCPT-PL") { for (const h of ["MOV-711", "MOV-712", "MOV-714"]) if (h !== header(g)) order(h, false); if (g !== lastBatch) { cut = { t: 0 }; for (const v of ["MOV-701", "MOV-702A", "MOV-702B", "MOV-713", "MOV-4011"]) order(v, true); u.Note = "Interface to transmix"; return; } }
  if (m.id === "DLV-SHIP") { dock.Loaded = 0; dock.Level = 6; }
  for (const v of path(m)) order(v, true);
}
function stop(m, why) { m.u.State = 3; m.u.Note = why; m.rest = 0; if (m.id === "RCPT-PL") cut = null; }

// ---------- one second of the terminal ----------
const at = id => Math.min(1, movs[id].u.Position / 25), avg = (a, b) => (a + b) / 2;
const sources = g => Object.keys(TANKS).filter(t => groupOf(t) === g && at(outlet(t)) > .2 && gauge[t] > 1.5);
const lineGroup = () => at("MOV-751") > .2 ? "REG" : at("MOV-752") > .2 ? "ULSD" : null;
const head = g => { const s = g ? sources(g) : []; return s.length ? Math.max(...s.map(t => gauge[t])) * .33 : 0; };
function take(g, bph) { const s = g ? sources(g) : []; for (const t of s) net[t] -= bph / s.length; return s.length ? bph : 0; }

function step() {
  const fast = sim.Speed, h = fast / 3600; for (const t of Object.keys(TANKS)) net[t] = 0;
  // valves
  for (const [id, m] of Object.entries(movs)) {
    const u = m.u, tank = Object.keys(TANKS).find(t => inlet(t) === id); u.Interlock = "None";
    if (esd.Active && m.esd) { u.Cmd = 2; u.Interlock = "Terminal emergency shutdown"; } else if (tank && units[tank].HH) { u.Cmd = 2; u.Interlock = `${tank} high-high level`; } else if (u.Fault) u.Interlock = "Actuator fault, reset it";
    const to = u.Cmd === 1 ? 100 : u.Cmd === 2 ? 0 : u.Position, moving = !u.Fault && Math.abs(to - u.Position) > .1;
    if (moving) u.Position += clamp(to - u.Position, -9, 9); u.Open = u.Position > 99.5; u.Closed = u.Position < .5; u.Torque = moving ? (u.Position < 12 ? 74 : 38) + rnd(8) : 8;
  }
  // movements
  for (const m of Object.values(moves)) {
    const u = m.u, t = tankOf(m), g = groupOf(t), need = path(m); u.Active = busy(m); u.Cmd = u.Active;
    if (esd.Active && [1, 2, 5].includes(u.State)) stop(m, "Stopped by the emergency shutdown");
    if (cut && m.id === "RCPT-PL" && u.State < 3) { cut.t++; if (units["DT-701"].PV && cut.t > 14 && Math.abs(units["DT-701"].PV - API[g]) < 1.2) { order(header(g), true); order(inlet(t), true); if (movs[header(g)].u.Open && movs[inlet(t)].u.Open) { order("MOV-713", false); order("MOV-4011", false); lastBatch = g; cut = null; u.Note = "Receiving"; } } if (u.State === 1 && movs["MOV-701"].u.Open && movs["MOV-713"].u.Open) u.State = 2; }
    else if (u.State === 1 && need.every(v => movs[v].u.Position > 90)) { u.State = 2; u.Note = receives(m) ? "Receiving" : "Delivering"; m.idle = 0; }
    if (u.State === 2 || u.State === 5) {
      const full = receives(m) && units[t].Level > 91, empty = !receives(m) && units[t].Level < 8; m.idle = u.Rate < 20 ? m.idle + 1 : 0;
      if (u.Moved >= u.Target || full || empty) stop(m, u.Moved >= u.Target ? "Target reached" : full ? `${t} is full` : `${t} is low`);
      else if (m.idle > 20 && u.State === 2) { u.State = 5; u.Note = "No flow, check valves and pumps"; } else if (u.State === 5 && u.Rate > 100) { u.State = 2; u.Note = receives(m) ? "Receiving" : "Delivering"; }
    }
    if (u.State === 3) { m.rest++; if (m.rest > 3) { const mine = need.filter(v => !needed(v, m)); mine.forEach(v => order(v, false)); if (m.id === "RCPT-PL") { order("MOV-713", false); order("MOV-4011", false); } if (mine.every(v => movs[v].u.Position < 5 || movs[v].u.Fault)) { u.State = 4; m.rest = 0; } } }
    if ((u.State === 0 || u.State === 4) && m.auto && sim.Auto && !esd.Active) {
      if (++m.rest > { "RCPT-PL": 8, "RCPT-RAIL": 45, "RCPT-TRK": 30, "DLV-SHIP": 25, "DLV-PL": 18 }[m.id]) {
        const others = Object.values(moves).filter(o => o !== m && busy(o)).map(tankOf), free = m.tanks.filter(x => (!others.includes(x)) && (receives(m) ? units[x].Level < 70 : units[x].Level > 38)).sort((a, b) => receives(m) ? units[a].Level - units[b].Level : units[b].Level - units[a].Level);
        if (free.length) { u.Tank = +free[0].slice(3); u.Product = PRODUCT[groupOf(free[0])]; if (m.id === "RCPT-RAIL") for (const n of [1, 2, 3, 4]) units[`RC-${n}`].Level = 100; if (m.id === "RCPT-TRK") units["TRK-1"].Level = 100; begin(m); } else { m.rest = 0; u.Note = receives(m) ? "Waiting for room in a tank" : "Waiting for product"; }
      }
    }
  }
  // the tank that feeds the truck rack: change over before it runs low, and not to one that is receiving
  if (sim.Auto) for (const g of Object.keys(rack)) {
    const now = rack[g], receiving = Object.values(moves).filter(m => receives(m) && busy(m)).map(tankOf), bad = t => units[t].Level < 12 || receiving.includes(t), next = Object.keys(TANKS).filter(t => groupOf(t) === g && t !== now && units[t].Level > 20 && !receiving.includes(t))[0];
    if (bad(now) && next) { rack[g] = next; order(outlet(next), true); } for (const t of Object.keys(TANKS)) if (groupOf(t) === g && t !== rack[g] && movs[outlet(rack[g])].u.Open && !needed(outlet(t))) order(outlet(t), false);
  }
  // who asks for which pump
  const asked = { REG: 0, PREM: 0, ULSD: 0, ETH: 0 }, loading = Object.values(lanes).filter(l => l.u.State === 2 && l.u.Permit);
  for (const l of loading) { asked[l.load[1]] += 600; if (l.load[2]) asked.ETH += 60; }
  const lead = (a, b, on, both) => { const first = pumps[a], second = pumps[b]; first.auto = on; second.auto = on && (both || first.u.Fault || (!first.u.Auto && !first.u.Run)); };
  lead("P-101A", "P-101B", asked.REG > 0, asked.REG > 1900); pumps["P-103"].auto = asked.PREM > 0; lead("P-201A", "P-201B", asked.ULSD > 0, asked.ULSD > 1900); pumps["P-305"].auto = asked.ETH > 0; pumps["P-501"].auto = loading.length > 0;
  const runs = m => m.u.State === 2 || m.u.State === 5, ship = runs(M["DLV-SHIP"]) ? groupOf(tankOf(M["DLV-SHIP"])) : "";
  lead("P-301A", "P-301B", runs(M["RCPT-RAIL"])); pumps["P-351"].auto = runs(M["RCPT-TRK"]); lead("P-601A", "P-601B", ship === "REG", true); lead("P-602A", "P-602B", ship === "ULSD", true); lead("P-751A", "P-751B", runs(M["DLV-PL"]));
  pumps["P-901"].auto = pumps["P-905"].auto = true; pumps["P-951"].auto = units["PT-951"].PV < 110; pumps["P-952"].auto = units["PT-951"].PV < 142 || (pumps["P-952"].u.Run && units["PT-951"].PV < 152); pumps["P-961"].auto = units["LT-961"].PV > 60 || (pumps["P-961"].u.Run && units["LT-961"].PV > 25);
  for (const [id, p] of Object.entries(pumps)) {
    const u = p.u, g = p.group === "LINE" ? lineGroup() : p.group, dry = p.group && !(g && sources(g).length), fire = id === "P-951" || id === "P-952";
    u.Interlock = u.Fault ? "Motor fault, reset it" : esd.Active && !fire ? "Terminal emergency shutdown" : !u.Remote ? "Local control" : dry ? "Suction valve closed or tank low" : "None"; u.Permit = u.Interlock === "None";
    if (u.Auto) p.want = !!p.auto; if (!u.Permit) { if (!u.Auto) p.want = false; } const run = p.want && u.Permit; u.Cmd = p.want;
    if (run && !u.Run) { u.Starts++; p.on = 0; } u.Run = run; p.on++; p.s = go(p.s, run ? 1 : 0, .4); if (p.s < .01) p.s = 0; p.q = 0; if (run) u.Hours += h;
    u.SuctP = (g ? head(g) : 6) - (run ? 2.2 : 0) + rnd(.15);
  }
  const s = id => pumps[id].s, both = (a, b) => s(a) + s(b), give = (ids, gpm) => { const sum = ids.reduce((n, i) => n + s(i), 0) || 1; for (const i of ids) pumps[i].q = gpm * s(i) / sum; };
  // controllers: position to flow, and the automatic mode that moves the valve
  const control = (id, reach, k = .9) => { const l = loops[id], hi = meta[`${id}.PV`].hi; l.PV = Math.max(0, go(l.PV, reach * l.OP / 100, .35) + (l.PV > 50 ? rnd(hi * .003) : 0)); if (reach < 1 && l.PV < 30) l.PV = 0; if (l.Auto) l.OP = reach < 1 ? go(l.OP, 0, .2) : clamp(l.OP + (l.SP - l.PV) / hi * 100 * k * .22, 2, 100); return l.PV; };
  // pipeline receipt
  const pl = M["RCPT-PL"], runA = at("MOV-702A"), runB = at("MOV-702B"), toReg = at("MOV-711"), toDsl = at("MOV-712"), toMix = at("MOV-713") * at("MOV-4011"), toPrem = at("MOV-714"), group = groupOf(tankOf(pl));
  const outs = [["REG", toReg], ["ULSD", toDsl], ["PREM", toPrem]].flatMap(([g, k]) => Object.keys(TANKS).filter(t => groupOf(t) === g && at(inlet(t)) > .05).map(t => [t, k * at(inlet(t))])).concat([["TK-401", toMix]]), open = Math.min(1, outs.reduce((n, o) => n + o[1], 0)), strain = units["PDT-701"];
  const flow = control("FIC-701", busy(pl) ? 13000 * at("MOV-701") * Math.min(1, avg(runA, runB) * 1.3) * open * (blocked ? .45 : 1) : 0), sum = outs.reduce((n, o) => n + o[1], 0) || 1; for (const [t, k] of outs) net[t] += flow * k / sum;
  const meters = (id, q) => { units[id].Flow = q; units[id].Total += q * h; }; meters("FE-701A", flow * runA / (runA + runB || 1)); meters("FE-701B", flow * runB / (runA + runB || 1));
  units["PT-701"].PV = go(units["PT-701"].PV, 285 - flow / 90 + rnd(3), .3); units["PT-702"].PV = go(units["PT-702"].PV, flow > 50 ? 62 - flow / 400 + rnd(.6) : 14, .3); strain.PV = go(strain.PV, flow > 50 ? (blocked ? 19 : 1 + (flow / 8000) ** 2 * 2.4) : 0, .15) + (flow > 50 ? rnd(.05) : 0); if (strain.PV < 0) strain.PV = 0;
  units["TT-701"].PV = go(units["TT-701"].PV, 64, .02) + rnd(.05); if (flow > 200) units["DT-701"].PV = go(units["DT-701"].PV, API[group] + (group === "PREM" ? .3 : 0), .11) + rnd(.04); units["V-701"].Pressure = units["PT-701"].PV; units["V-701"].Signal = false;
  if (proving > 0) { proving--; units["PR-701"].State = proving ? 1 : 2; if (!proving) { units["PR-701"].Factor = 1 + rnd(.0016); units["FE-701A"].Factor = units["PR-701"].Factor; } }
  // rail and truck unloading
  const rail = 700 * BPH * Math.min(1, both("P-301A", "P-301B")) * at("MOV-301") * at("MOV-3011") * (M["RCPT-RAIL"].u.Moved < M["RCPT-RAIL"].u.Target ? 1 : 0); give(["P-301A", "P-301B"], rail / BPH); net["TK-301"] += rail; meters("FE-301", rail); const cars = 100 * (1 - Math.min(1, M["RCPT-RAIL"].u.Moved / 2760)); if (busy(M["RCPT-RAIL"])) for (const n of [1, 2, 3, 4]) units[`RC-${n}`].Level = clamp(cars + (n - 2.5) * 2 * (cars > 3 && cars < 97 ? 1 : 0), 0, 100); for (const n of [1, 2, 3, 4]) units[`RC-${n}`].Connected = busy(M["RCPT-RAIL"]);
  const tt = tankOf(M["RCPT-TRK"]), trk = 500 * BPH * s("P-351") * at("MOV-351") * at(inlet(tt)); give(["P-351"], trk / BPH); net[tt] += trk; meters("FE-351", trk); if (busy(M["RCPT-TRK"])) units["TRK-1"].Level = 100 * (1 - Math.min(1, M["RCPT-TRK"].u.Moved / M["RCPT-TRK"].u.Target)); units["TRK-1"].Ground = busy(M["RCPT-TRK"]);
  // ship loading
  const oil = ship === "ULSD", ids = oil ? ["P-602A", "P-602B"] : ["P-601A", "P-601B"], dockOpen = at(oil ? "MOV-602" : "MOV-601") * Math.min(1, avg(at("MOV-603"), at("MOV-604")) * 1.4), sf = take(ship, control("FIC-601", ship ? 6400 * both(...ids) * dockOpen : 0)); give(ids, sf / BPH); meters("FE-601", sf);
  units["PT-601"].PV = go(units["PT-601"].PV, sf > 50 ? 92 - sf / 260 + rnd(.8) : 18, .25); units["TT-601"].PV = go(units["TT-601"].PV, 66, .02) + rnd(.05); if (ship) { dock.Loaded = M["DLV-SHIP"].u.Moved; dock.Level = 6 + 90 * Math.min(1, dock.Loaded / Math.max(1, M["DLV-SHIP"].u.Target)); } dock.Draft = 9 + dock.Level * .17; dock.ArmA = dock.ArmB = busy(M["DLV-SHIP"]); dock.Wind = clamp(dock.Wind + rnd(.8), 4, 24); dock.Tide = 3 + 2.4 * Math.sin(Date.now() / 7.2e6); dock.Oxygen = clamp(dock.Oxygen + rnd(.1), 3, 6);
  dock.Vessel = busy(M["DLV-SHIP"]) ? "Vessel loading" : "Vessel changing over";
  // pipeline delivery
  const lg = lineGroup(), pf = take(lg, control("FIC-751", lg ? 6600 * Math.min(1, both("P-751A", "P-751B")) * at("MOV-753") : 0)); give(["P-751A", "P-751B"], pf / BPH); meters("FE-751", pf); units["PT-751"].PV = Math.max(pumps["P-751A"].u.SuctP, 0); units["PT-752"].PV = go(units["PT-752"].PV, pf > 50 ? 560 + rnd(4) : 320, .2); units["TT-751"].PV = go(units["TT-751"].PV, 67, .02) + rnd(.05);
  // truck rack
  let rate = 0; const used = { REG: 0, PREM: 0, ULSD: 0, ETH: 0 }, avail = { REG: Math.min(1, both("P-101A", "P-101B")), PREM: s("P-103"), ULSD: Math.min(1, both("P-201A", "P-201B")), ETH: s("P-305") };
  for (const l of Object.values(lanes)) {
    const u = l.u, [name, g, eth] = l.load; l.wait -= 1; let want = 0;
    if (u.State === 0 && l.wait <= 0 && u.Open && !esd.Active) { l.load = LOADS[(l.k = l.k + 1) % LOADS.length]; Object.assign(u, { State: 1, Truck: `Truck ${1000 + Math.floor(Math.random() * 8999)}`, Product: l.load[0], Loaded: 0 }); l.wait = 9; }
    else if (u.State === 1) { u.Ground = l.wait < 7; u.Overfill = l.wait < 5; u.Vapor = l.wait < 3; if (l.wait <= 0) u.State = 2; }
    else if (u.State === 2 || u.State === 4) { const left = u.Preset - u.Loaded; if (left <= 1) { u.State = 3; l.wait = 7; units.RACK.Trucks++; } else { want = u.Permit ? (u.Loaded < 200 || left < 250 ? 150 : 600) : 0; u.State = u.Permit ? 2 : 4; } }
    else if (u.State === 3 && l.wait <= 0) { Object.assign(u, { State: 0, Ground: false, Overfill: false, Vapor: false, Truck: "", Product: "", Loaded: 0 }); l.wait = 10 + Math.random() * 14; }
    u.Permit = u.Ground && u.Overfill && u.Vapor && !esd.Active && !u.Stop; u.Rate = Math.max(0, go(u.Rate, want * avail[g] * (eth ? .3 + .7 * avail.ETH : 1), .5) + (want ? rnd(5) : 0)); if (u.Rate < 3) u.Rate = 0;
    if (u.State !== 2 && u.State !== 4) u.Rate = 0; u.Loaded = Math.min(u.Preset, u.Loaded + u.Rate / 60 * fast); u.Level = u.State ? u.Loaded / Math.max(1, u.Preset) * 96 : 0; u.Valve = u.Rate / 6.4; u.OpenReg = u.Rate > 0 && g === "REG"; u.OpenPrem = u.Rate > 0 && g === "PREM"; u.OpenDiesel = u.Rate > 0 && g === "ULSD"; u.OpenEth = u.Rate > 0 && !!eth; u.Ethanol = eth && u.Rate ? 10 + rnd(.1) : 0; u.Additive = u.Rate ? 240 + rnd(6) : 0; used[g] += u.Rate * (1 - eth); used.ETH += u.Rate * eth; rate += u.Rate; units.RACK.Gallons += u.Rate / 60 * fast;
  }
  units.RACK.Rate = rate; for (const g of Object.keys(used)) take(g, used[g] * BPH); 
  const pic = loops["PIC-101"], hp = Math.min(1.3, both("P-101A", "P-101B")); pic.PV = Math.max(0, go(pic.PV, hp * (112 - used.REG / 110 - pic.OP * .5) + head("REG") * (1 - Math.min(1, hp)), .4) + (hp > .1 ? rnd(.5) : 0)); if (pic.Auto) pic.OP = hp > .1 ? clamp(pic.OP + (pic.PV - pic.SP) * .25, 0, 100) : go(pic.OP, 0, .3);
  give(["P-101A", "P-101B"], used.REG + (hp > .1 ? pic.OP * 6 : 0)); give(["P-103"], used.PREM); give(["P-201A", "P-201B"], used.ULSD); give(["P-305"], used.ETH); give(["P-501"], rate * .0024); give(["P-901"], 40); give(["P-905"], 210); give(["P-951"], 1500); give(["P-952"], 40); give(["P-961"], 75);
  units["LT-501"].PV = units["LT-501"].PV < 32 ? 90 : units["LT-501"].PV - rate * 1e-6 * fast;
  // what the pump instruments show
  for (const p of Object.values(pumps)) { const u = p.u, k = p.s, r = Math.min(1.3, p.q / p.gpm); u.Flow = p.q; u.Amps = u.Run ? (p.on < 2 ? p.amps * 1.4 : p.amps * (.48 + .5 * r) + rnd(p.amps * .012)) : 0; u.DischP = Math.max(0, u.SuctP + p.head * k * (1.12 - .22 * r * r)) + (u.Run ? rnd(.6) : 0); u.BearingT = go(u.BearingT, 78 + 66 * k, .02) + rnd(.1); u.Vib = k > .1 ? .09 + r * .05 + rnd(.012) : 0; }
  units["PT-103"].PV = pumps["P-103"].s > .1 ? pumps["P-103"].u.DischP : Math.max(0, head("PREM")); units["PT-201"].PV = Math.max(pumps["P-201A"].u.DischP * (pumps["P-201A"].s > .1), pumps["P-201B"].u.DischP * (pumps["P-201B"].s > .1), head("ULSD")); units["PT-305"].PV = pumps["P-305"].s > .1 ? pumps["P-305"].u.DischP : Math.max(0, head("ETH"));
  // vapor recovery: two carbon beds take turns
  if (++bedTime > 90) { bedTime = 0; for (const b of Object.values(beds)) b.Mode = b.Mode === 0 ? 1 : 0; } const vapor = (used.REG + used.PREM) / 1800 + (ship === "REG" ? .3 : 0);
  for (const b of Object.values(beds)) { const reg = b.Mode !== 0; if (reg) b.Mode = bedTime > 78 ? 2 : 1; b.Inlet = !reg; b.Vacuum = reg; b.Press = go(b.Press, !reg ? 29.4 : b.Mode === 2 ? 20 : pumps["P-901"].u.Run ? 2.6 : 26, .08) + rnd(.05); b.Temp = go(b.Temp, reg ? 76 : 80 + vapor * 28, .05) + rnd(.1); }
  units["PT-901"].PV = go(units["PT-901"].PV, 1.5 + vapor * 7, .2) + rnd(.1); units["AT-901"].PV = clamp(go(units["AT-901"].PV, pumps["P-901"].u.Run ? 1.6 + vapor * 3.2 + bedTime * .012 : 22, .08) + rnd(.08), 0, 40); units["C-901"].Level = clamp(units["C-901"].Level + rnd(.3) + (46 - units["C-901"].Level) * .05, 0, 100); units["C-901"].Temp = go(units["C-901"].Temp, 74 + vapor * 5, .03);
  // fire water, oily water, gas detection
  const fp = units["PT-951"]; fp.PV = clamp(fp.PV - .06 + pumps["P-952"].s * 1.2 + pumps["P-951"].s * 6, 60, 156); units["LT-951"].PV = clamp(units["LT-951"].PV + rnd(.01), 90, 98); units["LT-961"].PV = clamp(units["LT-961"].PV + .05 - pumps["P-961"].s * .9, 5, 100);
  for (let n = 1; n <= 6; n++) { const a = units[`AE-${n}`]; a.PV = clamp(go(a.PV, n === 3 ? gas : 0, .12) + rnd(.5), 0, 100); }
  // tanks
  for (const [id, [, , bbl, height]] of Object.entries(TANKS)) {
    const u = units[id]; gauge[id] = clamp(gauge[id] + net[id] * h / bbl, 0, height); u.Gauge = gauge[id]; u.Level = gauge[id] / height * 100; u.Volume = gauge[id] * bbl; u.Ullage = Math.max(0, height * .95 - gauge[id]) * bbl; u.Flow = net[id]; u.HH = u.Level > 95 || (u.HH && u.Level > 93); u.Temp = go(u.Temp, 68, .001) + rnd(.02);
  }
  if (units["TK-401"].Level > 80) gauge["TK-401"] = 6; // a truck takes the transmix away
  const rates = { "RCPT-PL": flow, "RCPT-RAIL": rail, "RCPT-TRK": trk, "DLV-SHIP": sf, "DLV-PL": pf };
  for (const m of Object.values(moves)) { const u = m.u; u.Rate = busy(m) ? rates[m.id] : 0; if (u.State === 2 || u.State === 3 || u.State === 5) u.Moved = Math.min(meta[`${m.id}.Moved`].hi, u.Moved + u.Rate * h); u.Done = Math.min(100, u.Target ? u.Moved / u.Target * 100 : 0); u.Left = u.Rate > 50 ? clamp((u.Target - u.Moved) / u.Rate, 0, 99) : 0; total[receives(m) ? "Received" : "Delivered"] += u.Rate * h; }
  total.Delivered += rate * BPH * h; total.Gasoline = ["TK-101", "TK-102", "TK-103"].reduce((n, t) => n + units[t].Volume, 0); total.Diesel = units["TK-201"].Volume + units["TK-202"].Volume;
}
const value = (id, p) => { const m = meta[`${id}.${p}`], v = units[id][p]; return m.type === "Double" ? Number(v.toFixed(m.d)) : m.type === "Int32" ? Math.round(v) : v; };
module.exports = { units, meta, step, command, value };
