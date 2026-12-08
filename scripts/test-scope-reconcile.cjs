const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const cache = new Map();
function load(file) {
  file = path.resolve(file);
  if (cache.has(file)) return cache.get(file).exports;
  const mod = { exports: {} }; cache.set(file, mod);
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'module', 'exports', code)((n) => n.startsWith('.') ? load(path.resolve(path.dirname(file), `${n}.ts`)) : require(n), mod, mod.exports);
  return mod.exports;
}
const scope = load('src/lib/scope.ts');
const { reconcile, applyMomenceTruth } = load('src/lib/reconcile.ts');
const { toISTDate } = load('src/lib/momence-api.ts');
const { computeKpis, funnelStages, studioStageSummary } = load('src/lib/metrics.ts');

// Website scope
for (const s of ['Website', 'website', 'Website Copper + Cloves', 'Website - AC', 'Website - Pre/Post Natal']) assert.equal(scope.isWebsiteSource(s), true, s);
for (const s of ['Website Form', 'website  form', 'Hosted Class', 'Abandoned checkout', '']) assert.equal(scope.isWebsiteSource(s), false, s);

// Studios
assert.equal(scope.studioFromCenter('the Studio by Copper + Cloves, Indiranagar'), scope.STUDIOS.copper);
assert.equal(scope.studioFromCenter('Plash pilates studios'), scope.STUDIOS.plash);
assert.equal(scope.studioFromCenter('pop up plash'), scope.STUDIOS.plash);
assert.equal(scope.studioFromCenter('Kenkere House, Bengaluru'), scope.STUDIOS.kenkere);
assert.equal(scope.studioFromCenter('Physique 57 India'), null);
const byAssoc = scope.associateStudioMap([{ associate: 'A', center: 'Supreme HQ, Bandra' }, { associate: 'A', center: 'Supreme HQ, Bandra' }, { associate: 'A', center: 'Kwality House' }]);
assert.equal(scope.resolveStudio({ center: 'Pop up', associate: 'A', sourceName: 'Website' }, byAssoc), scope.STUDIOS.supreme);
assert.equal(scope.resolveStudio({ center: 'Unassigned', associate: 'Unassigned', sourceName: 'Website Copper + Cloves' }, byAssoc), scope.STUDIOS.copper);
assert.equal(scope.resolveStudio({ center: '', associate: 'Z', sourceName: 'Website', hostId: '33905' }, byAssoc), 'Bengaluru – studio unknown');

// Stage groups
const sg = { 'Membership Sold': 'Membership Sold', 'Trial Rescheduled': 'Trial Scheduled', 'Trial Completed - Unresponsive': 'Trial Completed', 'No Response after Trial': 'Trial Completed', 'Called - Did not answer': 'Unresponsive', 'Client Unresponsive': 'Unresponsive', 'Not Interested - Pricing Issues': 'Lost / Not Interested', 'Called - Invalid Contact No': 'Lost / Not Interested', 'Sent Introductory message': 'New / Contacted', 'Shared Pricing & Schedule Details': 'New / Contacted' };
for (const [k, v] of Object.entries(sg)) assert.equal(scope.stageGroup(k), v, k);
const seen = new Map();
assert.equal(scope.canonicalStageLabel('Called - Did Not Answer', seen), scope.canonicalStageLabel('called -  did not answer', seen));

// Ad key
assert.deepEqual(scope.adKey({ utmContent: '120252063815360493', utmTerm: '', utmCampaign: '' }), { key: '120252063815360493', adId: '120252063815360493' });
assert.deepEqual(scope.adKey({ utmContent: 'Barre-57_Img', utmTerm: 'ad_120252063815360493', utmCampaign: '' }).adId, '120252063815360493');
assert.deepEqual(scope.adKey({ utmContent: 'Barre-57', utmTerm: '', utmCampaign: 'x' }), { key: 'Barre-57', adId: null });

// IST date
assert.equal(toISTDate('2026-11-30T19:00:00Z'), '2026-12-01');
assert.equal(toISTDate('2026-11-30T18:29:00Z'), '2026-11-30');

