// Rebuild the standalone V3 page from the checked-in V2 page and V3 disclosures.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
let page = read('KTB_AUCTION_V2.html');
const snapshot = JSON.parse(fs.readFileSync(process.argv[2] || path.join(root, 'data/ktb-v3-p2.json'), 'utf8'));
const p2Script = read('scripts/ktb_auction_v3_p2.js');
// Use V2's actual header and cell template so competitive display stays in sync.
const competitiveHeader = page.match(/<table class="blot" id="blotter">\s*<thead>([\s\S]*?)<\/thead>/)?.[1];
const competitiveCells = page.match(/function renderBlotter\(\)[\s\S]*?tr.innerHTML = `([\s\S]*?)`;/)?.[1];
if (!competitiveHeader || !competitiveCells) throw new Error('V2 competitive table unavailable');
const competitiveName = '<button type="button" class="p2-expand p2-comp-name" ' +
  'aria-label="${p2Escape(r.nm)} 상세" aria-expanded="${expanded}" aria-controls="${detailId}">' +
  '${p2Escape(r.nm)}</button>';
const wavgSource = "data-source=\"${r.demoFields?.includes('wavg')?'DEMO':'MOEF_KTB'}\"";
const wavgValue = '${r.wavg!=null?r.wavg.toFixed(3):"-"}';
if (!competitiveCells.includes(wavgSource) || !competitiveCells.includes(wavgValue))
  throw new Error('V2 weighted-rate cell unavailable');
const competitiveSingleCells = competitiveCells
  .replace(wavgSource, "data-source=\"${r.singleRate!=null?'DERIVED':r.demoFields?.includes('wavg')?'DEMO':'MOEF_KTB'}\"")
  .replace(wavgValue, wavgValue + '${r.singleRate!=null?` <span class="p2-single-rate" title="공표된 단일 낙찰금리">단일</span>`:""}');
const competitiveRenderer = 'const P2_COMPETITIVE_HEAD = ' + JSON.stringify(competitiveHeader) + ';\n' +
  'function p2CompetitiveCells(r, expanded, detailId) {\n' +
  '  const a=AT[r.t], btc=r.btc, fillRate=r.fill, tail=r.tail;\n' +
  '  const bidRange=r.bidLo!=null && r.bidHi!=null ? [r.bidLo,r.bidHi] : null;\n' +
  '  return `' + competitiveSingleCells.replace('${r.nm}', competitiveName) + '`;\n}\n';

function replace(start, end, value) {
  const from = page.indexOf(start);
  const to = end == null ? from + start.length : page.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error('V2 anchor unavailable: ' + start);
  page = page.slice(0, from) + value + page.slice(to);
}

const css = `
#p2Tabs{display:flex;gap:4px;flex-wrap:wrap;min-width:0}
#p2Tabs button{font:inherit;white-space:nowrap;padding:5px 8px;border-radius:3px}
#scr-auc #aucBlotterPanel #p2Tabs button[aria-selected="true"]{background:var(--accent);color:#fff;border-color:var(--accent)}
#blotter .p2-expand{color:var(--accent);background:none;border:none;cursor:pointer;padding:1px 3px}
#blotter .p2-comp-name{color:inherit;font:inherit;padding:0;text-align:inherit}
#blotter .p2-detail>td{padding:8px 10px;text-align:left;white-space:normal;background:var(--bg-1)}
#blotter .p2-detail table{border-collapse:collapse;margin:6px 0;width:100%;min-width:0}
#blotter .p2-detail th,#blotter .p2-detail td td{position:static;padding:4px 6px}
.p2-status{font-size:10px;white-space:nowrap}
.p2-status[data-status="unconfirmed"]{color:var(--warn)}
.p2-single-rate{font-size:9px;color:var(--accent);white-space:nowrap}
.p2-meta{display:flex;flex-wrap:wrap;gap:4px 14px;margin:3px 0 6px}
.p2-meta span,.p2-links a{white-space:nowrap}
.p2-links{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:5px}
.p2-empty{text-align:center!important;color:var(--tx-mut);padding:14px!important}
`;
replace('</style>', null, css + '</style>');
replace('<title>', '</title>', '<title>KTB TERMINAL V3 — 국고채 발행·입찰 정보단말');
replace('let activeTypes = new Set(Object.keys(AT));', null, '');
const today = new Date();
replace('const TODAY = { y:2026, m:11, d:3 };', null,
  `const TODAY = { y:${today.getFullYear()}, m:${today.getMonth()}, d:${today.getDate()} };\n` +
  'const currentMonth = TODAY.y+"-"+String(TODAY.m+1).padStart(2,"0");\n' +
  'const latestP2Month = P2_SNAPSHOT.rows.map(row=>row.d.slice(0,7)).sort().at(-1) || currentMonth;\n' +
  'const maxMonth = latestP2Month > currentMonth ? latestP2Month : currentMonth;\n' +
  'const DATA_MAX = {y:+maxMonth.slice(0,4),m:+maxMonth.slice(5,7)-1};');
