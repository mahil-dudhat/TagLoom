// One OPC UA connection: connect, reconnect, browse, subscribe, write.
// Nothing in here is vendor specific. Everything is plain OPC UA services.
const {
  OPCUAClient, MessageSecurityMode, SecurityPolicy, UserTokenType, AttributeIds,
  TimestampsToReturn, ClientMonitoredItemGroup, DataType, VariantArrayType, installAlarmMonitoring,
  coerceNodeId, BrowseDirection,
} = require("node-opcua");
const { EventEmitter } = require("events");

// The name in the gateway's certificate. OPC UA servers compare the two, so they must stay the same.
const identity = { name: "TagLoom Gateway" };
const RETRY_MIN = 2000, RETRY_MAX = 30000, REPAIR_EVERY = 30000;

function toPlain(variant) {
  if (!variant || variant.value === null || variant.value === undefined) return null;
  const one = (v) => {
    if (v === null || v === undefined) return null;
    switch (variant.dataType) {
      case DataType.Int64: { // [high, low] pairs
        if (!Array.isArray(v)) return Number(v);
        return Number(BigInt.asIntN(64, (BigInt(v[0] >>> 0) << 32n) | BigInt(v[1] >>> 0)));
      }
      case DataType.UInt64:
        if (!Array.isArray(v)) return Number(v);
        return Number((BigInt(v[0] >>> 0) << 32n) | BigInt(v[1] >>> 0));
      case DataType.LocalizedText: return v.text ?? "";
      case DataType.DateTime: return v instanceof Date ? v.toISOString() : String(v);
      case DataType.Boolean: case DataType.String: return v;
      case DataType.Float: return Number.isFinite(v) ? Number(v.toPrecision(7)) : null; // drop 32-bit rounding noise
      case DataType.SByte: case DataType.Byte: case DataType.Int16: case DataType.UInt16:
      case DataType.Int32: case DataType.UInt32: case DataType.Double:
        return Number.isFinite(v) ? v : null;
      default: return String(v);
    }
  };
  if (variant.arrayType !== VariantArrayType.Scalar) {
    return Array.from(variant.value).slice(0, 32).map(one).join(", ");
  }
  return one(variant.value);
}

function quality(statusCode) {
  if (statusCode.isGood()) return "good";
  return ((statusCode.value >>> 30) & 3) === 1 ? "uncertain" : "bad";
}

const INT_RANGE = {
  [DataType.SByte]: [-128, 127], [DataType.Byte]: [0, 255],
  [DataType.Int16]: [-32768, 32767], [DataType.UInt16]: [0, 65535],
  [DataType.Int32]: [-2147483648, 2147483647], [DataType.UInt32]: [0, 4294967295]
};

function coerceForWrite(dataType, raw) {
  if (dataType === DataType.Boolean) {
    if (raw === true || raw === 1 || raw === "true" || raw === "1") return true;
    if (raw === false || raw === 0 || raw === "false" || raw === "0") return false;
    throw new Error("This tag only accepts on or off.");
  }
  if (dataType === DataType.String) return String(raw);
  if (raw === "" || raw === null || typeof raw === "boolean") throw new Error("Enter a number.");
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error("Enter a number.");
  if (dataType === DataType.Float || dataType === DataType.Double) return n;
  if (dataType === DataType.Int64 || dataType === DataType.UInt64) {
    if (!Number.isSafeInteger(n) || (dataType === DataType.UInt64 && n < 0)) throw new Error("Enter a whole number in range.");
    const b = BigInt.asUintN(64, BigInt(n));
    return [Number(b >> 32n), Number(b & 0xffffffffn)];
  }
  const range = INT_RANGE[dataType];
  if (!range) throw new Error(`Writing ${DataType[dataType]} values is not supported.`);
  if (!Number.isInteger(n) || n < range[0] || n > range[1]) throw new Error(`Enter a whole number from ${range[0]} to ${range[1]}.`);
  return n;
}

