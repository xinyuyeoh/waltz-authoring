// src/solver.js
import { CpModel, CpSat, LinearExpr, sum, setCloudNoticeEnabled } from "./vendor/browser/cp-sat.js";
var PROTOCOL = "waltz-exact/1";
var VERSION = "cp-sat-wasm 2.2.1";
setCloudNoticeEnabled(false);
var inRange = (v, length) => Number.isInteger(v) && v >= 0 && v < length;
var list = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
var total = (values) => LinearExpr.from(sum(values));
function check(ok, message) {
  if (!ok) throw Error(message);
}
function addSpread(model, cells, size, clueCount) {
  const quadrants = list(4, () => []);
  const cost = [];
  for (let c = 0; c < cells.length; c++) {
    const x = c % size, y = Math.floor(c / size);
    quadrants[Number(x >= size / 2) + 2 * Number(y >= size / 2)].push(cells[c]);
    const neighbors = [];
    if (x + 1 < size) neighbors.push(c + 1);
    if (y + 1 < size) neighbors.push(c + size);
    for (const q of neighbors) {
      const adjacent = model.newBoolVar();
      model.add(adjacent.ge(cells[c].plus(cells[q]).minus(1)));
      cost.push(adjacent);
    }
  }
  for (const group of quadrants) {
    const deviation = model.newIntVar(0, 4 * cells.length);
    model.addAbsEquality(deviation, total(group).times(4).minus(clueCount));
    cost.push(deviation.times(10));
  }
  model.minimize(sum(cost));
}
async function preferMotion({ model, rows, families, familyTotals, routes, clues, selection, deadline, run }) {
  if (!rows.every((a) => Number.isInteger(a.score) && a.score >= 0)) return null;
  const original = selection.selectedRows, chosen = new Set(original), known = new Set(selection.publicCells);
  const counts = families.map((f) => f.rows.filter((i) => chosen.has(i)).length);
  const weight = 3;
  const stats = (indices2) => {
    const values = indices2.map((i) => rows[i].score), minimum = Math.min(...values);
    const total2 = values.reduce((a, b) => a + b, 0);
    return { total: total2, minimum, objective: total2 + weight * minimum };
  };
  const before = stats(original);
  const info = { scope: "fixed-prefixes-and-public-cells", before, after: before, status: "SKIPPED" };
  if (deadline - performance.now() <= 50 || !families.some((f, j) => counts[j] > 0 && counts[j] < f.rows.length)) return info;
  model.clearHints();
  clues.forEach((v, c) => model.add(v.eq(Number(known.has(c)))));
  const floor = model.newIntVar(0, Math.max(...rows.map((a) => a.score)));
  const terms = [floor.times(weight)];
  families.forEach((f, j) => {
    model.add(familyTotals[j].eq(counts[j]));
    if (!counts[j]) return;
    for (const i of f.rows) {
      model.addHint(routes[i], chosen.has(i));
      model.add(floor.le(rows[i].score)).onlyEnforceIf(routes[i]);
      terms.push(routes[i].times(rows[i].score));
    }
  });
  model.clearObjective();
  model.maximize(sum(terms));
  const remaining = Math.min(1, (deadline - performance.now()) / 1e3);
  if (remaining <= 0.05) return info;
  const improved = await run(remaining, false);
  info.status = improved.statusName();
  if (!improved.hasSolution) return info;
  const replacements = /* @__PURE__ */ new Map();
  families.forEach((f, j) => {
    if (!counts[j]) return;
    const dropped = f.rows.filter((i) => chosen.has(i) && !improved.booleanValue(routes[i]));
    const added = f.rows.filter((i) => !chosen.has(i) && improved.booleanValue(routes[i]));
    dropped.forEach((i, k) => replacements.set(i, added[k]));
  });
  const indices = original.map((i) => replacements.get(i) ?? i), after = stats(indices);
  if (after.objective > before.objective) {
    selection.originalRows = original;
    selection.selectedRows = indices;
    info.after = after;
  }
  return info;
}
async function solve(data) {
  check(data.protocol === PROTOCOL, "\u6C42\u89E3\u534F\u8BAE\u4E0D\u7B26");
  const { board, rows, families, settings: s, seed = 1 } = data;
  const { size, clueCount: count } = s, n = size * size;
  const limit = s.difficulty === "intro" ? 4 : 5;
  check(Number.isInteger(size) && size >= 5 && size <= 16 && board.size === size && Number.isInteger(count) && count >= 0 && count <= n, "\u76D8\u9762\u6216\u516C\u5F00\u6570\u91CF\u8D8A\u754C");
  check(board.arrows.length === n && board.arrows.every((d) => inRange(d, 4)) && rows.length >= 1 && rows.length <= 8e3, "\u7BAD\u5934\u6216\u5019\u9009\u6570\u91CF\u4E0D\u7B26");
  const model = new CpModel();
  const routes = rows.map(() => model.newBoolVar()), clues = list(n, () => model.newBoolVar());
  model.add(total(routes).eq(20));
  model.add(total(clues).eq(count));
  if (data.fixedPublicCells != null) {
    const fixed = new Set(data.fixedPublicCells);
    clues.forEach((v, c) => model.add(v.eq(Number(fixed.has(c)))));
  }
  if (s.pinCenter || s.centerDir !== void 0) {
    const center = Math.floor((size - 1) / 2) * (size + 1);
    model.add(clues[center].eq(1));
    check(s.centerDir === void 0 || board.arrows[center] === s.centerDir, "\u4E2D\u5FC3\u65B9\u5411\u4E0E\u76D8\u9762\u4E0D\u7B26");
  }
  const visits = list(n, () => []), bodies = /* @__PURE__ */ new Map();
  rows.forEach(({ team, cells }, i) => {
    const steps = team.moves.length;
    check(steps >= s.minSteps && steps <= s.maxSteps && team.points.length === steps + 1 && team.split.length === Math.floor(steps / 3) && cells.every((c) => inRange(c, n)), "\u5019\u9009\u821E\u6B65\u6216\u8986\u76D6\u8D8A\u754C");
    for (const c of new Set(cells)) visits[c].push(routes[i]);
    const key = JSON.stringify(team.points.slice(1));
    if (!bodies.has(key)) bodies.set(key, []);
    bodies.get(key).push(routes[i]);
  });
  for (const group of visits) model.addLinearConstraint(total(group), 1, 5);
  for (const group of bodies.values()) if (group.length > 1) model.addAtMostOne(group);
  const rank = limit === 4 ? list(n, () => model.newIntVar(0, n)) : null;
  if (rank) rank.forEach((r, c) => {
    model.add(r.eq(0)).onlyEnforceIf(clues[c]);
    model.add(r.ge(1)).onlyEnforceIf(clues[c].not());
  });
  const evidence = list(4 * n, () => []), covered = /* @__PURE__ */ new Set(), familyTotals = [];
  families.forEach(({ rows: indices, witnesses }, j) => {
    check(indices.length > 0, "\u5019\u9009\u524D\u7F00\u5206\u7EC4\u4E0D\u7B26");
    const linked = indices.map((i) => {
      check(inRange(i, rows.length) && !covered.has(i), "\u5019\u9009\u524D\u7F00\u5206\u7EC4\u4E0D\u7B26");
      covered.add(i);
      return routes[i];
    });
    const chosen = model.newBoolVar(), used = total(linked);
    familyTotals.push(used);
    model.add(used.ge(chosen));
    model.add(used.le(chosen.times(linked.length)));
    if (data.fixedFamilyCounts != null) model.add(used.eq(data.fixedFamilyCounts[j] ?? 0));
    const unique = /* @__PURE__ */ new Set();
    for (const { cell: c, dir: d, deps } of witnesses) {
      check(inRange(c, n) && inRange(d, 4) && deps.every((v) => inRange(v, n)), "\u524D\u7F00\u8BC1\u636E\u8D8A\u754C");
      const key = 4 * c + d;
      if (rank) {
        const enabled = model.newBoolVar();
        model.addImplication(enabled, chosen);
        model.addImplication(enabled, clues[c].not());
        for (const dep of deps) model.add(rank[c].gt(rank[dep])).onlyEnforceIf(enabled);
        evidence[key].push(enabled);
      } else unique.add(key);
    }
    for (const key of unique) evidence[key].push(chosen);
  });
  check(covered.size === rows.length, "\u5B58\u5728\u672A\u5206\u7EC4\u5019\u9009");
  for (let c = 0; c < n; c++) for (let d = 0; d < 4; d++) {
    if (d !== board.arrows[c]) model.addBoolOr([clues[c], ...evidence[4 * c + d]]);
  }
  for (const indices of data.routeExclusions ?? []) model.add(total(indices.map((i) => routes[i])).le(19));
  for (const { selectedRows, publicCells } of data.exclusions ?? []) {
    model.add(total([...selectedRows.map((i) => routes[i]), ...publicCells.map((i) => clues[i])]).le(20 + count - 1));
  }
  if (data.hints && Object.keys(data.hints).length) {
    for (const [vars, indices] of [[routes, data.hints.selectedRows], [clues, data.hints.publicCells]]) {
      const hint = new Set(indices);
      vars.forEach((v, i) => model.addHint(v, hint.has(i)));
    }
  }
  if (s.disperse) addSpread(model, clues, size, count);
  const started = performance.now(), budget = Math.min(90, Math.max(0.05, data.maxTimeSeconds ?? 25));
  const run = (maxTimeInSeconds, stopAfterFirstSolution = true) => CpSat.solve(model, {
    executor: "direct",
    numWorkers: 1,
    maxTimeInSeconds,
    randomSeed: seed % 2147483647,
    randomizeSearch: true,
    stopAfterFirstSolution
  });
  let result, shortcut, strategy = data.fixedFamilyCounts != null ? "preserve-certified-proof" : "joint-proof-and-routes";
  if (budget >= 2 && data.hints?.selectedRows?.length === 20 && data.hints.publicCells?.length === count && data.routeExclusions?.length && !s.disperse && data.fixedFamilyCounts == null) {
    const preserve = model.newBoolVar(), original = new Set(data.hints.selectedRows), known = new Set(data.hints.publicCells);
    clues.forEach((v, c) => model.add(v.eq(Number(known.has(c)))).onlyEnforceIf(preserve));
    families.forEach(({ rows: indices }, j) => {
      const count2 = indices.filter((i) => original.has(i)).length;
      model.add(familyTotals[j].eq(count2)).onlyEnforceIf(preserve);
    });
    model.addAssumption(preserve);
    shortcut = await run(Math.min(0.7, budget / 4));
    if (shortcut.hasSolution) {
      result = shortcut;
      strategy = "preserve-certified-proof";
    } else {
      model.clearAssumptions();
      model.add(preserve.eq(0));
    }
  }
  if (!result) result = await run(Math.max(0.05, budget - (performance.now() - started) / 1e3));
  const status = result.statusName();
  if (status === "MODEL_INVALID") throw Error("\u7CBE\u786E\u6C42\u89E3\u6A21\u578B\u65E0\u6548\u3002" + result.solutionInfo);
  const solver = {
    backend: "OR-Tools CP-SAT",
    backendVersion: VERSION,
    status,
    wallTimeMs: Math.round(performance.now() - started),
    branches: result.numBranches,
    conflicts: result.numConflicts,
    candidateRoutes: rows.length,
    candidatePrefixes: families.length,
    proofSteps: limit,
    scope: "sampled-route-pool",
    strategy,
    used: true,
    seed
  };
  if (shortcut) solver.prefixTrialStatus = shortcut.statusName();
  const out = { protocol: PROTOCOL, event: "result", solver };
  if (result.hasSolution) {
    const selected = (vars) => vars.flatMap((v, i) => result.booleanValue(v) ? [i] : []);
    out.selection = { selectedRows: selected(routes), publicCells: selected(clues) };
    solver.routePreference = await preferMotion({
      model,
      rows,
      families,
      familyTotals,
      routes,
      clues,
      selection: out.selection,
      deadline: started + budget * 1e3,
      run
    });
    solver.wallTimeMs = Math.round(performance.now() - started);
  }
  return out;
}
export {
  PROTOCOL,
  VERSION,
  solve
};
