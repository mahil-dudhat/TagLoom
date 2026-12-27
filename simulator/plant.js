// A small simulated plant behind a real OPC UA server. The gateway starts and stops it
// from the Sources page, so screens can be built and checked without a controller. It holds two sites:
// "Plant", two tanks with a transfer pump, and "Terminal", a whole products terminal (terminal.js).
const { OPCUAServer, Variant, VariantArrayType, DataType, StatusCodes, OPCUACertificateManager } = require("node-opcua");
const terminal = require("./terminal");
const path = require("path"), os = require("os");
const DATA = process.env.HMI_DATA || path.join(os.homedir(), ".tagloom");

let server;
const quit = async () => { setTimeout(() => process.exit(0), 1500); try { await server?.shutdown(200); } catch {} process.exit(0); };
process.on("disconnect", quit); // the gateway went away, so stop too
process.on("SIGINT", quit); process.on("SIGTERM", quit);

(async () => {
  const cm = new OPCUACertificateManager({ rootFolder: path.join(DATA, "simulator-pki"), automaticallyAcceptUnknownCertificate: true });
  await cm.initialize();
  server = new OPCUAServer({ port: Number(process.env.HMI_SIM_PORT || 48400), hostname: "127.0.0.1", host: "127.0.0.1", serverCertificateManager: cm, allowAnonymous: true,
    userManager: { isValidUser: (u, p) => u === "engineer" && p === "simulator" },
    buildInfo: { productName: "TagLoom simulated plant" } });
  await server.initialize();
  // Saved projects refer to this address, so it keeps its original name.
  const space = server.engine.addressSpace, ns = space.registerNamespace("urn:hmi-builder:simulated-plant");
  const plant = ns.addFolder("ObjectsFolder", { browseName: "Plant" });
  const s = {
    TK101: { Level: 62, Temp: 48 }, TK102: { Level: 35 },
    P101: { Run: true, Cmd: true, Speed: 0, Fault: false },
    FCV101: { Position: 45, Setpoint: 45 }, FT101: { Flow: 0 }, PT101: { Pressure: 1 },
    FCV102: { Position: 40, Setpoint: 40 }, H101: { On: true, TempSP: 60 }, V201: { Open: true, Cmd: true }
  };
  const analog = { "TK101.Level": ["%", 0, 100], "TK102.Level": ["%", 0, 100], "TK101.Temp": ["°C", 0, 120], "P101.Speed": ["rpm", 0, 1800], "FCV101.Position": ["%", 0, 100], "FCV101.Setpoint": ["%", 0, 100], "FCV102.Position": ["%", 0, 100], "FCV102.Setpoint": ["%", 0, 100], "FT101.Flow": ["m³/h", 0, 60], "PT101.Pressure": ["bar", 0, 10], "H101.TempSP": ["°C", 20, 90] };
  const writable = new Set(["P101.Cmd", "FCV101.Setpoint", "FCV102.Setpoint", "H101.TempSP", "V201.Cmd", "P101.Fault"]);
  for (const [dev, points] of Object.entries(s)) {
    const obj = ns.addObject({ organizedBy: plant, browseName: dev, ...(dev === "TK101" && { eventSourceOf: space.rootFolder.objects.server }) });
    for (const [p, init] of Object.entries(points)) {
      const id = `${dev}.${p}`, bool = typeof init === "boolean", w = writable.has(id), dataType = bool ? "Boolean" : "Double";
      const o = { componentOf: obj, browseName: p, nodeId: `s=${id}`, dataType, minimumSamplingInterval: 100, accessLevel: w ? "CurrentRead | CurrentWrite" : "CurrentRead", userAccessLevel: w ? "CurrentRead | CurrentWrite" : "CurrentRead",
        value: { get: () => new Variant({ dataType: DataType[dataType], value: points[p] }), ...(w && { set: v => { points[p] = v.value; return StatusCodes.Good; } }) } };
      if (analog[id]) { const [u, low, high] = analog[id]; ns.addAnalogDataItem({ ...o, engineeringUnitsRange: { low, high }, engineeringUnits: { namespaceUri: "http://www.opcfoundation.org/UA/units/un/cefact", unitId: -1, displayName: { text: u }, description: { text: u } } }); }
      else ns.addVariable(o);
    }
  }
  // An alarm that the plant raises itself, for trying "Show this server's own alarms".
  space.installAlarmsAndConditionsService();
  const tank = plant.getFolderElementByName("TK101");
  ns.instantiateExclusiveLimitAlarm("ExclusiveLimitAlarmType", { browseName: "TankLevelHigh", conditionSource: tank, conditionName: "Tank 101 level high", inputNode: tank.getComponentByName("Level"), highHighLimit: 95, highLimit: 85, lowLimit: 10, lowLowLimit: 5 });

  // One of each remaining data type, so every kind of value can be tried.
  const mix = { Mode: 2, Batch: "B-0417", Clean: new Date("2026-12-24T06:10:00Z"), Zones: [57.9, 58.1, 58.4, 58], Total: 90071992, Starts: 412, Word: 0b1011, Raw: 13107 };
  const t = ns.addObject({ organizedBy: plant, browseName: "DataTypes" });
  const add = (browseName, dataType, get, extra = {}) => ns.addVariable({ componentOf: t, browseName, nodeId: `s=DataTypes.${browseName}`, dataType, minimumSamplingInterval: 100, accessLevel: "CurrentRead", userAccessLevel: "CurrentRead", value: { get: () => new Variant({ dataType: DataType[dataType], ...get() }) }, ...extra });
  ns.addMultiStateDiscrete({ componentOf: t, browseName: "Mode", nodeId: "s=DataTypes.Mode", enumStrings: ["Off", "Manual", "Auto"], value: 2 });
  add("BatchID", "String", () => ({ value: mix.Batch }));
  add("LastClean", "DateTime", () => ({ value: mix.Clean }));
  add("ZoneTemps", "Float", () => ({ arrayType: VariantArrayType.Array, value: new Float32Array(mix.Zones) }), { valueRank: 1, arrayDimensions: [4] });
  add("TotalLitres", "UInt64", () => ({ arrayType: VariantArrayType.Scalar, value: [0, mix.Total >>> 0] }));
  add("PumpStarts", "Int32", () => ({ value: mix.Starts }));
  add("StatusWord", "UInt16", () => ({ value: mix.Word }));
  add("RawInput", "Int16", () => ({ value: mix.Raw }));
  add("Message", "LocalizedText", () => ({ value: { locale: "en", text: "Transfer in progress" } }));
  setInterval(() => { mix.Total += 7; mix.Raw = 13107 + Math.round((Math.random() - .5) * 80); mix.Zones = mix.Zones.map(z => +(z + (Math.random() - .5) * .1).toFixed(2)); }, 500);
  const go = (a, b, k) => a + (b - a) * k, noise = n => (Math.random() - .5) * n, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  setInterval(() => {
    const { TK101: a, TK102: b, P101: p, FCV101: v, FT101: f, PT101: pt, H101: h, V201: o, FCV102: inlet } = s;
    p.Run = p.Cmd && !p.Fault;
    p.Speed = clamp(go(p.Speed, p.Run ? 1480 + noise(16) : 0, .2), 0, 1800); if (p.Speed < 1) p.Speed = 0;
    v.Position = go(v.Position, v.Setpoint, .15); inlet.Position = go(inlet.Position, inlet.Setpoint, .15);
    const run = p.Speed / 1480;
    f.Flow = a.Level > 1 ? Math.max(0, 52 * run * (v.Position / 100) + (run > .05 ? noise(.8) : 0)) : 0;
    pt.Pressure = Math.max(0, run * (6.4 - 3 * v.Position / 100) + (run > .05 ? noise(.08) : 0));
    a.Level = clamp(a.Level + inlet.Position * .003 - f.Flow * .005, 0, 100);
    o.Open = o.Cmd;
    b.Level = clamp(b.Level + f.Flow * .005 - (o.Open ? b.Level * .0032 : 0), 0, 100);
    h.On = h.On ? a.Temp < h.TempSP + .5 : a.Temp < h.TempSP - .5;
    a.Temp = go(a.Temp, h.On ? 95 : 20, .004) + noise(.05);
  }, 500);
  // The products terminal: one object for each piece of equipment.
  const site = ns.addFolder("ObjectsFolder", { browseName: "Terminal" }), made = {};
  for (const [key, m] of Object.entries(terminal.meta)) {
    const [dev, p] = key.split("."), obj = made[dev] ||= ns.addObject({ organizedBy: site, browseName: dev }), access = m.write ? "CurrentRead | CurrentWrite" : "CurrentRead";
    ns.addVariable({ componentOf: obj, browseName: p, nodeId: `s=${key}`, dataType: m.type, minimumSamplingInterval: 500, accessLevel: access, userAccessLevel: access,
      value: { get: () => new Variant({ dataType: DataType[m.type], value: terminal.value(dev, p) }), ...(m.write && { set: v => terminal.command(dev, p, v.value) === false ? StatusCodes.BadInvalidState : StatusCodes.Good }) } });
  }
  terminal.step(); setInterval(terminal.step, 1000);
  await server.start();
  console.log("Simulated plant: opc.tcp://127.0.0.1:" + (process.env.HMI_SIM_PORT || 48400));
})();