replace('            /* 공시 확인일 2026-12-03 — 0-based month */', null, '            /* 0-based month */');
replace('const BLOT_MONTHS = [...new Set(RESULTS.map(r=>r.d.slice(0,7)))].sort();', null,
  'const BLOT_MONTHS = Array.from({length:(DATA_MAX.y-2026)*12+DATA_MAX.m+1}, (_, index)=>ymStr(2026+Math.floor(index/12),index%12));');
page = page.replaceAll('max = asIdx(TODAY)', 'max = asIdx(DATA_MAX)')
  .replaceAll('max = TODAY.y*12+TODAY.m', 'max = DATA_MAX.y*12+DATA_MAX.m')
  .replaceAll('TODAY.y-DATA_MIN.y+1', 'DATA_MAX.y-DATA_MIN.y+1');
replace('        <div class="filtergrp" id="typeFilter">', '        <div class="filtergrp" id="matFilter">',
  '        <div id="p2Tabs" role="tablist" aria-label="입찰 유형"></div>\n');
replace('>입찰 결과 블로터</h3>', null, '>입찰 공고·결과 블로터</h3>');
replace('        <table class="blot" id="blotter">', '      </div>\n    </div>\n    </div>',
  '        <div id="p2Panel" role="tabpanel"><table class="blot" id="blotter">\n' +
  '          <thead id="p2Head"></thead><tbody id="blotBody"></tbody>\n        </table></div>\n');
replace('const monthEvents = RESULTS.concat(CAL_SCHEDULE)', null, 'const monthEvents = P2_ROWS');
replace('!r.synthetic && r.notice!=="elapsed"', null, '!r.synthetic && !r.monthOnly && r.status!=="notHeld"');
replace('["입찰 완료",r=>!r.notice&&!r.planned&&!r.synthetic],', null,
  '["결과 확인",r=>["result","noExercise"].includes(r.status)],');
replace('["공고된 예정",r=>r.notice==="announced"||(!r.notice&&r.planned)],', null,
  '["공고",r=>r.status==="announced"],\n    ["월간 실적 대조 완료",r=>r.status==="monthlyReviewed"],\n    ["결과 미확인",r=>r.status==="unconfirmed"],');
replace('["월간 계획",r=>r.notice==="monthly"]', null, '["월간 계획",r=>r.status==="monthly"]');
replace('  document.getElementById("calSummary").textContent = summary.join(" · ") || "일정 없음";', null,
  `  const calSummary = document.getElementById("calSummary");
  calSummary.textContent = summary.join(" · ") || "일정 없음";
  if (ymPrefix.startsWith("2026-12") && !P2_ROWS.some(row=>row.d.startsWith("2026-12") &&
      ["nc1","nc2","nc3","nc4"].includes(row.t) && row.status!=="notHeld")) {
    const source = document.createElement("a");
    source.href = "https://www.mofe.go.kr/nw/nes/detailNesDtaView.do?menuNo=4010100&searchBbsId1=MOSFBBS_000000000028&searchNttId1=MOSF_000000000080077";
    source.target = "_blank"; source.rel = "noopener";
    source.textContent = "비경쟁인수 옵션 미시행(공식 계획)";
    calSummary.append(" · ",source);
  }`);
