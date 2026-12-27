// Calculated tags. A formula names other tags in braces: ({TK101.Level} + {TK102.Level}) / 2
// It is read by this small parser and never run as program code.
const FUNCTIONS = { min: Math.min, max: Math.max, abs: Math.abs, round: (x, d = 0) => { const k = 10 ** d; return Math.round(x * k) / k; }, sqrt: Math.sqrt, if: (c, a, b) => (c ? a : b) };
const LEVELS = [["or", "||"], ["and", "&&"], ["=", "<>", "<=", ">=", "<", ">"], ["+", "-"], ["*", "/", "%"]];
const DO = { or: (a, b) => !!(a || b), "||": (a, b) => !!(a || b), and: (a, b) => !!(a && b), "&&": (a, b) => !!(a && b), "=": (a, b) => a === b, "<>": (a, b) => a !== b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b, "<": (a, b) => a < b, ">": (a, b) => a > b, "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, "%": (a, b) => a % b };

function parse(text) {
  const tokens = []; let m; const re = /\s*(?:(\d+(?:\.\d+)?)|\{([^{}]+)\}|([a-z]+)|(<>|<=|>=|&&|\|\||[-+*/%()=<>,!]))/iy;
  text = String(text).trim();
  while (re.lastIndex < text.length) { const at = re.lastIndex; m = re.exec(text); if (!m) throw new Error(`The formula cannot be read near "${text.slice(at, at + 12)}".`); tokens.push(m[1] ? { n: Number(m[1]) } : m[2] ? { tag: m[2].trim() } : { op: (m[3] || m[4]).toLowerCase() }); }
  let i = 0, depth = 0; const tags = new Set(), peek = () => tokens[i]?.op;
  const need = op => { if (peek() !== op) throw new Error(`The formula is missing "${op}".`); i++; };
  function level(n) {
    if (n === LEVELS.length) return unary();
    let a = level(n + 1);
    while (LEVELS[n].includes(peek())) { const f = DO[tokens[i++].op], l = a, r = level(n + 1); a = get => f(l(get), r(get)); }
    return a;
  }
  function unary() {
    if (++depth > 200) throw new Error("The formula is too long.");
    try {
      if (peek() === "-") { i++; const a = unary(); return g => -a(g); }
      if (peek() === "!" || peek() === "not") { i++; const a = unary(); return g => !a(g); }
      const t = tokens[i++]; if (!t) throw new Error("The formula ends too early.");
      if (t.n !== undefined) return () => t.n;
      if (t.tag) { tags.add(t.tag.toLowerCase()); return g => g(t.tag.toLowerCase()); }
      if (t.op === "(") { const a = level(0); need(")"); return a; }
      if (t.op === "true" || t.op === "false") return () => t.op === "true";
      if (Object.hasOwn(FUNCTIONS, t.op)) { const f = FUNCTIONS[t.op], args = []; need("("); do args.push(level(0)); while (peek() === "," && ++i); need(")"); return g => f(...args.map(a => a(g))); }
      throw new Error(`"${t.op}" is not something a formula can use here.`);
    } finally { depth--; }
  }
  const run = level(0); if (i < tokens.length) throw new Error("The formula has something left over at the end.");
  return { tags: [...tags], run };
}
module.exports = { parse };
