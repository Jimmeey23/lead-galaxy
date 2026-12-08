const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
function load(file) {
  const mod = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'module', 'exports', code)((n) => n.startsWith('.') ? load(path.resolve(path.dirname(file), `${n}.ts`)) : require(n), mod, mod.exports);
  return mod.exports;
}
const { computeKpis, groupBy, totalGroupRow, sumKpis, periodMetrics } = load(path.resolve('src/lib/metrics.ts'));
const close = (a, b, msg) => (a == null || b == null ? assert.equal(a, b, msg) : assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`));
const L = (id, g, d, o = {}) => ({ id, g, createdAt: d, converted: false, tried: false, won: false, retained: false, ltv: 0, purchases: 0, visits: 0, followUpCount: 0, daysToFirstFollowUp: null, daysToConversion: null, ...o });
const leads = [
  L('1', 'A', '2026-01-03', { converted: true, tried: true, retained: true, ltv: 5000, purchases: 2, visits: 4, followUpCount: 2, daysToFirstFollowUp: 1, daysToConversion: 3 }),
  L('2', 'A', '2026-01-20', { tried: true, visits: 1, followUpCount: 1, daysToFirstFollowUp: 4 }),
  L('3', 'B', '2026-02-11', { converted: true, tried: true, ltv: 1200, purchases: 1, visits: 2, daysToConversion: null }),
  L('4', 'B', '2026-02-12', { converted: true, ltv: 800, purchases: 1, daysToConversion: 10, followUpCount: 3, daysToFirstFollowUp: 0 }),
  L('5', 'C', '2026-03-01'),
];
const all = computeKpis(leads);
const t = totalGroupRow(groupBy(leads, (l) => l.g));
for (const [g, k] of [['leads', 'totalLeads'], ['converted', 'converted'], ['conversionRate', 'conversionRate'], ['trials', 'trials'], ['trialRate', 'trialRate'], ['purchases', 'purchases'], ['ltv', 'totalLtv'], ['avgLtv', 'avgLtvPerLead'], ['avgLtvPerConverted', 'avgLtvPerConverted'], ['visits', 'visits'], ['retained', 'retained'], ['retentionRate', 'retentionRate'], ['followUpCoverage', 'followUpCoverage'], ['avgTimeToConversion', 'avgTimeToConversion']]) close(t[g], all[k], `group total ${g}`);
const p = sumKpis(periodMetrics(leads, 'month').map((r) => r.kpis));
for (const k of Object.keys(all)) close(p[k], all[k], `period total ${k}`);
assert.equal(totalGroupRow([]).leads, 0);
console.log('PASS: group and period totals equal KPIs over the whole population (incl. weighted averages and rates).');
