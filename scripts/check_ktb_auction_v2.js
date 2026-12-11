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
  assert(await page.evaluate(() => RESULTS.filter(r=>r.t==='comp' && !r.synthetic && !r.planned)
    .every(r=>BID_RATE_RANGE_BY_CODE[r.code]?.length===2)));
  assert.deepEqual(await page.evaluate(() => [
    BID_RATE_RANGE_BY_CODE['MOEF:MOSF_000000000078543'],
    BID_RATE_RANGE_BY_CODE['MOEF:MOSF_000000000079900']
  ]),[[3.950,4.535],[3.615,3.695]]);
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
  // Rollover dates use amount-weighted daily rates, with one observation per date.
  const dailyChecks=await page.evaluate(()=>{
    const old=RESULTS.find(r=>r.code==='MOEF:MOSF_000000000079902');
    const fresh=RESULTS.find(r=>r.code==='MOEF:MOSF_000000000079900');
    const days=bidToCoverByDate(fresh), day=days.at(-1);
    const sample=(code,nm,plan,bid,d='2026-01-01')=>({code,nm,plan,bid,d,t:'comp',mat:'3Y'});
    const a=sample('a','국고03000-2806',100,300);
    const b=sample('b','국고03250-2812',300,600);
    const weighted=bidToCoverByDate(a,[a,b]).at(-1).value;
    const missing=bidToCoverByDate(a,[a,{...b,bid:null}]).at(-1).value;
    const excluded=bidToCoverByDate(a,[a,{...b,t:'nc2'},{...b,d:'2026-01-02'},
      {...b,synthetic:true},{...b,planned:true}]).at(-1).value;
    return {sameDate:JSON.stringify(days)===JSON.stringify(bidToCoverByDate(old)),
      date:day.d,count:day.members.length,value:day.value,
      roles:day.members.map(x=>[x.auction.nm,x.role]),weighted,missing,excluded};
  });
  assert.equal(dailyChecks.sameDate,true);
  assert.equal(dailyChecks.date,'2026-11-09');
  assert.equal(dailyChecks.count,2);
  assert(Math.abs(dailyChecks.value-68670/22000*100)<1e-9);
  assert.deepEqual(dailyChecks.roles,[['국고03500-2906','old'],['국고03625-2912','new']]);
  assert.equal(dailyChecks.weighted,225);
  assert.equal(dailyChecks.missing,null);
  assert.equal(dailyChecks.excluded,300);
  // Click each bond on the same date: all series are identical, while the selected point and Spot change.
  const rolloverCharts=[];
  for(const code of ['MOEF:MOSF_000000000079900','MOEF:MOSF_000000000079902']){
    const index=await page.evaluate(code=>RESULTS.findIndex(r=>r.code===code),code);
    await page.locator(`#blotBody tr[data-ridx="${index}"]`).click();
    rolloverCharts.push(await page.evaluate(()=>{
      const chart=kpiTrendRefs.spk2, datasets=chart.data.datasets;
      const selectedSeries=datasets.find(ds=>ds.bondKey===trendBondKey(selectedAuction));
      const selectedPoint=selectedSeries.data.find(p=>p.auction===selectedAuction);
      return {labels:chart.data.labels,btcPoints:datasets.filter(ds=>ds.bondKey).map(ds=>({key:ds.bondKey,points:ds.data.map(p=>p.y)})),
        noAverage:datasets.every(ds=>ds.bondKey),
        spot:document.getElementById('spotBtc').textContent,meta:document.getElementById('trendBtcMeta').textContent,
        selectedStyle:selectedSeries.pointStyle({raw:selectedPoint}),selectedRadius:selectedSeries.pointRadius({raw:selectedPoint}),
        circleRadii:['spk2','spk3','spk4'].map(id=>{
          const series=kpiTrendRefs[id].data.datasets.find(ds=>ds.data.some(p=>p.role==='old'));
          return series.pointRadius({raw:series.data.find(p=>p.role==='old')});
        }),
        tooltip:chart.options.plugins.tooltip.callbacks.afterBody([{dataIndex:datasets[0].data.length-1,raw:datasets[0].data.at(-1)}]),
        tailPoints:kpiTrendRefs.spk3.data.datasets.map(ds=>({key:ds.bondKey,points:ds.data.map(p=>p.y)})),
        tailHasAverage:kpiTrendRefs.spk3.data.datasets.some(ds=>ds.label.includes('평균')),
        partialPoints:kpiTrendRefs.spk4.data.datasets.map(ds=>({key:ds.bondKey,points:ds.data.map(p=>p?.y ?? null)})),
        selectedPartial:document.getElementById('spotPartial').textContent};
    }));
  }
  assert.deepEqual(rolloverCharts[0].btcPoints,rolloverCharts[1].btcPoints);
  assert(rolloverCharts.every(x=>x.noAverage));
  assert.equal(rolloverCharts[0].spot,'321.3 %');
  assert.equal(rolloverCharts[1].spot,'303.0 %');
  assert.deepEqual(rolloverCharts.map(x=>x.selectedStyle),['triangle','circle']);
  assert.equal(rolloverCharts[0].selectedRadius,3);
  assert.equal(rolloverCharts[1].selectedRadius,3);
  assert(rolloverCharts.every(x=>x.circleRadii.every(radius=>radius===3)));
  assert(rolloverCharts[0].tooltip.join(' ').includes('312.1%'));
  assert(rolloverCharts[0].meta.includes('개 입찰일'));
  assert.deepEqual(rolloverCharts[0].tailPoints,rolloverCharts[1].tailPoints);
  assert.equal(rolloverCharts[0].tailHasAverage,false);
  assert.deepEqual(rolloverCharts[0].partialPoints,rolloverCharts[1].partialPoints);
  assert.equal(rolloverCharts[0].selectedPartial,'22.5 %');
  assert.equal(rolloverCharts[1].selectedPartial,'50.2 %');
  const windowCheck=await page.evaluate(()=>{
    const result=RESULTS.filter(r=>r.mat==='2Y' && r.t==='comp').at(-1);
    renderAucKPI(result);
    const days=bidToCoverByDate(result), chart=kpiTrendRefs.spk2;
    return {total:days.length,labels:chart.data.labels,expected:days.slice(-12).map(day=>day.d.slice(2)),
      noAverage:chart.data.datasets.every(ds=>ds.bondKey),
      tailLabels:kpiTrendRefs.spk3.data.labels,partialLabels:kpiTrendRefs.spk4.data.labels,
      tailSeriesOnly:kpiTrendRefs.spk3.data.datasets.every(ds=>ds.bondKey && ds.spanGaps===false),
      btcSeriesOnly:chart.data.datasets.filter(ds=>ds.bondKey).every(ds=>ds.spanGaps===false),
      btcScaleUnbounded:chart.options.scales.y.max==null,
      partialScale:[kpiTrendRefs.spk4.options.scales.y.min,kpiTrendRefs.spk4.options.scales.y.max],
      separateBonds:kpiTrendRefs.spk4.data.datasets.every(ds=>ds.data.every(p=>!p?.auction || trendBondKey(p.auction)===ds.bondKey))};
  });
  assert(windowCheck.total>=12);
  assert.equal(windowCheck.labels.length,12);
  assert.equal(new Set(windowCheck.labels).size,12);
  assert.deepEqual(windowCheck.labels,windowCheck.expected);
  assert.equal(windowCheck.noAverage,true);
  assert.deepEqual(windowCheck.tailLabels,windowCheck.expected);
  assert.deepEqual(windowCheck.partialLabels,windowCheck.expected);
  assert.equal(windowCheck.tailSeriesOnly,true);
  assert.equal(windowCheck.btcSeriesOnly,true);
  assert.equal(windowCheck.btcScaleUnbounded,true);
  assert.deepEqual(windowCheck.partialScale,[0,100]);
  assert.equal(windowCheck.separateBonds,true);
  const comparisonChecks=await page.evaluate(()=>{
    const first=RESULTS.find(r=>r.d==='2026-08-03' && r.nm==='국고03625-2809');
    const next=RESULTS.find(r=>r.d==='2026-08-31' && r.nm==='국고03625-2809' && r.t==='comp');
    const inspect=r=>{renderAucKPI(r);const base=previousMetricAuction(r);
      const cards=[['Btc','btc',1,1,'%','%p'],['Wavg','wavg',3,100,'%','bp'],
        ['Partial','partial',1,1,'%','%p'],['Tail','tail',1,1,'bp','bp'],['BidRange','range',1,1,'bp','bp']]
        .map(([id,metric,digits,multiplier,displayUnit,unit])=>{
          const value=auctionMetric(r,metric),prior=auctionMetric(base.auction,metric);
          return {text:document.getElementById('spot'+id+'Compare').textContent,
            newTagVisible:!document.getElementById('spot'+id+'NewTag').hidden,
            expected:prior==null?'미공시':prior.toFixed(digits)+displayUnit,
            delta:value==null||prior==null?null:(value-prior)*multiplier,unit};
        });
      return {same:base.sameBond,date:base.auction?.d,name:base.auction?.nm,cards};};
    return {first:inspect(first),next:inspect(next),none:previousMetricAuction(first,[first]).auction};
  });
  assert.equal(comparisonChecks.first.same,false);
  assert.equal(comparisonChecks.first.date,'2026-06-29');
  assert.equal(comparisonChecks.first.name,'국고03000-2803');
  assert.equal(comparisonChecks.next.same,true);
  assert.equal(comparisonChecks.next.date,'2026-08-03');
  for(const [check,prefix,tag] of [[comparisonChecks.first,'기존 종목 ',true],
    [comparisonChecks.next,'직전 ',false]]) for(const card of check.cards){
    assert.equal(card.newTagVisible,tag);
    assert(card.text.startsWith(prefix+card.expected));
    assert(!card.text.includes(check.name));
    assert(!card.text.includes(check.date));
    if(card.delta!=null) assert(card.text.includes(`${card.delta>0?'+':''}${card.delta.toFixed(1)}${card.unit}`));
  }
  assert.equal(comparisonChecks.none,null);
  assert(await page.evaluate(()=>['trendBtcLegend','trendTailLegend','trendPartialLegend'].every(id=>{
    const legend=document.getElementById(id),note=legend.querySelector('small');
    return Math.abs(note.getBoundingClientRect().right-legend.getBoundingClientRect().right)<2;
  })));
  const augustRoles=await page.evaluate(()=>{
    const old=RESULTS.find(r=>r.d==='2026-08-04' && r.nm==='국고03500-5603');
    const fresh=RESULTS.find(r=>r.d==='2026-08-04' && r.nm==='국고04500-5609');
    renderAucKPI(fresh);
    const day=bidToCoverByDate(fresh).at(-1);
    const chart=kpiTrendRefs.spk4;
    const display=auction=>{
      const series=chart.data.datasets.find(ds=>ds.bondKey===trendBondKey(auction));
      const point=series.data.find(p=>p.auction===auction);
      return {role:point.role,shape:series.pointStyle({raw:point}),value:point.y,
        label:chart.options.plugins.tooltip.callbacks.afterBody([{raw:point,dataIndex:chart.data.labels.length-1}]).join(' ')};
    };
    return {roles:day.members.map(x=>[x.auction.nm,x.role]),old:display(old),fresh:display(fresh)};
  });
  assert.deepEqual(augustRoles.roles,[['국고03500-5603','old'],['국고04500-5609','new']]);
  assert.deepEqual([augustRoles.old.shape,augustRoles.old.value],['circle',3.8]);
  assert.deepEqual([augustRoles.fresh.shape,augustRoles.fresh.value],['triangle',78.7]);
  assert(augustRoles.old.label.includes('국고03500-5603 (기존)'));
  assert(augustRoles.fresh.label.includes('국고04500-5609 (신규)'));
  const rolloverColors=await page.evaluate(()=>{
    const inspect=(date,oldName,newName)=>{
      const old=RESULTS.find(r=>r.d===date && r.nm===oldName);
      const fresh=RESULTS.find(r=>r.d===date && r.nm===newName);
      renderAucKPI(fresh);
      return ['spk2','spk3','spk4'].map(id=>{
        const chart=kpiTrendRefs[id];
        const style=auction=>{
          const ds=chart.data.datasets.find(item=>item.bondKey===trendBondKey(auction));
          const raw=ds.data.find(p=>p.auction===auction), ctx={raw,dataset:ds};
          return [ds.borderColor,ds.pointBackgroundColor(ctx),ds.pointBorderColor(ctx)];
        };
        return [style(old),style(fresh)];
      });
    };
    return [inspect('2026-08-03','국고03000-2803','국고03625-2809'),
      inspect('2026-08-04','국고03500-5603','국고04500-5609')];
  });
  for(const date of rolloverColors) for(const chart of date){
    assert.notEqual(chart[0][1],'transparent');
    assert.equal(chart[0][0],chart[0][2]);
    assert.equal(chart[1][0],chart[1][1]);
    assert.equal(chart[1][0],chart[1][2]);
    assert.notEqual(chart[0][0],chart[1][0]);
  }
  const threeBondColors=await page.evaluate(()=>{
    renderAucKPI(RESULTS.find(r=>r.d==='2026-08-03' && r.nm==='국고03625-2809'));
    return ['spk2','spk3','spk4'].map(id=>{
      const series=kpiTrendRefs[id].data.datasets;
      return {colors:series.map(ds=>ds.borderColor),keys:series.map(ds=>ds.bondKey),
        matches:series.every(ds=>ds.data.filter(p=>p.auction).every(raw=>{
          const ctx={raw,dataset:ds};
          return ds.pointBorderColor(ctx)===ds.borderColor &&
            ds.pointBackgroundColor(ctx)===(raw.role==='old'?uiColor('--panel'):ds.borderColor);
        }))};
    });
  });
  for(const chart of threeBondColors){
    assert.equal(chart.keys.length,3);
    assert.equal(new Set(chart.colors).size,3);
    assert.equal(chart.matches,true);
    assert.deepEqual(chart.colors,threeBondColors[0].colors);
  }
  assert(await page.evaluate(()=>[...document.querySelectorAll('#scr-auc .spot-new-tag')]
    .length===5 && [...document.querySelectorAll('#scr-auc .spot-new-tag')]
    .every(tag=>tag.textContent==='신규종목')));
  assert(await page.evaluate(()=>['trendBtcLegend','trendTailLegend','trendPartialLegend']
    .every(id=>!document.getElementById(id).querySelector('.bond-color-key') &&
      !document.getElementById(id).textContent.includes('국고'))));
  const outcomeChecks=await page.evaluate(()=>{
    const a={d:'2026-01-01',code:'a1',nm:'국고03000-2806',t:'comp',mat:'3Y',plan:100,bid:300,hi:3,wavg:3,par:0};
    const b={...a,code:'b1',nm:'국고03250-2812',plan:300,bid:600,hi:3.02,par:50};
    const zero=auctionMetric(a,'tail');
    const missing=auctionMetric({...b,hi:null},'tail');
    const later={...a,d:'2026-01-03',code:'a3',par:100};
    const raw=[a,{...a,d:'2026-01-02',code:'a2',par:null,hi:null,bid:null},later,{...b,d:later.d}];
    const days=bidToCoverByDate(later,raw);
    renderAuctionOutcomeTrend(days,[],later,'tail');
    const tailChart=kpiTrendRefs.spk3, tailDs=tailChart.data.datasets;
    const tailOld=tailDs.find(ds=>ds.bondKey===a.nm),tailFresh=tailDs.find(ds=>ds.bondKey===b.nm);
    const tailStyles=[tailFresh.pointStyle({raw:tailFresh.data[2]}),tailOld.pointStyle({raw:tailOld.data[2]})];
    const noTailAverage=tailDs.every(ds=>ds.bondKey);
    const tailTooltip=tailChart.options.plugins.tooltip.callbacks.afterBody([{dataIndex:2,raw:tailOld.data[2]}]);
    renderAuctionOutcomeTrend(days,[],later,'partial');
    const chart=kpiTrendRefs.spk4, series=chart.data.datasets;
    const old=series.find(ds=>ds.bondKey===a.nm), fresh=series.find(ds=>ds.bondKey===b.nm);
    const checks={zero,missing,tailStyles,noTailAverage,tailTooltip,
      tailOldValues:tailOld.data.map(p=>p.y),tailFreshValues:tailFresh.data.map(p=>p.y),
      seriesCount:series.length,oldValues:old.data.map(p=>p?.y ?? null),newValues:fresh.data.map(p=>p?.y ?? null),
      shapes:[old.pointStyle({raw:old.data[2]}),fresh.pointStyle({raw:fresh.data[2]})],
      highlight:old.pointRadius({raw:old.data[2]}),noGapBridging:series.every(ds=>ds.spanGaps===false)};
    renderAucKPI(RESULTS.find(r=>r.t.startsWith('nc')));
    checks.emptyCleared=kpiTrendRefs.spk2==null && kpiTrendRefs.spk3==null && kpiTrendRefs.spk4==null;
    renderAucKPI(RESULTS.filter(r=>r.t==='comp' && r.mat==='2Y').at(-1));
    return checks;
  });
  assert.equal(outcomeChecks.zero,0);
  assert.equal(outcomeChecks.missing,null);
  assert.deepEqual(outcomeChecks.tailStyles,['triangle','circle']);
  assert.equal(outcomeChecks.noTailAverage,true);
  assert.deepEqual(outcomeChecks.tailOldValues,[0,null,0]);
  assert(Math.abs(outcomeChecks.tailFreshValues[2]-2)<1e-9);
  assert(outcomeChecks.tailTooltip.join(' ').includes('2.0bp'));
  assert.equal(outcomeChecks.seriesCount,2);
  assert.deepEqual(outcomeChecks.oldValues,[0,null,100]);
  assert.deepEqual(outcomeChecks.newValues,[null,null,50]);
  assert.deepEqual(outcomeChecks.shapes,['circle','triangle']);
  assert.equal(outcomeChecks.highlight,3);
  assert.equal(outcomeChecks.noGapBridging,true);
  assert.equal(outcomeChecks.emptyCleared,true);
  assert.deepEqual(errors, []);
  console.log('V2 browser check passed: 6 tabs, 86 official results, 106 noncompetitive rows; per-bond BTC/tail/partial series, BTC previous-auction comparison, August 4 roles and missing values; no JavaScript errors');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1});