function explain(err) {
  const m = String((err && err.message) || err);
  if (/ECONNREFUSED/.test(m)) return "Nothing is listening at that address and port.";
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return "That host name could not be found.";
  if (/ETIMEDOUT|EHOSTUNREACH|timeout/i.test(m)) return "The server did not answer. Check the address and any firewall.";
  if (/BadUserAccessDenied|BadIdentityTokenRejected|BadIdentityTokenInvalid/.test(m)) return "The server rejected the user name or password.";
  if (/BadCertificate|certificate.*(trust|unknown|reject)/i.test(m)) return "Certificate not trusted. Trust the server's certificate here, and trust this gateway's certificate on the OPC UA server.";
  if (/BadSecurityChecksFailed|premature|socket has been disconnected|BadSecurityPolicyRejected/i.test(m)) return "The server refused the secure channel. It probably needs to trust this gateway's certificate first.";
  if (/Cannot find.*endpoint|no endpoint|endpoint.*not/i.test(m)) return "The server does not offer that security mode and policy. Use Check server to see what it offers.";
  return m.split("\n")[0].slice(0, 240);
}

class Connection extends EventEmitter {
  constructor(config, secret, certificateManager) {
    super();
    this.config = config; this.secret = secret; this.cm = certificateManager;
    this.status = "connecting"; this.error = null;
    this.wanted = new Map();   // key -> {nodeId, nsUri}
    this.active = new Set();   // keys monitored in the current subscription
    this.failed = new Set();
    this.generation = 0; this.retry = RETRY_MIN; this.stopped = false;
    this.repairTimer = setInterval(() => this.repair(), REPAIR_EVERY);
  }

  setStatus(s, error = null) {
    this.status = s; this.error = error;
    this.emit("status", { id: this.config.id, status: s, error });
  }

  async start() {
    if (this.stopped) return;
    const gen = ++this.generation;
    this.setStatus("connecting", this.error);
    const c = this.config;
    const client = OPCUAClient.create({
      applicationName: identity.name,
      clientCertificateManager: this.cm,
      endpointMustExist: false,
      securityMode: MessageSecurityMode[c.securityMode] ?? MessageSecurityMode.None,
      securityPolicy: SecurityPolicy[c.securityPolicy] ?? SecurityPolicy.None,
      connectionStrategy: { maxRetry: 0, initialDelay: 500, maxDelay: 1000 },
      requestedSessionTimeout: 60000,
      keepSessionAlive: true,
      transportTimeout: 15000
    });
    this.client = client;
    const lost = (why) => { if (gen === this.generation) this.drop(why); };
    client.on("connection_lost", () => lost("Connection lost."));
    client.on("close", () => lost("Connection closed."));
    try {
      await client.connect(c.endpointUrl);
      const identity = c.userName
        ? { type: UserTokenType.UserName, userName: c.userName, password: this.secret || "" }
        : { type: UserTokenType.Anonymous };
      const session = await client.createSession(identity);
      if (gen !== this.generation) { client.disconnect().catch(() => {}); return; }
      session.on("session_closed", () => lost("The server closed the session."));
      session.on("keepalive_failure", () => lost("The server stopped answering."));
      this.session = session;
      this.namespaces = await session.readNamespaceArray();
      this.subscription = await session.createSubscription2({
        requestedPublishingInterval: c.publishingInterval || 500,
        requestedLifetimeCount: 600, requestedMaxKeepAliveCount: 10,
        maxNotificationsPerPublish: 0, publishingEnabled: true, priority: 10
      });
      this.subscription.on("terminated", () => lost("The server ended the subscription."));
      if (gen !== this.generation) return;
      this.retry = RETRY_MIN; this.active.clear(); this.failed.clear();
      this.setStatus("connected");
      await this.sync();
      if (c.alarms) this.watchAlarms(session, gen).catch(e => console.error(`Alarms from ${c.name}: ${explain(e)}`));
    } catch (e) { lost(explain(e)); }
  }

