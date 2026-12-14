const P2_STATUS = {
  result: "결과 확인", noExercise: "행사 없음", notHeld: "미실시",
  unconfirmed: "결과 미확인", monthlyReviewed: "월간 실적 대조 완료", announced: "공고", monthly: "월간 계획"
};
const P2_TYPES = {comp:"경쟁", nc1:"비경쟁 I", nc2:"비경쟁 II", nc3:"비경쟁 III",
  nc4:"비경쟁 IV", bb:"매입", ex:"교환"};
const P2_LIST_FIELDS = {
  nc1:[["cap","배정 한도"],["won","실배정액"],["pay","납입일"]],
  nc2:[["cap","인수가능액"],["won","행사액"],["exerciseRate","행사율 (%)"],["count","기관 수"]],
  nc3:[["cap","인수가능액"],["won","행사액"],["exerciseRate","행사율 (%)"],["count","기관 수"]],
  nc4:[["plan","발행예정액"],["bid","응찰액"],["btc","응찰률 (%)"],["won","낙찰액"],["rate","발행금리 (%)"]],
  bb:[["targets","매입 대상"],["plan","매입예정액"],["bid","응찰액"],["btc","응찰률 (%)"],
    ["won","매입낙찰액"],["pay","대금지급일"]],
  ex:[["targets","매입 대상"],["plan","교환예정액"],["bid","응찰액"],["btc","응찰률 (%)"],
    ["won","교환낙찰액"],["pay","차액정산일"]]
};
const P2_DETAIL_FIELDS = {
  comp:[["singleRate","단일 낙찰금리 (%)"],["bidLo","응찰최저금리 (%)"],["bidHi","응찰최고금리 (%)"],["lo","최저낙찰금리 (%)"],
    ["hi","최고낙찰금리 (%)"],["tail","테일 (bp)"],["spr","민평대비 (bp)"],
    ["fill","예정액 충족률 (%)"],["pay","납입일"]],
  nc1:[["period","접수기간"],["cap","배정 한도"],["won","실배정액"],
    ["rateBasis","적용금리 기준"],["pay","납입일"],["monthlyReviewType","월간 실적 대조 결과"],
    ["resultNote","발행실적 표기"]],
  nc2:[["noticePeriod","공고 행사기간"],["noticeCap","공고 한도"],["combinedCap","공고 II·III 합산 한도"],
    ["noticeBondName","공고 당시 종목명"],["period","결과 행사기간"],["rateBasis","행사금리 기준"]],
  nc3:[["noticePeriod","공고 행사일시"],["noticeCap","공고 한도"],["period","결과 행사일시"],
    ["noticeBondName","공고 당시 종목명"],["rateBasis","행사금리 기준"]],
  nc4:[["pay","납입일"],["partial","부분낙찰률 (%)"]],
  bb:[["time","입찰일시"],["pay","대금지급일"],["resultNote","월간 계획"]],
  ex:[["time","입찰일시"],["pay","차액정산일"]]
};
const P2_EVENT_COLUMNS = [["name","매입 종목"],["maturityDate","만기일"],["coupon","표면금리 (%)"],
  ["bid","응찰액"],["bidLo","응찰최저 (%)"],["bidHi","응찰최고 (%)"],["bidAvg","응찰가평 (%)"],
  ["won","낙찰액"],["low","낙찰최저 (%)"],["high","낙찰최고 (%)"],["wavg","낙찰가평 (%)"],
  ["partial","부분낙찰률 (%)"]];
const P2_RECRUIT_COLUMNS = [["name","그룹별 종목코드"],["plan","예정액"],["bid","응찰액"],
  ["btc","응찰률 (%)"],["won","낙찰액"],["partial","부분낙찰률 (%)"]];
const P2_RATE_FIELDS = new Set(["wavg","singleRate","rate","bidLo","bidHi","bidAvg","low","high","lo","hi","coupon"]);
const P2_PERCENT_FIELDS = new Set(["btc","partial","exerciseRate","tail","spr","fill"]);
const P2_DISCLOSURE = "https://mofe.go.kr/st/fnancstats/detailTbFnancstatsView.do?bbsId=MOSFBBS_000000000049&menuNo=6050300&searchSn=";
const p2Escape = value => String(value ?? "").replace(/[&<>"']/g, ch =>
  ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));

