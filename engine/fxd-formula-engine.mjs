// fxd-formula-engine.mjs
// A dependency-graph formula engine for FXD data-model tables.
//
// Scope (FXD-Core):
//   - Cell references in A1 style (A1, B2, $A$1) and range refs (A1:B3).
//   - Operators: + - * / ^  unary minus, parentheses.
//   - Comparison: = <> < <= > >=  (return 1/0).
//   - Functions: SUM, AVG, COUNT, MIN, MAX, ROUND, ABS, IF.
//   - Literals: numbers, "strings", TRUE/FALSE.
//   - String concatenation with &.
//
// The engine builds a dependency graph across all formula cells, performs a
// topological sort (Kahn's algorithm), detects cycles, and evaluates in order.
// Cells involved in a cycle resolve to a #CYCLE error; cells referencing an
// error propagate #ERROR. Evaluation never throws on bad user input.

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------
export const ERR = {
  CYCLE: "#CYCLE!",
  REF: "#REF!",
  VALUE: "#VALUE!",
  DIV0: "#DIV/0!",
  NAME: "#NAME?",
  PARSE: "#ERROR!",
};
const ERROR_SET = new Set(Object.values(ERR));
const isError = (v) => typeof v === "string" && ERROR_SET.has(v);

// ---------------------------------------------------------------------------
// A1 address helpers
// ---------------------------------------------------------------------------
// Column letters <-> 0-based index. A=0, Z=25, AA=26, ...
export function colToIndex(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export function indexToCol(idx) {
  let s = "", n = idx + 1;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
const A1_RE = /^\$?([A-Z]+)\$?([0-9]+)$/;
export function parseAddr(a) {
  const m = A1_RE.exec(a);
  if (!m) return null;
  return { col: colToIndex(m[1]), row: parseInt(m[2], 10) - 1 };
}
export function makeAddr(col, row) { return indexToCol(col) + (row + 1); }

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------
const TT = { NUM:"NUM", STR:"STR", REF:"REF", RANGE:"RANGE", FUNC:"FUNC", BOOL:"BOOL",
  OP:"OP", LP:"LP", RP:"RP", COMMA:"COMMA", EOF:"EOF" };

function tokenize(src) {
  const s = src;
  let i = 0;
  const toks = [];
  const peek = () => s[i];
  while (i < s.length) {
    const c = s[i];
    if (c === " " || c === "\t") { i++; continue; }
    if (c >= "0" && c <= "9" || (c === "." && s[i+1] >= "0" && s[i+1] <= "9")) {
      let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++;
      // scientific notation
      if (s[j] === "e" || s[j] === "E") { j++; if (s[j] === "+" || s[j] === "-") j++; while (j < s.length && /[0-9]/.test(s[j])) j++; }
      toks.push({ t: TT.NUM, v: parseFloat(s.slice(i, j)) }); i = j; continue;
    }
    if (c === '"') {
      let j = i + 1, str = "";
      while (j < s.length && s[j] !== '"') { if (s[j] === "\\" && s[j+1] === '"') { str += '"'; j += 2; } else { str += s[j++]; } }
      j++; toks.push({ t: TT.STR, v: str }); i = j; continue;
    }
    // Absolute/relative cell ref possibly starting with $, e.g. $A$1, A1, $B2.
    // Detect a ref token explicitly so leading $ is handled.
    if (c === "$" || /[A-Za-z_]/.test(c)) {
      // Try to match a ref (with optional $) or a range first.
      const refMatch = /^\$?[A-Za-z]+\$?[0-9]+/.exec(s.slice(i));
      if (refMatch) {
        const first = refMatch[0];
        let k = i + first.length;
        // range?
        if (s[k] === ":") {
          const rest = /^\$?[A-Za-z]+\$?[0-9]+/.exec(s.slice(k + 1));
          if (rest) {
            toks.push({ t: TT.RANGE, v: [first.toUpperCase(), rest[0].toUpperCase()] });
            i = k + 1 + rest[0].length; continue;
          }
        }
        // a function name never starts with $ and is followed by '(' — refs are not
        toks.push({ t: TT.REF, v: first.toUpperCase() });
        i = k; continue;
      }
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i; while (j < s.length && /[A-Za-z0-9_$.]/.test(s[j])) j++;
      let word = s.slice(i, j); i = j;
      const upper = word.toUpperCase();
      // function call?  (next non-space is "(")
      let k = i; while (s[k] === " ") k++;
      if (s[k] === "(") { toks.push({ t: TT.FUNC, v: upper }); continue; }
      if (upper === "TRUE") { toks.push({ t: TT.BOOL, v: true }); continue; }
      if (upper === "FALSE") { toks.push({ t: TT.BOOL, v: false }); continue; }
      // range?  REF:REF
      const refUpper = word.toUpperCase();
      if (s[i] === ":") {
        let m = i + 1; while (s[m] === " ") m++;
        let n = m; while (n < s.length && /[A-Za-z0-9$]/.test(s[n])) n++;
        const second = s.slice(m, n);
        if (A1_RE.test(refUpper) && A1_RE.test(second.toUpperCase())) {
          toks.push({ t: TT.RANGE, v: [refUpper, second.toUpperCase()] }); i = n; continue;
        }
      }
      if (A1_RE.test(refUpper)) { toks.push({ t: TT.REF, v: refUpper }); continue; }
      // unknown bareword -> name error marker
      toks.push({ t: TT.FUNC, v: "__NAME__:" + upper }); continue;
    }
    if (c === "(") { toks.push({ t: TT.LP }); i++; continue; }
    if (c === ")") { toks.push({ t: TT.RP }); i++; continue; }
    if (c === ",") { toks.push({ t: TT.COMMA }); i++; continue; }
    // multi-char operators
    const two = s.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") { toks.push({ t: TT.OP, v: two }); i += 2; continue; }
    if ("+-*/^&=<>".includes(c)) { toks.push({ t: TT.OP, v: c }); i++; continue; }
    // unknown char
    throw new ParseError("unexpected character: " + c);
  }
  toks.push({ t: TT.EOF });
  return toks;
}

class ParseError extends Error {}

// ---------------------------------------------------------------------------
// Pratt parser -> AST
// ---------------------------------------------------------------------------
const BINDING = { "=":1, "<>":1, "<":1, "<=":1, ">":1, ">=":1, "&":2, "+":3, "-":3, "*":4, "/":4, "^":6 };
const RIGHT_ASSOC = new Set(["^"]);

function parse(toks) {
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];

  function parseExpr(minBp) {
    let left = parseUnary();
    while (true) {
      const tk = peek();
      if (tk.t !== TT.OP) break;
      const bp = BINDING[tk.v];
      if (bp === undefined || bp < minBp) break;
      next();
      const nextMin = RIGHT_ASSOC.has(tk.v) ? bp : bp + 1;
      const right = parseExpr(nextMin);
      left = { k: "bin", op: tk.v, left, right };
    }
    return left;
  }

  function parseUnary() {
    const tk = peek();
    if (tk.t === TT.OP && (tk.v === "-" || tk.v === "+")) {
      next();
      const operand = parseUnary();
      return tk.v === "-" ? { k: "neg", operand } : operand;
    }
    return parseAtom();
  }

  function parseAtom() {
    const tk = next();
    switch (tk.t) {
      case TT.NUM: return { k: "num", v: tk.v };
      case TT.STR: return { k: "str", v: tk.v };
      case TT.BOOL: return { k: "bool", v: tk.v };
      case TT.REF: return { k: "ref", addr: tk.v };
      case TT.RANGE: return { k: "range", from: tk.v[0], to: tk.v[1] };
      case TT.LP: {
        const e = parseExpr(0);
        if (peek().t !== TT.RP) throw new ParseError("expected )");
        next();
        return e;
      }
      case TT.FUNC: {
        if (tk.v.startsWith("__NAME__:")) throw new ParseError("name: " + tk.v.slice(9));
        if (peek().t !== TT.LP) throw new ParseError("expected ( after " + tk.v);
        next();
        const args = [];
        if (peek().t !== TT.RP) {
          args.push(parseExpr(0));
          while (peek().t === TT.COMMA) { next(); args.push(parseExpr(0)); }
        }
        if (peek().t !== TT.RP) throw new ParseError("expected ) in " + tk.v);
        next();
        return { k: "call", name: tk.v, args };
      }
      default: throw new ParseError("unexpected token " + tk.t);
    }
  }

  const ast = parseExpr(0);
  if (peek().t !== TT.EOF) throw new ParseError("trailing tokens");
  return ast;
}

// Extract every cell address an AST depends on (ranges expanded).
function collectDeps(ast, out = new Set()) {
  switch (ast.k) {
    case "ref": out.add(ast.addr.replace(/\$/g, "")); break;
    case "range": {
      const a = parseAddr(ast.from.replace(/\$/g, ""));
      const b = parseAddr(ast.to.replace(/\$/g, ""));
      if (a && b) {
        const [r0, r1] = [Math.min(a.row, b.row), Math.max(a.row, b.row)];
        const [c0, c1] = [Math.min(a.col, b.col), Math.max(a.col, b.col)];
        for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.add(makeAddr(c, r));
      }
      break;
    }
    case "bin": collectDeps(ast.left, out); collectDeps(ast.right, out); break;
    case "neg": collectDeps(ast.operand, out); break;
    case "call": ast.args.forEach((a) => collectDeps(a, out)); break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------
const toNum = (v) => {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null || v === undefined || v === "") return 0;
  const n = Number(v);
  return Number.isNaN(n) ? ERR.VALUE : n;
};

function evalAst(ast, getCell) {
  switch (ast.k) {
    case "num": return ast.v;
    case "str": return ast.v;
    case "bool": return ast.v;
    case "ref": {
      const v = getCell(ast.addr.replace(/\$/g, ""));
      return v;
    }
    case "range": throw new ParseError("range used outside a function");
    case "neg": {
      const v = evalAst(ast.operand, getCell); if (isError(v)) return v;
      const n = toNum(v); return isError(n) ? n : -n;
    }
    case "bin": return evalBin(ast, getCell);
    case "call": return evalCall(ast, getCell);
  }
}

function evalBin(ast, getCell) {
  const op = ast.op;
  const l = evalAst(ast.left, getCell); if (isError(l)) return l;
  const r = evalAst(ast.right, getCell); if (isError(r)) return r;
  if (op === "&") return String(scalarText(l)) + String(scalarText(r));
  if (["=", "<>", "<", "<=", ">", ">="].includes(op)) {
    let a = l, b = r;
    if (typeof a === "number" || typeof b === "number") { a = toNum(a); b = toNum(b); }
    if (isError(a) || isError(b)) return ERR.VALUE;
    let res;
    switch (op) {
      case "=": res = a === b; break;
      case "<>": res = a !== b; break;
      case "<": res = a < b; break;
      case "<=": res = a <= b; break;
      case ">": res = a > b; break;
      case ">=": res = a >= b; break;
    }
    return res ? 1 : 0;
  }
  const a = toNum(l), b = toNum(r);
  if (isError(a)) return a; if (isError(b)) return b;
  switch (op) {
    case "+": return a + b;
    case "-": return a - b;
    case "*": return a * b;
    case "/": return b === 0 ? ERR.DIV0 : a / b;
    case "^": return Math.pow(a, b);
  }
  return ERR.PARSE;
}

const scalarText = (v) => (v === null || v === undefined ? "" : v);

// Flatten args, expanding ranges into numeric arrays for aggregate functions.
function flattenNumeric(args, getCell) {
  const nums = [];
  for (const a of args) {
    if (a.k === "range") {
      const from = parseAddr(a.from.replace(/\$/g, ""));
      const to = parseAddr(a.to.replace(/\$/g, ""));
      const [r0, r1] = [Math.min(from.row, to.row), Math.max(from.row, to.row)];
      const [c0, c1] = [Math.min(from.col, to.col), Math.max(from.col, to.col)];
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const v = getCell(makeAddr(c, r));
        if (isError(v)) return v;
        if (v !== null && v !== undefined && v !== "") { const n = toNum(v); if (isError(n)) return n; nums.push(n); }
      }
    } else {
      const v = evalAst(a, getCell); if (isError(v)) return v;
      if (v !== null && v !== undefined && v !== "") { const n = toNum(v); if (isError(n)) return n; nums.push(n); }
    }
  }
  return nums;
}

function evalCall(ast, getCell) {
  const name = ast.name;
  switch (name) {
    case "SUM": { const ns = flattenNumeric(ast.args, getCell); if (isError(ns)) return ns; return ns.reduce((a, b) => a + b, 0); }
    case "AVG":
    case "AVERAGE": { const ns = flattenNumeric(ast.args, getCell); if (isError(ns)) return ns; return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : ERR.DIV0; }
    case "COUNT": { const ns = flattenNumeric(ast.args, getCell); if (isError(ns)) return ns; return ns.length; }
    case "MIN": { const ns = flattenNumeric(ast.args, getCell); if (isError(ns)) return ns; return ns.length ? Math.min(...ns) : 0; }
    case "MAX": { const ns = flattenNumeric(ast.args, getCell); if (isError(ns)) return ns; return ns.length ? Math.max(...ns) : 0; }
    case "ABS": { const v = evalAst(ast.args[0], getCell); if (isError(v)) return v; const n = toNum(v); return isError(n) ? n : Math.abs(n); }
    case "ROUND": {
      const v = evalAst(ast.args[0], getCell); if (isError(v)) return v;
      const d = ast.args[1] ? evalAst(ast.args[1], getCell) : 0; if (isError(d)) return d;
      const n = toNum(v), digits = toNum(d); if (isError(n) || isError(digits)) return ERR.VALUE;
      const f = Math.pow(10, digits); return Math.round(n * f) / f;
    }
    case "IF": {
      const cond = evalAst(ast.args[0], getCell); if (isError(cond)) return cond;
      const truthy = typeof cond === "boolean" ? cond : toNum(cond) !== 0;
      const branch = truthy ? ast.args[1] : ast.args[2];
      if (!branch) return truthy ? 1 : 0;
      return evalAst(branch, getCell);
    }
    default: return ERR.NAME;
  }
}

// ---------------------------------------------------------------------------
// Workbook: the public engine
// ---------------------------------------------------------------------------
export class Workbook {
  // cells: Map addr -> { formula?: string, value?: literal }
  constructor() {
    this.raw = new Map();      // addr -> { formula } | { value }
    this.values = new Map();   // addr -> resolved value
    this.ast = new Map();      // addr -> parsed AST (formula cells)
    this.deps = new Map();     // addr -> Set of addrs it depends on
  }

  setValue(addr, value) { this.raw.set(addr, { value }); this._invalidate(); }
  setFormula(addr, formula) { this.raw.set(addr, { formula }); this._invalidate(); }
  clear(addr) { this.raw.delete(addr); this._invalidate(); }

  _invalidate() { this._dirty = true; }

  // Load from an FXD dataset: rows array, columns array.
  // Column index maps to A,B,C...; row index to 1,2,3...
  loadDataset(dataset) {
    this.raw.clear();
    const cols = dataset.columns;
    dataset.rows.forEach((row, ri) => {
      cols.forEach((col, ci) => {
        const cell = row[col.id];
        if (!cell) return;
        const addr = makeAddr(ci, ri);
        if (cell.formula) this.raw.set(addr, { formula: cell.formula, colId: col.id });
        else if (cell.value !== undefined) this.raw.set(addr, { value: cell.value, colId: col.id });
      });
    });
    // Resolve columnId@row style refs by rewriting to A1 before parse.
    this._colMap = {}; cols.forEach((c, ci) => { this._colMap[c.id] = ci; });
    this._invalidate();
    return this;
  }

  // Recompute everything. Returns this. Never throws.
  recompute() {
    this.values.clear(); this.ast.clear(); this.deps.clear();

    // 1. parse formulas, gather deps
    for (const [addr, cell] of this.raw) {
      if (cell.formula) {
        let src = cell.formula.replace(/^=/, "");
        src = this._rewriteColRefs(src, addr);
        try {
          const ast = parse(tokenize(src));
          this.ast.set(addr, ast);
          this.deps.set(addr, collectDeps(ast));
        } catch (e) {
          this.ast.set(addr, { k: "__parse_error__", msg: String(e.message || e) });
          this.deps.set(addr, new Set());
        }
      } else {
        this.values.set(addr, cell.value);
      }
    }

    // 2. topological sort over formula cells (Kahn's algorithm)
    const formulaAddrs = [...this.ast.keys()];
    const inFormula = new Set(formulaAddrs);
    const indeg = new Map(formulaAddrs.map((a) => [a, 0]));
    const dependents = new Map(formulaAddrs.map((a) => [a, []])); // dep -> [cells needing it]

    for (const addr of formulaAddrs) {
      for (const dep of this.deps.get(addr)) {
        if (inFormula.has(dep)) {
          indeg.set(addr, indeg.get(addr) + 1);
          dependents.get(dep).push(addr);
        }
      }
    }

    const queue = formulaAddrs.filter((a) => indeg.get(a) === 0);
    const order = [];
    while (queue.length) {
      const a = queue.shift();
      order.push(a);
      for (const d of dependents.get(a)) {
        indeg.set(d, indeg.get(d) - 1);
        if (indeg.get(d) === 0) queue.push(d);
      }
    }

    // 3. any formula cell not in order participates in a cycle
    const cyclic = new Set(formulaAddrs.filter((a) => !order.includes(a)));
    for (const a of cyclic) this.values.set(a, ERR.CYCLE);

    // 4. evaluate in topological order
    const getCell = (ref) => {
      if (this.values.has(ref)) return this.values.get(ref);
      return 0; // empty cell = 0 in numeric context
    };
    for (const addr of order) {
      const ast = this.ast.get(addr);
      if (ast.k === "__parse_error__") { this.values.set(addr, ERR.PARSE); continue; }
      try {
        const v = evalAst(ast, getCell);
        this.values.set(addr, v);
      } catch (e) {
        this.values.set(addr, ERR.PARSE);
      }
    }

    this._dirty = false;
    return this;
  }

  get(addr) {
    if (this._dirty) this.recompute();
    return this.values.has(addr) ? this.values.get(addr) : null;
  }

  // Snapshot of all resolved values.
  snapshot() {
    if (this._dirty) this.recompute();
    return Object.fromEntries(this.values);
  }

  // Rewrite columnId-based refs (e.g. =q1+q2 inside row 3) into A1 addresses
  // for the current row. Lets dataset formulas be written per-column.
  _rewriteColRefs(src, addr) {
    if (!this._colMap) return src;
    const here = parseAddr(addr);
    const row = here ? here.row : 0;
    // Replace whole-word column ids that are NOT already valid A1 refs.
    return src.replace(/[A-Za-z_][A-Za-z0-9_]*/g, (word) => {
      if (word.toUpperCase() in FUNCTION_NAMES) return word;
      if (word in this._colMap) return makeAddr(this._colMap[word], row); // column id wins over A1 lookalike
      if (A1_RE.test(word.toUpperCase())) return word; // already an A1 ref
      return word;
    });
  }
}

const FUNCTION_NAMES = { SUM:1, AVG:1, AVERAGE:1, COUNT:1, MIN:1, MAX:1, ABS:1, ROUND:1, IF:1, TRUE:1, FALSE:1 };

// Convenience: evaluate a single standalone formula against a flat cell map.
export function evalFormula(formula, cells = {}) {
  const wb = new Workbook();
  for (const [addr, val] of Object.entries(cells)) {
    if (typeof val === "string" && val.startsWith("=")) wb.setFormula(addr, val);
    else wb.setValue(addr, val);
  }
  const src = formula.replace(/^=/, "");
  try {
    const ast = parse(tokenize(src));
    wb.recompute();
    const getCell = (ref) => { const v = wb.get(ref); return v === null ? 0 : v; };
    return evalAst(ast, getCell);
  } catch (e) {
    return ERR.PARSE;
  }
}