  // Alarms the server raises itself (OPC UA Alarms and Conditions).
  async watchAlarms(session, gen) {
    const list = await installAlarmMonitoring(session); this.conditions = new Map();
    const seen = a => {
      if (gen !== this.generation) return; const f = n => { const v = n.split(".").reduce((o, k) => o?.[k], a.fields)?.value; return v?.text ?? v; }, key = a.conditionId.toString();
      const on = f("activeState.id") === true, acked = f("ackedState.id") !== false, keep = f("retain") !== false && (on || !acked); this.conditions.set(key, a);
      const severity = Number(f("severity")) || 0, name = f("conditionName"), from = String(f("sourceName") || "").replace(/^\d+:/, ""), text = f("message");
      this.emit("condition", key, keep ? { message: name || text || "Alarm", detail: [from, name && text].filter(Boolean).join(": "), priority: severity >= 700 ? 1 : severity >= 400 ? 2 : 3, at: new Date(f("time") || Date.now()).getTime(), state: on ? (acked ? "acked" : "new") : "gone", active: on, sound: true } : null);
    };
    list.on("newAlarm", seen); list.on("alarmChanged", seen); list.on("alarmDeleted", a => gen === this.generation && this.emit("condition", a.conditionId.toString(), null)); for (const a of list.alarms()) seen(a);
  }
  async acknowledge(key, who) {
    const a = this.conditions?.get(key); if (!a) throw new Error("The control system no longer lists that alarm.");
    const code = await a.acknowledge(this.need(), `Acknowledged by ${who}`); if (code && !code.isGood()) throw new Error(`The control system refused (${code.name}).`);
  }