function p2Maturity(name) {
  const maturities = new Set(RESULTS.filter(r => r.t === "comp" && r.nm === name).map(r => r.mat));
  return maturities.size === 1 ? [...maturities][0] : "—";
}

function p2Competitive(base) {
  const code = base.source_ref?.match(/MOSF_\d+/)?.[0];
  const bidRange = BID_RATE_RANGE_BY_CODE[base.code];
  const singleRate = base.mat === "50Y" && base.won != null
    ? base.singleRate ?? base.published ??
      (base.hi != null && base.hi === base.wavg && base.hi === base.lo ? base.hi : null)
    : null;
  const status = base.notice === "monthly" && base.d >= P2_SNAPSHOT.asOf ? "monthly"
    : base.notice || base.planned ? (base.d < P2_SNAPSHOT.asOf ? "unconfirmed" : "announced") : "result";
  return {...base, base, status, id:`comp:${base.d}:${base.code ?? base.nm}`,
    singleRate, wavg:base.mat === "50Y" ? singleRate : base.wavg,
    hi:base.mat === "50Y" ? null : base.hi, lo:base.mat === "50Y" ? null : base.lo,
    result:code ? P2_DISCLOSURE + code : null, time:base.bidTime,
    btc:base.plan > 0 && base.bid != null ? base.bid / base.plan * 100 : null,
    fill:base.plan > 0 && base.won != null ? base.won / base.plan * 100 : null,
    bidLo:base.bidLo ?? bidRange?.[0], bidHi:base.bidHi ?? bidRange?.[1], partial:base.par,
    tail:base.mat !== "50Y" && base.hi != null && base.wavg != null
      ? (base.hi - base.wavg) * 100 : null};
}

function p2Enrich(row) {
  const mat = row.mat ?? p2Maturity(row.nm);
  const linked = Boolean(row.notice && ["nc1","nc2","nc3"].includes(row.t));
  const issue = RESULTS.find(base => base.t === "comp" && base.d === (row.auctionDay ?? row.d) && base.nm === row.nm);
  const review = row.t === "nc1" ? row.monthlyReview : null;
  const dash = review && ["-","–","—"].includes(review.raw);
  const noSeparateColumn = review?.match === "noSeparateColumn";
  const monthlyReviewType = noSeparateColumn ? "별도 항목 없음"
    : dash ? "원문 ‘–’ 표기" : null;
  return {...row, mat, targetCount:row.children?.length,
    status:row.won == null && (dash || noSeparateColumn) ? "monthlyReviewed" : row.status,
    monthlyReviewType,
    exerciseRate:row.exerciseRate ?? (row.cap > 0 && row.won != null ? row.won / row.cap * 100 : null),
    btc:row.btc ?? (row.plan > 0 && row.bid != null ? row.bid / row.plan * 100 : null),
    rateBasis:linked ? "해당 경쟁입찰의 최고낙찰금리" : null,
    auctionResult:issue?.source_ref?.match(/MOSF_\d+/)?.[0],
    planned:row.status==="announced"};
}

const P2_ROWS = [
  ...RESULTS.filter(r => r.t === "comp" && !r.synthetic).map(p2Competitive),
  ...CAL_SCHEDULE.filter(r => !RESULTS.some(x => x.t==="comp" && x.d===r.d && x.nm===r.nm)).map(p2Competitive),
  ...P2_SNAPSHOT.rows.map(p2Enrich)
];
const P2_BY_ID = new Map(P2_ROWS.map(row => [row.id, row]));
let p2Active = "comp";
let p2Expanded = null;

function p2Value(field, value) {
  if (value == null || value === "") return "—";
  if (typeof value !== "number") return String(value);
  if (P2_RATE_FIELDS.has(field)) return value.toFixed(3);
  if (P2_PERCENT_FIELDS.has(field)) return value.toFixed(1);
  return value.toLocaleString("en-US");
}

function p2Name(row) {
  if (row.t === "ex" && row.issue?.name) return `${row.nm} · 발행 ${row.issue.name}`;
  return row.nm;
}

function p2Date(row) {
  if (row.monthOnly) return row.d.slice(0,7) + " (일자 미공고)";
  if (row.t === "nc2" && row.period) return row.period;
  if (row.t === "nc2" && row.noticePeriod) return row.noticePeriod;
  return row.end && row.end !== row.d ? `${row.d} ~ ${row.end}` : row.d;
}

