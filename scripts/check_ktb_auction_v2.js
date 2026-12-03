// Set NODE_PATH to the bundled node_modules when Playwright is not installed locally.
const {chromium} = require('playwright');
const {pathToFileURL} = require('url');
const path = require('path');
const assert = require('assert');

(async () => {
  const browser = await chromium.launch({headless:true, channel:'msedge'});
  try {
  const page = await browser.newPage({viewport:{width:1440,height:1000}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(path.resolve(__dirname,'../KTB_AUCTION_V2.html')).href);
  assert.equal(await page.evaluate(() => V2.planDisclosures.length), 10);
  assert.equal(await page.evaluate(() => V2.results.filter(r => r.t === 'comp' && r.src === 'MOFE').length), 86);
  assert.equal(await page.evaluate(() => V2.results.filter(r => r.t.startsWith('nc')).length), 106);
  assert.equal(await page.evaluate(() => V2.results.filter(r => r.synthetic).length), 0);
  assert.deepEqual(await page.evaluate(() => {
    const row=V2.results.find(r=>r.code==='MOEF:MOSF_000000000079771');
    return [row.d,row.nm,row.bid,row.wavg,row.par,row.nc];
  }),['2026-10-27','국고04500-4609',18300,4.155,43.5,3200]);
  assert(await page.evaluate(() => V2.results.filter(r=>r.t==='comp' && r.wavg==null).every(r=>r.hi==null && r.lo==null)));
  assert(await page.evaluate(() => !V2.results.some(r=>r.t==='comp' && r.nm.includes('00000-'))));
  assert.deepEqual(await page.evaluate(() => {
    const recent=RECENT_RESULTS.filter(r=>r.t==='comp');
    return [recent.length,recent[0].spr,recent.at(-1).spr,
      recent.every(r=>r.spr>=-1.8 && r.spr<=2.2 && r.demoFields.includes('spr')),
      RECENT_RESULTS.filter(r=>r.t!=='comp').every(r=>r.spr==null)];
  }),[11,0.6,0.5,true,true]);
  assert(await page.evaluate(() => MAT_MONTHLY_TREND['30Y'].spr.at(-1)===0.5));
  assert.equal(await page.evaluate(() => V2.ecosMarket.rate), 4.491);
  assert((await page.evaluate(() => V2.ncbTypes.reduce((sum, row) => sum + row.amt, 0))) > 0);
  assert((await page.locator('.footnote').innerText()).includes('P2 입찰결과'));
  const consistency = await page.evaluate(() => ({
    annual:V2.planYoy.every(row=>Math.abs(row.cy-V2.monthlyPlan[row.mat].cy.reduce((a,b)=>a+b,0))<0.01),
    net:V2.sdSeries.issue.every((value,i)=>Number.isFinite(value-V2.sdSeries.redeem[i]-V2.sdSeries.buyback[i]+V2.sdSeries.exchange[i])),
    ncb:V2.ncbRows.every(row=>row.won>=0 && row.ncomp>=0),
    spread:V2.results.filter(row=>row.t==='comp').every(row=>row.spr>=-1.8 && row.spr<=2.2)
  }));
  assert.deepEqual(consistency,{annual:true,net:true,ncb:true,spread:true});
  for (const tab of ['res','dmd','plan','sd','pd','auc']) {
    await page.locator(`#tabbar [data-scr="${tab}"]`).click();
    const text = await page.locator(`#scr-${tab}`).innerText();
    assert(text.length > 50, `${tab} is empty`);
    assert(!text.includes('NaN'), `${tab} contains NaN`);
    if (tab === 'sd') assert((await page.locator('#sdWFDetail').innerText()).includes('순공급 Net Supply'));
    if (tab === 'auc') assert((await page.locator('#blotBody').innerText()).includes('비경쟁'));
  }
  assert(await page.evaluate(() => [...document.querySelectorAll('#blotBody td[data-source="DEMO"]')]
    .every(cell=>cell.dataset.field==='auc.spread_vs_mts')));
  assert((await page.locator('#blotBody').innerText()).includes('18,300'));
  assert.deepEqual(errors, []);
  console.log('V2 browser check passed: 6 tabs, 86 official results, 106 noncompetitive rows, no synthetic auction results, no JavaScript errors');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1});
