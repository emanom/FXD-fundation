// test/engine.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Workbook, evalFormula, ERR,
  colToIndex, indexToCol, parseAddr, makeAddr,
} from "../fxd-formula-engine.mjs";

const approx = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

// ---- address helpers ----
test("address conversion roundtrips", () => {
  assert.equal(colToIndex("A"), 0);
  assert.equal(colToIndex("Z"), 25);
  assert.equal(colToIndex("AA"), 26);
  assert.equal(colToIndex("AB"), 27);
  assert.equal(indexToCol(0), "A");
  assert.equal(indexToCol(25), "Z");
  assert.equal(indexToCol(26), "AA");
  assert.equal(indexToCol(27), "AB");
  for (let i = 0; i < 1000; i++) assert.equal(colToIndex(indexToCol(i)), i);
  assert.deepEqual(parseAddr("B3"), { col: 1, row: 2 });
  assert.deepEqual(parseAddr("$A$1"), { col: 0, row: 0 });
  assert.equal(makeAddr(1, 2), "B3");
});

// ---- arithmetic & precedence ----
test("arithmetic and precedence", () => {
  assert.equal(evalFormula("=1+2*3"), 7);
  assert.equal(evalFormula("=(1+2)*3"), 9);
  assert.equal(evalFormula("=2^3^2"), 512); // right assoc
  assert.equal(evalFormula("=-3+5"), 2);
  assert.equal(evalFormula("=10/4"), 2.5);
  assert.ok(approx(evalFormula("=0.1+0.2"), 0.3));
});

test("division by zero", () => {
  assert.equal(evalFormula("=5/0"), ERR.DIV0);
});

// ---- references ----
test("cell references", () => {
  assert.equal(evalFormula("=A1+A2", { A1: 10, A2: 5 }), 15);
  assert.equal(evalFormula("=A1*B1", { A1: 4, B1: 3 }), 12);
  assert.equal(evalFormula("=$A$1+1", { A1: 9 }), 10);
});

test("empty cell is zero in numeric context", () => {
  assert.equal(evalFormula("=A1+5", {}), 5);
});

// ---- functions ----
test("aggregate functions over ranges", () => {
  const cells = { A1: 1, A2: 2, A3: 3, A4: 4 };
  assert.equal(evalFormula("=SUM(A1:A4)", cells), 10);
  assert.equal(evalFormula("=AVG(A1:A4)", cells), 2.5);
  assert.equal(evalFormula("=COUNT(A1:A4)", cells), 4);
  assert.equal(evalFormula("=MIN(A1:A4)", cells), 1);
  assert.equal(evalFormula("=MAX(A1:A4)", cells), 4);
});

test("SUM mixes ranges and scalars", () => {
  assert.equal(evalFormula("=SUM(A1:A2, 100, B1)", { A1: 1, A2: 2, B1: 7 }), 110);
});

test("ROUND, ABS, IF", () => {
  assert.equal(evalFormula("=ROUND(3.14159, 2)"), 3.14);
  assert.equal(evalFormula("=ABS(-9)"), 9);
  assert.equal(evalFormula("=IF(A1>5, 100, 0)", { A1: 9 }), 100);
  assert.equal(evalFormula("=IF(A1>5, 100, 0)", { A1: 2 }), 0);
});

test("comparison operators return 1/0", () => {
  assert.equal(evalFormula("=3>2"), 1);
  assert.equal(evalFormula("=3<2"), 0);
  assert.equal(evalFormula("=3<>2"), 1);
  assert.equal(evalFormula("=2=2"), 1);
});

test("string concatenation", () => {
  assert.equal(evalFormula('="foo" & "bar"'), "foobar");
  assert.equal(evalFormula('=A1 & "!"', { A1: "hi" }), "hi!");
});