replace('      const status = r.notice===', '    });\n    if(evs.length)', `      const status = P2_STATUS[r.status];
      const stateClass = r.status==="monthly" ? "monthly" : r.status==="announced" ? "planned" : "";
      const description = [a.ko,r.nm,r.d,status].join(" · ");
      cell += \`<button type="button" class="ev \${stateClass}\${r===selectedAuction?" selected":""}" data-p2-id="\${p2Escape(r.id)}" title="\${p2Escape(description)}" aria-label="\${p2Escape(description)}">\${label}</button>\`;
`);
replace('  g.querySelectorAll(".ev").forEach(e=>', '\n}\n/* 월 네비게이터', `  g.querySelectorAll(".ev").forEach(button=>button.addEventListener("click",()=>{
    const record = P2_BY_ID.get(button.dataset.p2Id);
    revealBlotterRecord(record);
    document.getElementById("calMessage").textContent = \`\${record.d} · \${AT[record.t].ko} · \${record.nm} · \${P2_STATUS[record.status]}\`;
  }));
`);
const data = JSON.stringify(snapshot).replace(/[<\u2028\u2029]/g, char =>
  '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
replace('const RESULTS = V2.results.concat(RECENT_RESULTS);', null,
  'const P2_SNAPSHOT = ' + data + ';\n' +
  `const RESULTS = V2.results.concat(RECENT_RESULTS, P2_SNAPSHOT.competition ?? []);
/* Missing competitive spreads are deterministic screen examples, never observed KOFIA yields. */
RESULTS.filter(row=>row.t==="comp").forEach((row,index)=>{
  if (row.spr!=null || !(row.plan>0) || row.bid==null || row.won==null) return;
  const btc=row.bid/row.plan;
  const tailBp=row.hi!=null && row.wavg!=null ? (row.hi-row.wavg)*100 : 0;
  row.spr=+Math.max(-1.8,Math.min(2.2,
    0.6-0.7*(btc-2.5)+0.15*tailBp+0.12*Math.sin(index*1.7))).toFixed(1);
  row.demoFields ??= [];
  if (!row.demoFields.includes("spr")) row.demoFields.push("spr");
});`);
replace('/* ---------- P2 블로터 ---------- */', '/* 선택 회차 이전의 확정 경쟁입찰만 비교한다.', '');
page = page.replace('wireFilterGroup("typeFilter", "t", activeTypes);', 'initP2Tabs();');
replace('    const record=+e.dataset.ridx', '  const a = r && AT[r.t];', `    e.classList.toggle("selected",e.dataset.p2Id===selectedAuction?.id);
  });
  document.querySelectorAll("#blotBody tr[data-p2-id]").forEach(row=>
    row.classList.toggle("sel",row.dataset.p2Id===selectedAuction?.id));
  r = r?.base ?? r;
`);
replace('renderCal(); renderBlotter();\nrenderDict();', null,
  'selectedAuction = P2_ROWS.find(row => row.base === selectedAuction) || null;\nrenderCal(); renderBlotter();\nrenderDict();');
page = page.replaceAll('KTB TERMINAL v2', 'KTB TERMINAL v3')
  .replace('v2 데이터 기준 ·', 'v3 공시 스냅샷 ·')
  .replace('id="v2-source-banner"', 'id="v3-source-banner"');
replace('/* ---------- P1 캘린더 ---------- */', null, competitiveRenderer + p2Script + '\n');
fs.writeFileSync(process.argv[3] || path.join(root, 'KTB_AUCTION_V3.html'), page);
