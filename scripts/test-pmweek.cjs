const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
function load(file) {
  const mod = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'module', 'exports', code)((n) => n.startsWith('.') ? load(path.resolve(path.dirname(file), `${n}.ts`)) : n.startsWith('@/') ? load(path.resolve('src', `${n.slice(2)}.ts`)) : require(n), mod, mod.exports);
  return mod.exports;
}
const { pmWeek } = load(path.resolve('src/lib/pmweek.ts'));
assert.deepEqual([pmWeek(0, '2026-12-09').from, pmWeek(0, '2026-12-09').to], ['2026-12-02', '2026-12-08'], 'Wednesday: last completed Wed–Tue');
assert.deepEqual([pmWeek(0, '2026-12-08').from, pmWeek(0, '2026-12-08').to], ['2026-11-25', '2026-12-01'], 'Tuesday: running week not yet complete');
assert.equal(pmWeek(1, '2026-12-09').from, '2026-11-25');

const { buildPmWeekReport } = load(path.resolve('src/lib/pmweek-report.ts'));
const L = (id, o) => ({ id, fullName: id, phone: '', email: '', createdAt: '2026-12-03', sourceName: 'Website', studio: 'Kwality House, Kemps Corner', stageGroup: 'New / Contacted', website: true, momenceMissing: false, tried: false, converted: false, won: false, ltv: 0, utmSource: 'facebook', utmMedium: 'paid', utmCampaign: 'Kwality Dec', utmContent: '120200000000000001', utmTerm: '', ...o });
const S = (rowId, o) => ({ rowId, createdAt: '2026-12-03T10:00:00Z', date: '2026-12-03', name: rowId, phone10: '', email: '', momenceId: '', fbclid: '', gclid: '', utmSource: 'facebook', utmMedium: 'paid', utmCampaign: 'Kwality Dec', utmContent: '120200000000000001', utmTerm: '', location: '', syncStatus: '', syncError: '', ...o });
const leads = [
  L('m1', { phone: '+91 98200 00001', converted: true, tried: true, ltv: 9000 }),
  L('m2', { phone: '9820000002', createdAt: '2026-10-01' }),
  L('m3', { phone: '9820000003', createdAt: '2026-12-12' }),
  L('m4', { phone: '9820000004', sourceName: 'Instagram', website: false }),
];
const meta = [{ platform: 'Meta', adId: '120200000000000001', adName: 'Reel A', adsetName: 'A', campaignId: 'c1', campaignName: 'Kwality Dec', spend: 3000, impressions: 10000, clicks: 200, reach: null, platformLeads: 9, platformConversions: 0 }];
const subs = [S('s1', { phone10: '9820000001' }), S('s1b', { phone10: '9820000001', createdAt: '2026-12-03T11:00:00Z' }), S('s2', { phone10: '9820000002' }), S('s3', { phone10: '9820000003' }), S('s4', { phone10: '9820000004' }), S('s5', { phone10: '9820000005' }), S('s6', {}), S('s7', { phone10: '9820000007', syncError: 'timeout' })];
const r = buildPmWeekReport({ leads, from: '2026-12-02', to: '2026-12-08', meta, google: [], submissions: subs });
const reason = Object.fromEntries(r.missing.map((m) => [m.submissionId, m.reasonKey]));
assert.deepEqual(reason, { s1b: 'duplicate', s2: 'existing', s3: 'later', s4: 'otherSource', s5: 'notFound', s6: 'incomplete', s7: 'syncError' });
assert.equal(r.weekLeadCount, 1);
const ad = r.ads[0];
assert.equal(ad.momenceLeads, 1); assert.equal(ad.converted, 1); assert.equal(ad.submissions, 8); assert.equal(ad.missing, 7);
assert.equal(ad.costPerMomenceLead, 3000); assert.equal(ad.roas, 3);
assert.equal(r.campaigns[0].spend, 3000);
assert.equal(r.total.leads, 1); assert.equal(r.total.metaLeads, 9); assert.equal(r.total.missing, 7);

// No UTMs: allocate by studio campaign + daily Meta lead share.
const noUtm = (id, o) => L(id, { utmSource: '', utmMedium: '', utmCampaign: '', utmContent: '', ...o });
const A = (adId, date, leads) => ({ platform: 'Meta', date, adId, adName: adId, adsetName: 's', campaignId: 'kq', campaignName: 'MUM-Kemps-Corner_Prospecting', spend: 100, impressions: 1, clicks: 1, reach: null, platformLeads: leads, platformConversions: 0 });
const daily = [A('a1', '2026-12-03', 3), A('a2', '2026-12-03', 1), A('a1', '2026-12-04', 0), A('a2', '2026-12-04', 2)];
const r2 = buildPmWeekReport({ leads: [noUtm('x1', { converted: true, ltv: 1000 }), noUtm('x2', { createdAt: '2026-12-04' })], from: '2026-12-02', to: '2026-12-08', meta: daily, google: [], submissions: [] });
const byAd = Object.fromEntries(r2.ads.map((a) => [a.adId, a]));
// Whole-lead assignment: x2 (Dec 4) must go to a2 (only ad with leads that day); x1 goes wholly to a1 or a2.
const allAds = r2.ads.reduce((n, a) => n + a.momenceLeads, 0);
assert.equal(allAds, 2); for (const a of r2.ads) { assert.ok(Number.isInteger(a.momenceLeads)); assert.ok(Number.isInteger(a.converted)); }
assert.ok(byAd.a2.momenceLeads >= 1, 'Dec 4 lead all to a2');
assert.equal(r2.ads.reduce((n, a) => n + a.converted, 0), 1); assert.equal(r2.ads.reduce((n, a) => n + a.sales, 0), 1000);
assert.ok(r2.ads.some((a) => a.modelled));
// Weighted pick tracks shares over many leads (3:1 day).
const many = Array.from({ length: 400 }, (_, i) => noUtm('m' + i));
const rm = buildPmWeekReport({ leads: many, from: '2026-12-02', to: '2026-12-08', meta: daily, google: [], submissions: [] });
const a1n = rm.ads.find((a) => a.adId === 'a1').momenceLeads; assert.ok(a1n > 260 && a1n < 340, 'about 75% to a1, got ' + a1n);
assert.equal(r2.total.momenceMeta, 2, 'backend off: website leads at a studio with live Meta ads count as Meta');
// Backend on: only fbclid submissions are Meta.
const r3 = buildPmWeekReport({ leads: [noUtm('y1', { phone: '9000000001' }), noUtm('y2', { phone: '9000000002' })], from: '2026-12-02', to: '2026-12-08', meta: daily, google: [],
  submissions: [S('t1', { phone10: '9000000001', fbclid: 'IwAR1', utmContent: '', utmCampaign: '', utmSource: '' }), S('t2', { phone10: '9000000002', utmContent: '', utmCampaign: '', utmSource: '' })] });
assert.equal(r3.total.momenceMeta, 1, 'only the fbclid lead is Meta');
assert.equal(r3.ads.reduce((n, a) => n + a.momenceLeads, 0), 1);
assert.equal(r3.ads.reduce((n, a) => n + a.submissions, 0), 1);
console.log('PASS: PM week Wed–Tue window, missing-lead reasons, ad/campaign/location joins.');