// ---- dependency graph & topological order ----
test("chained dependencies resolve in order", () => {
  const wb = new Workbook();
  wb.setValue("A1", 10);
  wb.setFormula("A2", "=A1*2");   // 20
  wb.setFormula("A3", "=A2+A1");  // 30
  wb.setFormula("A4", "=A3+A2");  // 50
  assert.equal(wb.get("A4"), 50);
  assert.equal(wb.get("A3"), 30);
  assert.equal(wb.get("A2"), 20);
});

test("recompute reflects updated inputs", () => {
  const wb = new Workbook();
  wb.setValue("A1", 5);
  wb.setFormula("A2", "=A1*10");
  assert.equal(wb.get("A2"), 50);
  wb.setValue("A1", 7);
  assert.equal(wb.get("A2"), 70);
});

// ---- cycle detection ----
test("direct cycle yields #CYCLE!", () => {
  const wb = new Workbook();
  wb.setFormula("A1", "=A2+1");
  wb.setFormula("A2", "=A1+1");
  assert.equal(wb.get("A1"), ERR.CYCLE);
  assert.equal(wb.get("A2"), ERR.CYCLE);
});

test("self reference yields #CYCLE!", () => {
  const wb = new Workbook();
  wb.setFormula("A1", "=A1+1");
  assert.equal(wb.get("A1"), ERR.CYCLE);
});

test("non-cyclic cells unaffected by a cycle elsewhere", () => {
  const wb = new Workbook();
  wb.setValue("A1", 3);
  wb.setFormula("A2", "=A1+1");   // fine -> 4
  wb.setFormula("B1", "=B2");     // cycle
  wb.setFormula("B2", "=B1");     // cycle
  assert.equal(wb.get("A2"), 4);
  assert.equal(wb.get("B1"), ERR.CYCLE);
});

// ---- error propagation ----
test("errors propagate through dependents", () => {
  const wb = new Workbook();
  wb.setFormula("A1", "=5/0");    // DIV0
  wb.setFormula("A2", "=A1+1");   // should propagate
  assert.equal(wb.get("A1"), ERR.DIV0);
  assert.equal(wb.get("A2"), ERR.DIV0);
});

test("malformed formula yields parse error, never throws", () => {
  assert.equal(evalFormula("=1+"), ERR.PARSE);
  assert.equal(evalFormula("=)("), ERR.PARSE);
  assert.equal(evalFormula("=SUM("), ERR.PARSE);
});

test("unknown function yields #NAME?", () => {
  assert.equal(evalFormula("=BOGUS(1,2)"), ERR.NAME);
});

// ---- dataset loading with column-id formulas ----
test("loadDataset rewrites column refs per row", () => {
  const dataset = {
    columns: [
      { id: "q1", type: "number" },
      { id: "q2", type: "number" },
      { id: "total", type: "formula" },
    ],
    rows: [
      { q1: { value: 1200 }, q2: { value: 1500 }, total: { formula: "=q1+q2" } },
      { q1: { value: 800 },  q2: { value: 950 },  total: { formula: "=q1+q2" } },
    ],
  };
  const wb = new Workbook().loadDataset(dataset).recompute();
  // total column is index 2 -> C; rows are 1 and 2
  assert.equal(wb.get("C1"), 2700);
  assert.equal(wb.get("C2"), 1750);
});

test("dataset cross-row aggregate via A1 ranges", () => {
  const dataset = {
    columns: [{ id: "v", type: "number" }, { id: "run", type: "formula" }],
    rows: [
      { v: { value: 10 } },
      { v: { value: 20 } },
      { v: { value: 30 }, run: { formula: "=SUM(A1:A3)" } },
    ],
  };
  const wb = new Workbook().loadDataset(dataset).recompute();
  assert.equal(wb.get("B3"), 60);
});

// ---- larger graph performance smoke test ----
test("evaluates a 500-cell dependency chain", () => {
  const wb = new Workbook();
  wb.setValue("A1", 1);
  for (let i = 2; i <= 500; i++) wb.setFormula("A" + i, `=A${i - 1}+1`);
  assert.equal(wb.get("A500"), 500);
});