function p2Link(url, label) {
  if (!url) return "";
  const link = new URL(url);
  if (link.protocol !== "https:" || !["mofe.go.kr","www.bok.or.kr","eiec.kdi.re.kr"].includes(link.hostname)) return "";
  return `<a href="${p2Escape(link.href)}" target="_blank" rel="noopener">${p2Escape(label)}</a>`;
}

function p2Children(row) {
  if (!row.children?.length) return "";
  const columns = row.t === "nc4" ? P2_RECRUIT_COLUMNS : P2_EVENT_COLUMNS;
  const header = columns.map(([,label]) => `<th scope="col">${label}</th>`).join("");
  const lines = row.children.map(child =>
    `<tr>${columns.map(([field]) => `<td>${p2Escape(p2Value(field, child[field]))}</td>`).join("")}</tr>`);
  return `<table><thead><tr>${header}</tr></thead><tbody>${lines.join("")}</tbody></table>`;
}

function p2Detail(row) {
  const metadata = [
    ["published","공고일"], ...P2_DETAIL_FIELDS[row.t],
    ...(row.issue ? [["issueRate","발행 종목 금리 (%)"],["issuePrice","발행 단가 (원)"]] : [])
  ].map(([name,label]) => {
    const value = name === "issueRate" ? p2Value("rate",row.issue.rate)
      : name === "issuePrice" ? p2Value("price",row.issue.price) : p2Value(name,row[name]);
    if (value === "—") return "";
    const sourceTag = name === "spr" ? " (모형)" : "";
    return `<span><b>${label}</b> ${p2Escape(value)}${sourceTag}</span>`;
  }).join("");
  const links = [p2Link(row.notice,"공고 원문"),p2Link(row.rateNotice,"발행금리 공고"),
    p2Link(row.result,"결과 원문"),p2Link(row.monthlyResult,"월간 발행실적"),
    p2Link(row.auctionResult && P2_DISCLOSURE+row.auctionResult,"연결 경쟁입찰 결과")]
    .filter(Boolean).join("");
  const content = `<div class="p2-meta">${metadata}</div>${p2Children(row)}<div class="p2-links">${links}</div>`;
  return metadata || links || row.children?.length ? content : "확인된 상세 공시가 없습니다.";
}

function renderBlotter() {
  const body = document.getElementById("blotBody");
  const competitive = p2Active === "comp";
  const fields = P2_LIST_FIELDS[p2Active] ?? [];
  const days = ["nc2","nc3"].includes(p2Active) ? "행사일·기간" : "입찰일·공고일";
  const showMat = p2Active !== "bb" && p2Active !== "ex";
  const header = ["상세",days,"종목·회차",...(showMat?["만기"]:[]),"상태",...fields.map(([,label]) => label)];
  document.getElementById("p2Head").innerHTML = competitive ? P2_COMPETITIVE_HEAD
    : `<tr>${header.map(label => `<th scope="col">${label}</th>`).join("")}</tr>`;
  const columnCount = competitive ? 17 : header.length;
  document.getElementById("p2Panel").setAttribute("aria-labelledby",`p2-tab-${p2Active}`);
  const from = BLOT_MONTHS[blotStartIdx], to = BLOT_MONTHS[blotEndIdx];
  const rows = P2_ROWS.filter(row => row.t === p2Active && row.d.slice(0,7) <= to &&
    (row.end ?? row.d).slice(0,7) >= from && (row.mat === "—" || activeMats.has(row.mat)))
    .sort((a,b) => b.d.localeCompare(a.d) || (competitive ? 0 : a.nm.localeCompare(b.nm)));
  body.innerHTML = rows.map(row => {
    const id = p2Escape(row.id), expanded = row.id === p2Expanded, selected = row.id === selectedAuction?.id;
    const detailId = p2Escape("p2-detail-" + encodeURIComponent(row.id));
    if (competitive) {
      return `<tr data-p2-id="${id}" class="${selected?"sel":""}">${p2CompetitiveCells(row,expanded,detailId)}</tr>
        <tr class="p2-detail" id="${detailId}" ${expanded?"":"hidden"}>
          <td colspan="${columnCount}">${expanded?p2Detail(row):""}</td></tr>`;
    }
    const values = fields.map(([field]) => `<td>${p2Escape(field === "targets" && row.targetCount != null
      ? `${row.targetCount}종목` : p2Value(field, row[field]))}</td>`).join("");
    return `<tr data-p2-id="${id}" class="${selected?"sel":""}">
      <td><button type="button" class="p2-expand" aria-label="${p2Escape(row.nm)} 상세"
        aria-expanded="${expanded}" aria-controls="${detailId}">${expanded?"▾":"▸"}</button></td>
      <td class="l">${p2Escape(p2Date(row))}</td><td class="l">${p2Escape(p2Name(row))}</td>
      ${showMat?`<td>${p2Escape(matLabel(row.mat))}</td>`:""}
      <td><span class="p2-status" data-status="${row.status}">${P2_STATUS[row.status]}</span></td>${values}</tr>
      <tr class="p2-detail" id="${detailId}" ${expanded?"":"hidden"}>
        <td colspan="${columnCount}">${expanded?p2Detail(row):""}</td></tr>`;
  }).join("") || `<tr><td colspan="${columnCount}" class="p2-empty">선택한 기간에 표시할 공시가 없습니다.</td></tr>`;
  if (competitive) {
    syncBlotterNameWidth();
    syncBlotterSticky();
  }
}

