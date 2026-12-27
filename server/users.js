// People and security levels. Levels are cumulative: each one can do everything below it.
const crypto = require("crypto"), { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);
const LEVELS = ["operator", "supervisor", "engineer", "manager"];
const rank = l => LEVELS.indexOf(l);
const HOURS = 12;

module.exports = function createUsers({ load, save }) {
  let users = load("users.json", []);
  const sessions = new Map(), failures = new Map();
  const persist = () => save("users.json", users);
  const hash = async (pw, salt) => (await scrypt(pw, salt, 32)).toString("hex");
  const pub = u => ({ name: u.name, level: u.level });
  const find = n => users.find(u => u.name.toLowerCase() === String(n).trim().toLowerCase());
  const checkPw = pw => { if (typeof pw !== "string" || pw.length < 10) throw new Error("Use a password of at least 10 characters."); if (pw.length > 200) throw new Error("That password is too long."); };
  const endSessions = name => { for (const [t, s] of sessions) if (s.name === name) sessions.delete(t); };

  async function create(name, level, pw) {
    name = String(name || "").trim();
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u.test(name)) throw new Error("Enter a name using letters, numbers and spaces.");
    if (rank(level) < 0) throw new Error("Choose a security level.");
    checkPw(pw);
    const salt = crypto.randomBytes(16).toString("hex"), h = await hash(pw, salt);
    if (find(name)) throw new Error(`There is already someone called ${name}.`);
    users.push({ name, level, salt, hash: h }); persist();
  }
  return {
    LEVELS, rank,
    empty: () => users.length === 0,
    list: () => users.map(pub),
    create,
    async signIn(name, pw, addr) {
      const key = `${addr}|${String(name).toLowerCase()}`, f = failures.get(key);
      if (f && f.until > Date.now()) throw Object.assign(new Error("Too many tries. Wait a minute and try again."), { code: 429 });
      const u = find(name);
      // Always do the hash, so timing does not reveal which names exist.
      const h = await hash(String(pw || "").slice(0, 200), u ? u.salt : "none");
      if (!u || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(u.hash))) {
        const n = (f && f.until === 0 ? f.n : 0) + 1;
        if (failures.size > 5000) failures.clear();
        failures.set(key, { n, until: n >= 5 ? Date.now() + 60000 : 0 });
        throw Object.assign(new Error("That name and password do not match."), { code: 401 });
      }
      failures.delete(key);
      const token = crypto.randomBytes(24).toString("hex");
      sessions.set(token, { name: u.name, until: Date.now() + HOURS * 3600e3 });
      return { token, user: pub(u) };
    },
    signOut: t => sessions.delete(t),
    // The level is looked up every time, so a change applies at once.
    who(token) {
      const s = sessions.get(token); if (!s) return null;
      if (s.until < Date.now()) { sessions.delete(token); return null; }
      const u = find(s.name); return u ? pub(u) : null;
    },
    async change(name, { level, password }) {
      const u = find(name); if (!u) throw new Error("That person does not exist.");
      if (level !== undefined) {
        if (rank(level) < 0) throw new Error("Choose a security level.");
        if (u.level === "manager" && level !== "manager" && users.filter(x => x.level === "manager").length === 1) throw new Error("There must always be at least one manager.");
      }
      if (password !== undefined) { checkPw(password); const salt = crypto.randomBytes(16).toString("hex"); u.hash = await hash(password, salt); u.salt = salt; endSessions(u.name); }
      if (level !== undefined) u.level = level;
      persist();
    },
    remove(name) {
      const u = find(name); if (!u) throw new Error("That person does not exist.");
      if (u.level === "manager" && users.filter(x => x.level === "manager").length === 1) throw new Error("There must always be at least one manager.");
      users = users.filter(x => x !== u); endSessions(u.name); persist();
    }
  };
};
