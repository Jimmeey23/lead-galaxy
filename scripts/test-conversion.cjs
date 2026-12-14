const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const cache = new Map();
function load(file) {
  file = path.resolve(file);
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} }; cache.set(file, module);
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)((name) => name.startsWith('.') ? load(path.resolve(path.dirname(file), `${name}.ts`)) : require(name), module, module.exports);
  return module.exports;
}
(async () => {
  const { isEligibleConversionSale: eligible, firstConversionSale: first } = load('src/lib/conversion.ts');
  const base = { memberId: 'm1', date: '2026-10-10', value: 100, paymentStatus: 'succeeded', voided: false, category: 'Memberships', product: 'Monthly', paymentItem: 'Studio Monthly', membershipName: '' };
  assert.equal(eligible(base), true);
  for (const field of ['product', 'paymentItem', 'membershipName']) {
    for (const excluded of ['Newcomers 2 For 1', '2-for-1 package', 'Intro Pack', 'INTRO-PACK']) {
      assert.equal(eligible({ ...base, [field]: excluded }), false, `${field}: ${excluded}`);
    }
  }
  for (const field of ['product', 'paymentItem', 'membershipName'])
    for (const allowed of ['Copper & Cloves Single Class Package', 'Copper + Cloves Credit']) assert.equal(eligible({ ...base, [field]: allowed }), true, `${field}: ${allowed} counts`);
  for (const category of ['Retail', 'Retail - Apparel', 'Money Credits', 'money-credit']) assert.equal(eligible({ ...base, category }), false);
  for (const patch of [{ paymentStatus: 'pending' }, { paymentStatus: 'failed' }, { voided: true }, { value: 0 }, { value: -1 }, { date: null }, { date: '2026-02-31' }, { memberId: '' }]) assert.equal(eligible({ ...base, ...patch }), false);
  const sales = ['2026-10-12', '2026-10-09', '2026-10-10', '2026-10-11'].map((date) => ({memberId:'m1',date,value:100}));
  assert.equal(first('m1', '2026-10-10', sales).date, '2026-10-10');
  assert.equal(first('', '2026-10-10', sales), null);
  assert.equal(first('m1', null, sales), null);
  assert.equal(first('m1', '2026-10-12', sales).date, '2026-10-12');

  const trialSales = [
    { memberId: 'm1', date: '2026-10-10', value: 100, membershipNames: ['Studio Trial Membership'] },
    { memberId: 'm1', date: '2026-10-12', value: 500, membershipNames: ['Studio Monthly'] },
  ];
  assert.equal(first('m1', '2026-10-10', trialSales, ['studio-trial membership'], '2026-10-10').date, '2026-10-12');
  assert.equal(first('m1', '2026-10-10', trialSales.slice(0, 1), ['Studio Trial Membership'], '2026-10-10'), null);
  assert.equal(first('m1', '2026-10-10', [{ memberId: 'm1', date: '2026-10-10', value: 100, membershipNames: ['Copper + Cloves Credit'] }], ['Copper + Cloves Credit'], '2026-10-10'), null, 'Copper + Cloves product used for the trial visit does not convert');
  assert.equal(first('m1', '2026-10-10', [{ memberId: 'm1', date: '2026-10-11', value: 100, membershipNames: ['Copper + Cloves Credit'] }], ['Studio Single Class'], '2026-10-10').date, '2026-10-11', 'Copper + Cloves product not used for the trial converts');
  const repurchase = [
    { memberId: 'm1', date: '2026-10-10', value: 100, membershipNames: ['Studio Single Class'] },
    { memberId: 'm1', date: '2026-11-01', value: 1800, membershipNames: ['Studio Single Class'] },
  ];
  assert.equal(first('m1', '2026-10-10', repurchase, ['Studio Single Class'], '2026-10-10').date, '2026-11-01', 'Later repurchase of trial membership converts');
  assert.equal(first('m1', '2026-10-10', repurchase, ['Studio Single Class']).date, '2026-10-10', 'No trial visit date: nothing excluded');

  const { normalise, enrichWithCrossSheet } = load('src/lib/sheet.ts');
  const leads = normalise([
    ['ID', 'Member ID', 'Created At', 'Converted To Customer At', 'Conversion Status', 'Email', 'Stage Name'],
    ['lead1', 'm1', '2026-10-10', '2026-10-10', 'Not Converted', 'shared@example.com', ' Membership  SOLD '],
    ['lead2', 'm2', '2026-10-10', '2026-10-10', 'Converted', 'other@example.com'],
    ['lead3', '', '2026-10-10', '2026-10-10', 'Won', 'shared@example.com'],
    ['lead4', 'm1', '2026-10-13', '2026-10-12', 'Converted', 'shared@example.com', 'Trial Scheduled'],
  ]).leads;
  assert.ok(leads.every((l) => !l.converted && l.convertedAt === null && l.conversionStatus === 'Unverified'));
  const header = ['Member ID','Customer Email','Payment Value','Payment Status','Payment Date','Calculated Location','Sec. Is Voided','Payment Item','Cleaned Product','Cleaned Category','Sec. Membership Name'];
  const row = (date, product, category = 'Memberships') => ['m1','shared@example.com','100','succeeded',date,'Bandra','FALSE',product,product,category,'-'];
  const csv = [header, row('2026-10-09','Monthly'),row('2026-10-10','Monthly'),row('2026-10-11','2 For 1'),row('2026-10-11','Copper + Cloves Credit'),row('2026-10-11','Socks','Retail'),row('2026-10-11','Monthly'),row('2026-10-12','Monthly')].map((r)=>r.join(',')).join('\n');
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => new Response(csv);
    const salesMap = await load('src/lib/crossSheet.ts').fetchSalesAggs();
    assert.equal(salesMap.get('m1').purchases, 7, 'LTV/purchase totals retain existing scope');
    assert.equal(salesMap.get('m1').conversionSales.length, 6, 'only eligible sale evidence retained');
    enrichWithCrossSheet(leads, salesMap, new Map());
    assert.equal(leads[0].converted, true); assert.equal(leads[0].conversionStatus, 'Converted');
    assert.equal(leads[0].convertedAt, '2026-10-10'); assert.equal(leads[0].daysToConversion, 0);
    assert.equal(leads[0].won, true); assert.equal(leads[0].status, 'Won');
    const checkins = new Map([['m1',{memberId:'m1',checkedInDates:['2026-10-09','2026-10-11'],visits:2,firstVisit:'2026-10-09',lastVisit:'2026-10-11',trialVisits:0}]]);
    enrichWithCrossSheet(leads,salesMap,checkins);
    assert.equal(leads[0].tried,true); assert.equal(leads[0].trialCompletedAt,'2026-10-11');
    checkins.get('m1').checkedInDates.push('2026-10-10');
    enrichWithCrossSheet(leads,salesMap,checkins);
    assert.equal(leads[0].trialCompletedAt,'2026-10-10','Same-day checked-in visits count');
    assert.ok([leads[1], leads[3]].every((lead)=>!lead.tried), 'Trial requires a matching member and post-creation attendance');
    enrichWithCrossSheet(leads,salesMap,new Map(),false);
    assert.equal(leads[0].trialStatus,'Unverified');
    assert.equal(leads[0].converted,true, 'Check-ins outage does not suppress Sales conversion');
    assert.ok([leads[1], leads[3]].every((l) => !l.converted && l.convertedAt === null && l.conversionStatus === 'Not Converted'), 'No source-label fallbacks');
    assert.equal(leads[2].joinedBy, 'Email'); assert.equal(leads[2].converted, true, 'Email fallback when the lead has no Member ID');
    assert.equal(leads[0].joinedBy, 'Member ID');
    const emailOnly = new Map([['email:x@example.com', salesMap.get('m1')]]);
    const [l9] = normalise([['ID','Member ID','Created At','Email'],['lead9','m9','2026-10-10','X@example.com']]).leads;
    enrichWithCrossSheet([l9], emailOnly, new Map());
    assert.equal(l9.converted, true, 'Email fallback when the Member ID has no Sales rows');
    global.fetch = async () => new Response('Member ID,Email,Checked In,Date (IST)\nm1,shared@example.com,FALSE,2026-10-12\nm1,shared@example.com,TRUE,2026-10-09\nm1,shared@example.com,TRUE,2026-10-11');
    const attendance = await load('src/lib/crossSheet.ts').fetchCheckinAggs();
    assert.deepEqual(attendance.get('m1').checkedInDates,['2026-10-09','2026-10-11']);
    enrichWithCrossSheet(leads,salesMap,attendance);
    assert.equal(leads[0].trialCompletedAt,'2026-10-11');
    global.fetch = async () => new Response('Member ID,Email,Checked In,Date (IST),Payment Method Name,Cleaned Product\nm1,shared@example.com,TRUE,2026-10-10,Studio Monthly,Monthly');
    const trialAttendance = await load('src/lib/crossSheet.ts').fetchCheckinAggs();
    enrichWithCrossSheet(leads, salesMap, trialAttendance);
    assert.equal(leads[0].tried, true);
    assert.equal(leads[0].convertedAt, '2026-10-11', 'Trial-day purchase excluded; later repurchase of same membership converts');
    salesMap.get('m1').conversionSales = salesMap.get('m1').conversionSales.filter((s) => s.date <= '2026-10-10');
    enrichWithCrossSheet(leads, salesMap, trialAttendance);
    assert.equal(leads[0].converted, false, 'Purchase that paid for the trial visit cannot establish conversion');
    salesMap.get('m1').conversionSales.push({ memberId: 'm1', date: '2026-10-12', value: 500, membershipNames: ['Annual'] });
    enrichWithCrossSheet(leads, salesMap, trialAttendance);
    assert.equal(leads[0].convertedAt, '2026-10-12', 'A different eligible membership can establish conversion');
    // Trialled on 2 For 1 before the lead; 8-class pack bought on lead day and used that day converts.
    const [sanaya] = normalise([['ID','Member ID','Created At'],['lead10','m10','2026-11-23']]).leads;
    const s10 = new Map([['m10', { memberId: 'm10', email: '', purchases: 2, ltv: 0, firstSale: null, lastSale: null, byLocation: {}, raw: 2, succeeded: [],
      conversionSales: [{ memberId: 'm10', date: '2026-11-23', value: 13125, membershipNames: ['Studio 8 Class Package'] }] }]]);
    const c10 = new Map([['m10', { memberId: 'm10', email: '', checkedInDates: ['2026-11-16', '2026-11-20', '2026-11-23'], visits: 3, byLocation: {},
      checkedInMemberships: [{ date: '2026-11-16', names: ['Newcomers 2 For 1'] }, { date: '2026-11-20', names: ['Newcomers 2 For 1'] }, { date: '2026-11-23', names: ['Studio 8 Class Package'] }] }]]);
    enrichWithCrossSheet([sanaya], s10, c10);
    assert.equal(sanaya.converted, true, 'Pre-lead trial: first post-lead pack purchase converts');
    assert.equal(sanaya.convertedAt, '2026-11-23');
    // Bengaluru: 2-for-1 bought after the first trial class converts (Aparna C / Priyanshi Mahesh pattern); Mumbai does not.
    const mk = (id, host) => normalise([['ID','Member ID','Created At','Center'],[id,'m11','2026-11-02', host === 'b' ? 'Kenkere House, Bengaluru' : 'Supreme HQ, Bandra']]).leads[0];
    const s11 = new Map([['m11', { memberId: 'm11', email: '', purchases: 2, ltv: 0, firstSale: null, lastSale: null, byLocation: {}, raw: 2, succeeded: [],
      conversionSales: [{ memberId: 'm11', date: '2026-11-12', value: 1417.5, membershipNames: ['Studio Newcomer 2 for 1'], twoForOne: true }] }]]);
    const c11 = new Map([['m11', { memberId: 'm11', email: '', checkedInDates: ['2026-11-07', '2026-11-14'], visits: 2, byLocation: {},
      checkedInMemberships: [{ date: '2026-11-07', names: ['New Client Intro Pack'] }, { date: '2026-11-14', names: ['Studio Newcomer 2 for 1'] }] }]]);
    const blr = mk('lead11', 'b'), mum = mk('lead12', 'm');
    enrichWithCrossSheet([blr, mum], s11, c11);
    assert.equal(blr.converted, true, 'Bengaluru: 2-for-1 after first trial converts'); assert.equal(blr.convertedAt, '2026-11-12');
    assert.equal(mum.converted, false, 'Mumbai: 2-for-1 never converts');
    mum.hostId = '33905'; enrichWithCrossSheet([mum], s11, c11);
    assert.equal(mum.converted, false, 'Mumbai studio in the Bengaluru Momence account: 2-for-1 still excluded');
    enrichWithCrossSheet([blr], s11, new Map());
    assert.equal(blr.converted, false, 'Bengaluru: 2-for-1 with no prior trial class does not convert');
    c11.get('m11').checkedInDates = ['2026-11-12']; c11.get('m11').checkedInMemberships = [{ date: '2026-11-12', names: ['Studio Newcomer 2 for 1'] }];
    enrichWithCrossSheet([blr], s11, c11);
    assert.equal(blr.converted, false, 'Bengaluru: 2-for-1 that paid for the first trial class does not convert');
    global.fetch = async () => new Response('unexpected,headers\n1,2');
    await assert.rejects(load('src/lib/crossSheet.ts').fetchSalesAggs(), /schema changed/);
    global.fetch = async () => { throw new Error('transport failed'); };
    await assert.rejects(load('src/lib/crossSheet.ts').fetchSalesAggs(), /unavailable/);
  } finally { global.fetch = originalFetch; }
  console.log('PASS: exclusions, Member ID with email fallback, Copper + Cloves allowed unless trial membership, same-day sales, post-creation attendance, earliest eligible sale, source-label/email rejection, normalized flags/status/dates, unchanged purchase/LTV scope.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
