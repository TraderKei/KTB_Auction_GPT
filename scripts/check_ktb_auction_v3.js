const assert = require("node:assert/strict");
const {pathToFileURL} = require("node:url");
const path = require("node:path");
const {chromium} = require("playwright");

(async () => {
  const browser = await chromium.launch({headless:true, channel:"msedge"});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:1050}});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(path.resolve(__dirname,"../KTB_AUCTION_V3.html")).href);
    const tabs = page.locator("#p2Tabs [role=tab]");
    assert.equal(await tabs.count(),7);
    assert(await page.evaluate(() => ["spk2","spk3","spk4"].every(id => Chart.getChart(id))));
    const headers = {};
    for (const type of ["comp","nc1","nc2","nc3","nc4","bb","ex"]) {
      await page.locator(`#p2-tab-${type}`).click();
      assert.equal(await page.locator("#p2Tabs [aria-selected=true]").getAttribute("data-type"),type);
      assert((await page.locator("#blotBody tr[data-p2-id]").count()) > 0,type);
      headers[type] = await page.locator("#p2Head").innerText();
    }
    assert(headers.nc1.includes("실배정액"));
    assert(headers.nc2.includes("행사율"));
    assert(headers.nc4.includes("발행금리"));
    assert(headers.bb.includes("대금지급일"));
    assert(headers.ex.includes("차액정산일"));

    await page.locator("#blotStart").selectOption("10");
    await page.locator(".calendar-month").selectOption("8");
    const buyback = page.locator('#calGrid button[data-p2-id="bb:2026-09-16:5"]');
    await buyback.click();
    assert.equal(await page.locator("#p2Tabs [aria-selected=true]").getAttribute("data-type"),"bb");
    assert.equal(await page.locator("#blotStart").inputValue(),"8");
    const buybackRow = page.locator('#blotBody tr[data-p2-id="bb:2026-09-16:5"]');
    assert((await buybackRow.innerText()).includes("23,960"));
    assert((await buybackRow.innerText()).includes("15,000"));
    const buybackDetail = buybackRow.locator("xpath=following-sibling::tr[1]");
    assert.equal(await buybackDetail.isVisible(),true);
    assert.equal(await buybackDetail.locator("tbody tr").count(),5);
    assert.equal(await buybackDetail.getByRole("link",{name:"공고 원문"}).count(),1);
    assert.equal(await buybackDetail.getByRole("link",{name:"결과 원문"}).count(),1);
    await buybackRow.getByRole("button").click();
    assert.equal(await buybackDetail.isVisible(),false);

    await page.locator('#calGrid button[data-p2-id="ex:2026-09-15:13"]').click();
    assert.equal(await page.locator("#p2Tabs [aria-selected=true]").getAttribute("data-type"),"ex");
    const exchange = page.locator("#blotBody tr.sel");
    assert((await exchange.innerText()).includes("국고04500-5609-3004"));
    assert((await exchange.locator("xpath=following-sibling::tr[1]").innerText()).includes("9,688.6"));

    await page.locator('#calGrid button[data-p2-id="nc3:2026-09-10:국고03500-2906"]').click();
    const noExercise = page.locator("#blotBody tr.sel");
    assert.equal(await noExercise.locator(".p2-status").innerText(),"행사 없음");
    assert((await noExercise.innerText()).includes("3,100"));
    assert((await page.locator('#blotBody [data-status="notHeld"]').count()) > 0);
    await page.locator("#p2-tab-nc1").click();
    assert.equal(await page.locator('#blotBody [data-status="unconfirmed"]').count(),0);
    assert((await page.locator('#blotBody [data-status="monthlyReviewed"]').count()) > 0);
    const retail = page.locator('#blotBody tr[data-p2-id="nc1:2026-09-07:국고03500-2906"]');
    assert((await retail.innerText()).includes("6,400"));
    await retail.getByRole("button").click();
    assert.equal(await retail.locator(".p2-status").innerText(),"월간 실적 대조 완료");
    assert((await retail.locator("xpath=following-sibling::tr[1]").innerText()).includes("원문 ‘–’ 표기"));
    assert.equal(await retail.locator("xpath=following-sibling::tr[1]").getByRole("link",{name:"월간 발행실적"}).count(),1);
    const monthlyReview = await page.evaluate(() => P2_ROWS.filter(r=>r.t==="nc1").map(r=>({
      review:r.monthlyReview, link:r.monthlyResult, amount:r.won
    })));
    assert(monthlyReview.every(r=>r.review && r.link.includes("#page=")));
    assert(monthlyReview.every(r=>!["-","–","—"].includes(r.review.raw) || r.amount==null));
    const inflation = page.locator('#blotBody tr[data-p2-id="nc1:2026-10-08:물가01125-3606"]');
    await inflation.getByRole("button").click();
    assert.equal(await inflation.locator(".p2-status").innerText(),"월간 실적 대조 완료");
    assert((await inflation.locator("xpath=following-sibling::tr[1]").innerText()).includes("별도 항목 없음"));

    await page.locator(".calendar-month").selectOption("7");
    await page.locator('#calGrid button[data-p2-id="nc2:2026-08-04:국고04500-5609"]').click();
    const option = page.locator("#blotBody tr.sel");
    assert.equal(await page.locator("#p2Tabs [aria-selected=true]").getAttribute("data-type"),"nc2");
    assert.equal(await option.locator(".p2-status").innerText(),"결과 확인");
    assert((await option.innerText()).includes("3,350"));
    assert((await option.innerText()).includes("1.5"));
    const optionDetail = option.locator("xpath=following-sibling::tr[1]");
    assert((await optionDetail.innerText()).includes("국고00000-5609"));
    assert((await optionDetail.getByRole("link",{name:"결과 원문",exact:true}).getAttribute("href")).includes("078903"));
    assert(await page.evaluate(() => P2_ROWS.filter(r=>["nc2","nc3"].includes(r.t))
      .every(r=>r.status!=="unconfirmed")));

    await page.locator(".calendar-month").selectOption("6");
    await page.locator('#calGrid button[data-p2-id="nc3:2026-07-03:국고03500-5603"]').click();
    assert.equal(await page.locator("#blotBody tr.sel .p2-status").innerText(),"행사 없음");
    assert((await page.locator("#blotBody tr.sel").innerText()).includes("3,600"));

    await page.locator(".calendar-month").selectOption("7");
    await page.locator('#calGrid button[data-p2-id="nc4:2026-08-28:국고03750-3312"]').click();
    assert.equal(await page.locator("#p2Tabs [aria-selected=true]").getAttribute("data-type"),"nc4");
    const recruit = page.locator("#blotBody tr.sel");
    assert((await recruit.innerText()).includes("4.215"));
    const groups = recruit.locator("xpath=following-sibling::tr[1]");
    assert.equal(await groups.locator("tbody tr").count(),2);
    assert.equal(await groups.getByRole("link").count(),3);

    await page.locator(".calendar-month").selectOption("11");
    await page.locator('#calGrid button[data-p2-id="comp:2026-12-07:MOEF:MOSF_000000000080156"]').click();
    assert.equal(await page.locator("#p2Tabs [aria-selected=true]").getAttribute("data-type"),"comp");
    assert((await page.locator("#blotBody tr.sel").innerText()).includes("17,450"));

    const balances = await page.evaluate(() => ({
      bad: P2_ROWS.filter(r=>["bb","ex"].includes(r.t) && r.bid!=null && r.children?.length &&
        (r.children.reduce((n,x)=>n+(x.bid??0),0)!==r.bid ||
         r.children.reduce((n,x)=>n+(x.won??0),0)!==r.won)),
      duplicate: P2_ROWS.length !== P2_BY_ID.size
    }));
    assert.deepEqual(balances.bad,[]);
    assert.equal(balances.duplicate,false);
    assert.deepEqual(errors,[]);
    console.log("V3 browser check passed: 7 tabs, calendar handoff, disclosure details, statuses and event totals.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode=1; });