// Momence truth + reconciliation
const lead = (id, o = {}) => ({ id, fullName: id, phone: '', email: '', createdAt: '2026-11-10', rawCreatedAt: '2026-11-10', sourceId: '1', sourceName: 'Website', memberId: '', convertedAt: null, stageName: 'Initial Contact', associate: 'A', remarks: '', followUps: [], center: 'Supreme HQ, Bandra', classType: '', hostId: '13752', status: '', channel: '', period: '', utmSource: '', utmMedium: '', utmCampaign: '', utmTerm: '', utmContent: '', purchases: 0, ltv: 0, visits: 0, trialStatus: '', conversionStatus: '', retentionStatus: '', studio: scope.STUDIOS.supreme, stageGroup: 'New / Contacted', website: true, converted: false, won: false, tried: false, retained: false, followUpCount: 0, firstFollowUp: null, daysToConversion: null, daysToFirstFollowUp: null, rowIndex: 1, issues: [], ...o });
const mom = (id, o = {}) => ({ id, host: 'mumbai', hostId: '13752', createdAtIST: '2026-11-10', sourceId: 1, sourceName: 'Website', stageId: 1, stageName: 'Trial Scheduled', memberId: null, email: '', phone: '', ...o });
const leads = [lead('1'), lead('2', { rawCreatedAt: '2026-10-31', createdAt: '2026-10-31' }), lead('3', { sourceName: 'Walkin' }), lead('4'), lead('5')];
const momence = [mom('1'), mom('2'), mom('3'), mom('5', { createdAtIST: '2026-12-01' }), mom('6', { phone: '9999999999' }), mom('7', { phone: '9999999999' })];
applyMomenceTruth(leads, momence, ['mumbai']);
assert.equal(leads.find((l) => l.id === '1').stageName, 'Trial Scheduled', 'Momence stage wins');
assert.equal(leads.find((l) => l.id === '2').createdAt, '2026-11-10', 'Momence IST date wins');
assert.equal(leads.find((l) => l.id === '3').website, true, 'Momence source wins');
assert.equal(leads.find((l) => l.id === '4').momenceMissing, true);
assert.equal(leads.filter((l) => l.inSheet === false).length, 2, 'Momence-only leads appended');
const r = reconcile(leads, momence, { from: '2026-11-01', to: '2026-11-30' });
const t = r.total;
assert.equal(t.momence, 5); // 1,2,3,6,7
assert.equal(t.platform, 3); // sheet website + sheet date in range: 1,4,5
const b = Object.fromEntries(t.buckets.map((x) => [x.key, x.count]));
assert.deepEqual(b, { sheetDate: 1, sheetSource: 1, missingSheet: 2, dupPhone: 1, notInMomence: 1, momenceDate: 1 });
assert.equal(t.momence + (b.notInMomence + b.momenceDate) - (b.sheetDate + b.sheetSource + b.missingSheet), t.platform, 'Buckets fully explain the delta');

// Metrics: retention over trial completers; funnel has no Purchased; stage columns sum to leads
const k = computeKpis([lead('a', { tried: true, retained: true }), lead('b', { tried: true }), lead('c', { converted: true })]);
assert.equal(k.retentionRate, 50);
assert.ok(!funnelStages([lead('a')]).some((s) => /Purchased/.test(s.stage)));
const sum = studioStageSummary([lead('a'), lead('b', { stageGroup: 'Membership Sold' }), lead('c', { studio: scope.STUDIOS.copper })]);
for (const row of [...sum.rows, sum.total]) assert.equal(Object.values(row.stages).reduce((n, v) => n + v, 0), row.leads);
assert.deepEqual(sum.rows.map((x) => x.studio), [scope.STUDIOS.copper, scope.STUDIOS.supreme]);
console.log('PASS: website scope, studio + associate mapping, stage groups, ad IDs, IST dates, Momence truth overlay, reconciliation buckets, retention rate, funnel, studio×stage sums.');