function setP2Tab(type) {
  p2Active = type;
  document.querySelectorAll("#p2Tabs [role=tab]").forEach(button => {
    const active = button.dataset.type === type;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
}

function initP2Tabs() {
  const tabs = document.getElementById("p2Tabs");
  tabs.innerHTML = Object.entries(P2_TYPES).map(([type,label]) => `
    <button type="button" class="chip" role="tab" id="p2-tab-${type}"
      data-type="${type}" aria-controls="p2Panel">${label}</button>`).join("");
  const changeTab = button => {
    setP2Tab(button.dataset.type);
    p2Expanded = selectedAuction?.t === p2Active ? selectedAuction.id : null;
    renderBlotter();
  };
  tabs.addEventListener("click", event => {
    const button = event.target.closest("[role=tab]");
    if (button) changeTab(button);
  });
  tabs.addEventListener("keydown", event => {
    const list = [...tabs.querySelectorAll("[role=tab]")];
    const current = list.indexOf(event.target);
    const target = {Home:0,End:list.length-1,ArrowLeft:(current+list.length-1)%list.length,
      ArrowRight:(current+1)%list.length}[event.key];
    if (current < 0 || target == null) return;
    event.preventDefault();
    changeTab(list[target]);
    list[target].focus();
  });
  document.getElementById("blotBody").addEventListener("click", event => {
    const line = event.target.closest("tr[data-p2-id]");
    if (!line) return;
    const row = P2_BY_ID.get(line.dataset.p2Id);
    p2Expanded = p2Expanded === row.id ? null : row.id;
    renderAucKPI(row);
    renderBlotter();
    if (event.target.closest("button")) p2RowElement(row)?.querySelector("button").focus({preventScroll:true});
  });
  setP2Tab(p2Active);
}

function p2RowElement(row) {
  return [...document.querySelectorAll("#blotBody tr[data-p2-id]")].find(element => element.dataset.p2Id === row.id);
}

function revealBlotterRecord(row) {
  const month = BLOT_MONTHS.indexOf(row.d.slice(0,7));
  if (month >= 0) {
    blotStartIdx = Math.min(blotStartIdx,month);
    blotEndIdx = Math.max(blotEndIdx,month);
    document.getElementById("blotStart").value = blotStartIdx;
    document.getElementById("blotEnd").value = blotEndIdx;
  }
  if (row.mat !== "—") activeMats.add(row.mat);
  const chips = [...document.querySelectorAll("#matFilter [data-m]")];
  chips.forEach(chip => chip.classList.toggle("on",activeMats.has(chip.dataset.m)));
  document.querySelector("#matFilter .chip-all").classList.toggle("on",chips.every(chip => chip.classList.contains("on")));
  setP2Tab(row.t);
  p2Expanded = row.id;
  renderAucKPI(row);
  renderBlotter();
  const element = p2RowElement(row);
  const scroller = document.querySelector("#aucBlotterPanel .p-body");
  if (element && scroller) {
    const current = element.getBoundingClientRect(), frame = scroller.getBoundingClientRect();
    if (current.top < frame.top || current.bottom > frame.bottom) scroller.scrollTop += current.top - frame.top;
    element.querySelector("button").focus({preventScroll:true});
  }
}