  // Tear everything down and reconnect from scratch, so that after an outage every
  // value is delivered again and nothing on screen can be left over from before it.
  drop(why) {
    this.generation++;
    const old = this.client;
    this.client = this.session = this.subscription = null;
    this.active.clear(); this.failed.clear();
    if (old) old.disconnect().catch(() => {});
    if (this.stopped) return;
    this.setStatus("error", why);
    this.emit("allbad");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.start(), this.retry);
    this.retry = Math.min(this.retry * 2, RETRY_MAX);
  }

  async stop() {
    this.stopped = true; this.generation++;
    clearTimeout(this.timer); clearInterval(this.repairTimer);
    const c = this.client; this.client = this.session = this.subscription = null;
    if (c) await Promise.race([c.disconnect().catch(() => {}), new Promise(r => setTimeout(r, 2000))]);
  }

  // Namespace indexes can move when a server is reconfigured, URIs do not.
  resolve({ nodeId, nsUri }) {
    if (nsUri && this.namespaces) {
      const i = this.namespaces.indexOf(nsUri);
      if (i < 0) throw new Error("The server no longer has the namespace this tag was mapped to.");
      nodeId = nodeId.replace(/^ns=\d+;/, `ns=${i};`);
    }
    return coerceNodeId(nodeId);
  }

  want(map) { this.wanted = map; return this.sync(); }

  sync() { // serialised, so two quick edits cannot subscribe the same tag twice
    this.syncing = (this.syncing || Promise.resolve()).then(() => this._sync()).catch(e => console.error("subscribe:", explain(e)));
    return this.syncing;
  }

  async _sync() {
    if (!this.subscription) return;
    const gen = this.generation;
    const add = [];
    for (const [key, ref] of this.wanted) {
      if (this.active.has(key) || this.failed.has(key)) continue;
      try { add.push({ key, nodeId: this.resolve(ref) }); }
      catch (e) { this.failed.add(key); this.emit("value", key, { v: null, q: "bad", t: Date.now(), e: e.message }); }
    }
    for (let i = 0; i < add.length; i += 500) {
      const part = add.slice(i, i + 500);
      if (!this.subscription || gen !== this.generation) return;
      const group = ClientMonitoredItemGroup.create(
        this.subscription,
        part.map(p => ({ nodeId: p.nodeId, attributeId: AttributeIds.Value })),
        { samplingInterval: this.config.publishingInterval || 500, discardOldest: true, queueSize: 1 },
        TimestampsToReturn.Both);
      part.forEach(p => this.active.add(p.key));
      group.on("changed", (item, dv, index) => {
        if (gen !== this.generation) return;
        const st = dv.sourceTimestamp || dv.serverTimestamp;
        this.emit("value", part[index].key, {
          v: toPlain(dv.value), q: quality(dv.statusCode), t: st ? st.getTime() : Date.now(),
          e: dv.statusCode.isGood() ? undefined : dv.statusCode.name
        });
      });
      await new Promise(res => { group.on("initialized", res); group.on("err", res); setTimeout(res, 10000); });
      if (gen !== this.generation) return;
      group.monitoredItems.forEach((m, k) => {
        if (m.statusCode && !m.statusCode.isGood()) {
          this.active.delete(part[k].key); this.failed.add(part[k].key);
          this.emit("value", part[k].key, { v: null, q: "bad", t: Date.now(), e: m.statusCode.name });
        }
      });
    }
  }

  // Tags that failed (for example during a controller download) are retried.
  repair() { if (this.failed.size && this.subscription) { this.failed.clear(); this.sync(); } }

  need() { if (!this.session) throw new Error("This source is not connected."); return this.session; }

  async browse(nodeId) {
    const s = this.need();
    let r = await s.browse({
      nodeId: nodeId || "RootFolder", browseDirection: BrowseDirection.Forward,
      referenceTypeId: "HierarchicalReferences", includeSubtypes: true, nodeClassMask: 3, resultMask: 63
    });
    if (!r.statusCode.isGood()) throw new Error(`The server refused to list this folder (${r.statusCode.name}).`);
    const refs = [...(r.references || [])];
    while (r.continuationPoint && r.continuationPoint.length && refs.length < 20000) {
      r = await s.browseNext(r.continuationPoint, false);
      refs.push(...(r.references || []));
    }
    const seen = new Set(), out = [];
    for (const ref of refs) {
      const id = ref.nodeId.toString();
      if (seen.has(id)) continue; seen.add(id);
      out.push({
        nodeId: id, nsUri: ref.nodeId.namespace ? this.namespaces[ref.nodeId.namespace] : undefined,
        name: ref.displayName.text || ref.browseName.name, browseName: ref.browseName.name,
        kind: ref.nodeClass === 2 ? "variable" : "folder"
      });
    }
    const vars = out.filter(o => o.kind === "variable");
    for (let i = 0; i < vars.length; i += 100) {
      const part = vars.slice(i, i + 100);
      const dvs = await s.read(part.flatMap(v => [
        { nodeId: v.nodeId, attributeId: AttributeIds.Value },
        { nodeId: v.nodeId, attributeId: AttributeIds.DataType },
        { nodeId: v.nodeId, attributeId: AttributeIds.UserAccessLevel }]));
      part.forEach((v, k) => {
        const [val, dt, al] = dvs.slice(k * 3, k * 3 + 3);
        const id = dt.value?.value;
        v.dataType = val.value && val.value.dataType ? DataType[val.value.dataType]
          : (id && id.namespace === 0 && DataType[id.value]) || "Unknown";
        v.writable = !!(al.value && (al.value.value & 2));
        v.value = toPlain(val.value);
        v.array = !!val.value && val.value.arrayType !== VariantArrayType.Scalar;
      });
    }
    return out;
  }

  // Values for the points on screen while someone browses.
  async readNow(nodes) {
    if (!nodes.length) return {};
    const dvs = await this.need().read(nodes.map(nodeId => ({ nodeId, attributeId: AttributeIds.Value })));
    return Object.fromEntries(nodes.map((n, i) => [n, { v: toPlain(dvs[i].value), q: quality(dvs[i].statusCode) }]));
  }

  async typeOf(nodeId) {
    const { value } = await this.need().read({ nodeId, attributeId: AttributeIds.Value });
    return { dataType: value?.dataType ? DataType[value.dataType] + (value.arrayType !== VariantArrayType.Scalar ? " list" : "") : "Unknown" };
  }

  // Unit, range and state names, for servers that publish them.
  async meta(nodeId) {
    const s = this.need(), out = {};
    const props = async id => {
      const r = await s.browse({ nodeId: id, browseDirection: BrowseDirection.Forward, referenceTypeId: "HasProperty", includeSubtypes: true, nodeClassMask: 2, resultMask: 63 });
      const refs = (r.references || []).filter(x => ["EURange", "EngineeringUnits", "EnumStrings", "EnumValues", "TrueState", "FalseState"].includes(x.browseName.name));
      if (!refs.length) return {};
      const dvs = await s.read(refs.map(x => ({ nodeId: x.nodeId, attributeId: AttributeIds.Value })));
      return Object.fromEntries(refs.map((x, i) => [x.browseName.name, dvs[i].value?.value]));
    };
    const p = await props(nodeId);
    if (p.EURange && p.EURange.high > p.EURange.low) { out.min = p.EURange.low; out.max = p.EURange.high; }
    if (p.EngineeringUnits?.displayName?.text) out.unit = p.EngineeringUnits.displayName.text;
    let e = p;
    if (!p.EnumStrings && !p.EnumValues) { // an enumeration keeps its names on its data type
      const dt = (await s.read({ nodeId, attributeId: AttributeIds.DataType })).value?.value;
      if (dt && !(dt.namespace === 0 && dt.value <= 25)) e = { ...p, ...(await props(dt)) };
    }
    if (e.EnumValues) out.states = Array.from(e.EnumValues).map(x => ({ value: Number(Array.isArray(x.value) ? x.value[1] : x.value), name: x.displayName?.text || "" }));
    else if (e.EnumStrings) out.states = Array.from(e.EnumStrings).map((x, value) => ({ value, name: x.text || "" }));
    else if (p.TrueState && p.FalseState) out.states = [{ value: 0, name: p.FalseState.text || "" }, { value: 1, name: p.TrueState.text || "" }];
    return out;
  }

  // Walk the address space for name matching. Bounded so a huge DCS cannot stall it.
  async crawl(limit = 5000) {
    const s = this.need(), vars = [], seen = new Set();
    let level = [{ id: "ObjectsFolder", path: [] }], depth = 0;
    while (level.length && depth++ < 10 && vars.length < limit) {
      const next = [];
      for (let i = 0; i < level.length && vars.length < limit; i += 50) {
        const part = level.slice(i, i + 50);
        const res = await s.browse(part.map(p => ({ nodeId: p.id, browseDirection: BrowseDirection.Forward, referenceTypeId: "HierarchicalReferences", includeSubtypes: true, nodeClassMask: 3, resultMask: 63 })));
        for (let k = 0; k < res.length; k++) {
          let r = res[k]; const refs = [...(r.references || [])];
          while (r.continuationPoint && r.continuationPoint.length) { r = await s.browseNext(r.continuationPoint, false); refs.push(...(r.references || [])); }
          for (const ref of refs) {
            const id = ref.nodeId.toString();
            if (seen.has(id) || ref.nodeId.namespace === 0) continue; seen.add(id);
            const path = [...part[k].path, ref.browseName.name];
            if (ref.nodeClass === 2) vars.push({ nodeId: id, nsUri: this.namespaces[ref.nodeId.namespace], path });
            next.push({ id, path });
          }
        }
      }
      level = next;
    }
    return vars;
  }

  async write(ref, raw) {
    const s = this.need(), nodeId = this.resolve(ref);
    const cur = await s.read({ nodeId, attributeId: AttributeIds.Value });
    if (!cur.value || !cur.value.dataType) throw new Error("The server did not say what type this tag is, so nothing was written.");
    if (cur.value.arrayType !== VariantArrayType.Scalar) throw new Error("Writing to array tags is not supported.");
    const dataType = cur.value.dataType, value = coerceForWrite(dataType, raw);
    // Value only, no timestamps: many controllers reject writes that carry them.
    const code = await s.write({ nodeId, attributeId: AttributeIds.Value, value: { value: { dataType, arrayType: VariantArrayType.Scalar, value } } });
    if (!code.isGood()) throw new Error(`The controller refused the write (${code.name}).`);
    return { before: toPlain(cur.value) };
  }
}

async function discover(endpointUrl, cm) {
  const client = OPCUAClient.create({ applicationName: identity.name, clientCertificateManager: cm, endpointMustExist: false, connectionStrategy: { maxRetry: 0 }, transportTimeout: 8000 });
  try {
    await client.connect(endpointUrl);
    const eps = await client.getEndpoints();
    const cert = eps.find(e => e.serverCertificate && e.serverCertificate.length)?.serverCertificate;
    return {
      server: eps[0]?.server?.applicationName?.text || "",
      options: eps.map(e => ({
        securityMode: MessageSecurityMode[e.securityMode],
        securityPolicy: String(e.securityPolicyUri).split("#")[1],
        logins: [...new Set((e.userIdentityTokens || []).map(t => UserTokenType[t.tokenType]))]
      })),
      certificate: cert
    };
  } catch (e) { throw new Error(explain(e)); }
  finally { client.disconnect().catch(() => {}); }
}

module.exports = { identity, Connection, discover, coerceForWrite, toPlain, explain };
