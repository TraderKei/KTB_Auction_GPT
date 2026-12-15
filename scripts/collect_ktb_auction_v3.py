"""Build the P2 disclosure snapshot from public MOFE/BOK notices and results."""
from __future__ import annotations

import argparse
import html
import io
import hashlib
import json
import re
import time
from datetime import date, timedelta
from http.client import HTTPException
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from urllib.error import HTTPError

import pdfplumber

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "discovery/raw/moef"
MOFE = "https://mofe.go.kr"
BBS = "MOSFBBS_000000000049"
DETAIL = f"{MOFE}/st/fnancstats/detailTbFnancstatsView.do?bbsId={BBS}&menuNo=6050300&searchSn="
PLAN = f"{MOFE}/nw/nes/detailNesDtaView.do?menuNo=4010100&searchBbsId1=MOSFBBS_000000000028&searchNttId1="
AS_OF = date.today().isoformat()
NAME = r"(?:국고|물가)\s*\d{5}-\d{4}"
FULL_NAME = NAME + r"(?:-L?\d{1,4})?"
QTY = r"([\d,]+)"
MISSING = []


def plain(value):
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", value)).split())


def number(value):
    return int(value.replace(",", ""))


def match_value(pattern, text, convert=str):
    match = re.search(pattern, text)
    return convert(match[1]) if match else None


def dated(text, anchor=""):
    found = re.search(r"(?<!\d)(?:20)?(26)\s*[.\-]+\s*(\d{1,2})\s*[.\-]+\s*(\d{1,2})(?!\d)", text)
    if found:
        return date(2026, int(found[2]), int(found[3])).isoformat()
    found = re.search(r"(?<!\d)(\d{1,2})\s*\.\s*(\d{1,2})(?!\d)", text)
    return date(int(anchor[:4]), int(found[1]), int(found[2])).isoformat() if found and anchor else None


def body_of(page):
    return plain(html.unescape(re.search(r'id="cn"\s+value="([^"]*)"', page)[1]))


class Fetcher:
    def __init__(self, cache, revalidate=False):
        self.cache = cache
        cache.mkdir(parents=True, exist_ok=True)
        self.last = {}
        self.revalidate = revalidate
        self.seen = set()

    def get(self, url, name):
        target = self.cache / name
        if not target.exists() or (self.revalidate and url not in self.seen):
            print(f"원문 확인: {name}", flush=True)
            metadata = target.with_suffix(target.suffix + ".http.json")
            headers = {"User-Agent": "KTB-Auction disclosure source reader", "Connection": "close"}
            if target.exists() and metadata.exists():
                validators = json.loads(metadata.read_text(encoding="utf-8"))
                if validators.get("etag"):
                    headers["If-None-Match"] = validators["etag"]
                if validators.get("modified"):
                    headers["If-Modified-Since"] = validators["modified"]
            host = urlsplit(url).netloc
            time.sleep(max(0, 0.55 - (time.monotonic() - self.last.get(host, 0))))
            self.last[host] = time.monotonic()
            for attempt in range(2):
                try:
                    request = Request(url, headers=headers)
                    with urlopen(request, timeout=12) as response:
                        data = response.read()
                        validators = {"etag": response.headers.get("ETag"),
                                      "modified": response.headers.get("Last-Modified")}
                    break
                except HTTPError as error:
                    if error.code == 304 and target.exists():
                        self.seen.add(url)
                        return target.read_bytes()
                    raise
                except (OSError, HTTPException):
                    if attempt:
                        raise
                    time.sleep(0.75)
            if name.endswith(".pdf") and not data.startswith(b"%PDF"):
                raise ValueError("attachment is not a PDF")
            target.write_bytes(data)
            metadata.write_text(json.dumps(validators), encoding="utf-8")
        self.seen.add(url)
        return target.read_bytes()

    def page(self, url, name):
        return self.get(url, name).decode("utf-8", "replace")


def pdf_text(data):
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        return "\n".join(page.extract_text() or "" for page in pdf.pages)


def notice_pdf(fetch, link, key):
    known_pdfs = {
        "11064095": "ced92e33941147b8b013a32acab954d7/2/ba8c0f7484d54e4baea00b2d955b0b76.pdf",
        "10096603": "fc4b6aa5a78f4217a7e3e03f474cb052/2/08637fa238d34c72946e9077de3e0809.pdf",
    }
    if key in known_pdfs:
        return pdf_text(fetch.get("https://www.bok.or.kr/fileSrc/portal/" + known_pdfs[key], key + ".pdf"))
    try:
        page = fetch.page(link, key + ".html")
    except (OSError, HTTPException):
        page = fetch.page(f"https://www.bok.or.kr/portal/bbs/P0001794/view.do?menuNo=200364&nttId={key}", key + "-alt.html")
    pdf = re.search(r'href="([^"]+/fileSrc/[^"]+\.pdf[^"]*)"', page)
    if not pdf:
        pdf = re.search(r'href="([^"]*/fileSrc/[^"]+\.pdf[^"]*)"', page)
    if not pdf:
        raise ValueError("no PDF in BOK notice")
    url = html.unescape(pdf[1])
    return pdf_text(fetch.get(url if url.startswith("https://") else "https://www.bok.or.kr" + url, key + ".pdf"))


def result_pdf(fetch, key):
    known = {
        "079250": "sep-exchange-0904.pdf",
        "079348": "stage8-exchange-result-20260915.pdf",
        "079359": "stage8-buyback-result-20260916.pdf",
    }
    archived = RAW / known.get(key[-6:], f"hist-event-{key}.pdf")
    if archived.exists():
        return pdf_text(archived.read_bytes())
    page = fetch.page(DETAIL + key, key + ".html")
    links = list(re.finditer(r'href="([^"]*?/FileDown\.do[^"]*?)"[^>]*>\s*([^<]*?\.pdf)\b', page, re.I))
    if not links:
        raise ValueError("no PDF in MOFE result")
    path = html.unescape(links[0][1])
    return pdf_text(fetch.get(MOFE + re.sub(r";jsessionid=[^?]+", "", path), key + ".pdf"))


def date_line(text, label):
    return match_value(label + r"\s*:\s*([^\n]+)", text, str.strip)


def period_end(period, start):
    days = re.findall(r"(?<!\d)(\d{1,2}\.\d{1,2}\.?)\s*\(", period or "")
    return dated(days[-1], start) if days else start


def bond_rows(text):
    return [
        {"name": m[1].replace(" ", ""), "coupon": float(m[2]), "maturityDate": m[3].replace(".", "-").rstrip("-")}
        for m in re.finditer(rf"({FULL_NAME})\s+연\s*([\d.]+)%\s*(20\d{{2}}\.\d{{1,2}}\.\d{{1,2}}\.?)", text)
    ]


def event_notice(text, event_type, round_no, link, published):
    day_line = date_line(text, r"(?:매입|교환)입찰일")
    day = dated(day_line or "")
    if not day:
        raise ValueError("no auction date")
    pay_line = date_line(text, r"대금지급일" if event_type == "bb" else r"차액정산결제일")
    bonds = bond_rows(text.split("매입방법")[0])
    issue = bonds.pop(0) if event_type == "ex" and bonds else None
    return dict(t=event_type, d=day, nm=f"제{round_no}차 국고채 {'매입' if event_type == 'bb' else '교환'}",
                round=round_no, plan=match_value(r"(?:매입예정액\s*|교환예정금액\s*:\s*)?" + QTY + r"\s*억원", text, number),
                pay=dated(pay_line or ""), time=day_line, children=bonds, issue=issue, notice=link, published=published)


def event_result(text, event_type, round_no, day, key):
    if "낙찰결과" not in text or "응찰현황" not in text:
        raise ValueError("event result tables not found")
    _, response = text.split("응찰현황", 1)
    response, awards = response.split("낙찰결과", 1)
    bids = {}
    for m in re.finditer(rf"(?m)^\s*({FULL_NAME})\s+{QTY}\s+(-?\d+\.\d+)\s+(-?\d+\.\d+)\s+(-?\d+\.\d+)", response):
        bids[m[1].replace(" ", "")] = dict(bid=number(m[2]), bidLo=float(m[3]), bidHi=float(m[4]), bidAvg=float(m[5]))
    children = []
    for m in re.finditer(rf"(?m)^\s*({FULL_NAME})\s+{QTY}\s+([\d.]+)\s+(-?\d+\.\d+)\s+(-?\d+\.\d+)\s+(-?\d+\.\d+)", awards):
        name = m[1].replace(" ", "")
        children.append(dict(name=name, **bids.get(name, {}), won=number(m[2]), partial=float(m[3]),
                             low=float(m[4]), high=float(m[5]), wavg=float(m[6])))
    bid = match_value(r"응찰금액\s*[:：]\s*" + QTY + r"\s*억원", response, number)
    won = match_value(r"낙찰금액\s*[:：]\s*" + QTY + r"\s*억원", awards, number)
    if bid is None or won is None:
        raise ValueError("event result totals not found")
    if sum(b["bid"] for b in bids.values()) != bid or sum(b["won"] for b in children) != won:
        raise ValueError("event child amounts do not reconcile to totals")
    present = {row["name"] for row in children}
    children.extend(dict(name=name, **values) for name, values in bids.items() if name not in present)
    overview = text.split("응찰현황", 1)[0]
    issue_name = match_value(rf"발행대상\s*(?:국고채권?)?\s*({FULL_NAME})", overview, lambda s: s.replace(" ", ""))
    issue = dict(name=issue_name,
                 rate=match_value(r"발행대상종목\s*금리\s*:\s*([\d.]+)", awards, float),
                 price=match_value(r"발행대상종목\s*발행단가\s*:\s*([\d,.]+)", awards, lambda s: float(s.replace(",", "")))) if issue_name else None
    dates = [dated(match[0]) for match in re.finditer(r"['’]?26\.+\d{1,2}\.+\d{1,2}", overview)]
    settlement = next((value for value in dates if value and value > day), None)
    plan = match_value(QTY + r"\s*억원", overview, number)
    if plan is None:
        plan = match_value(r"(\d+(?:\.\d+)?)\s*조원", overview, lambda s: round(float(s) * 10000))
    return dict(t=event_type, d=day, nm=f"제{round_no}차 국고채 {'매입' if event_type == 'bb' else '교환'}",
                round=round_no, plan=plan, pay=settlement, bid=bid, won=won, result=DETAIL + key, children=children, issue=issue,
                time=match_value(r"(\d{1,2}:\d{2}\s*[~∼]\s*\d{1,2}:\d{2})", overview),
                btc=match_value(r"응찰률\s*([\d.]+)%", response, float), status="result")


def parse_noncomp(page, key, published):
    body = body_of(page)
    headers = list(re.finditer(r"<\s*비경쟁인수\s*(Ⅱ|Ⅲ)[^>]*>", body))
    rows = []
    for i, header in enumerate(headers):
        kind = "nc2" if header[1] == "Ⅱ" else "nc3"
        section = body[header.end():headers[i + 1].start() if i + 1 < len(headers) else len(body)]
        period = match_value(r"행사일시\s*:\s*(.+?)\s*ㅇ\s*종목명", section)
        day = dated(period or "", published)
        if not day:
            continue
        end = period_end(period, day)
        pattern = rf"({NAME})(?:\([^)]*\))?\s*:\s*(행사\s*없음|{QTY}\s*억원\s*(?:\((\d+)개\))?)(.*?)(?=\s*-\s*(?:국고|물가)|$)"
        for m in re.finditer(pattern, section):
            amount = number(m[3]) if m[3] else 0
            rows.append(dict(t=kind, d=day, nm=m[1].replace(" ", ""), end=end, period=period,
                             won=amount, count=int(m[4]) if m[4] else None,
                             cap=match_value(r"인수가능금액\s*" + QTY + r"\s*억원", m[5], number),
                             exerciseRate=match_value(r"의\s*([\d.]+)%\s*인수", m[5], float),
                             status="result" if amount else "noExercise", result=DETAIL + key))
    if re.search(r"비경쟁인수\s*Ⅲ.{0,80}?(?:시행하지\s*않음|실시하지\s*않음|미시행|미실시)", body):
        rows.extend(dict(t="nc3", d=row["d"], nm=row["nm"], status="notHeld", result=DETAIL + key)
                    for row in list(rows) if row["t"] == "nc2")
    if not rows:
        raise ValueError("no noncompetitive result rows")
    return rows


def issue_notice(text, title, link, published):
    compact = re.sub(r"[ \t]+", "", text.split("<별첨>")[0])
    auction = re.search(r"입찰일:([^\n]+)", compact)
    day = dated(auction[1]) if auction else None
    name = re.search(NAME, title)
    if not day or not name:
        return []
    name = name[0].replace(" ", "")
    rows = []
    general = re.search(r"일반인입찰([^\n]*\n[\s\S]*?)(?=\n\(\d\)|$)", compact)
    if general:
        cap = match_value(r"배정금액:" + QTY + r"억원", general[1], number)
        if cap is not None:
            pay = match_value(r"대금납입일:([^\n]+)", general[1])
            rows.append(dict(t="nc1", d=day, nm=name, cap=cap, pay=dated(pay or ""),
                             period=f"{published} ~ 입찰 전일", notice=link, published=published))
    dealers = re.search(r"\n\(\d\)전문딜러비경쟁인수([\s\S]*?)(?=\n\(\d\)|$)", compact)
    if dealers:
        terms = dealers[1]
        when = match_value(r"행사일:([^\n]+)", terms)
        when_day = dated(when or "") or day
        cap = match_value(r"배정금액:" + QTY + r"억원", terms, number)
        strip_cap = match_value(r"스트립비경쟁인수" + QTY + r"억원포함", terms, number)
        rows.append(dict(t="nc2", d=when_day, end=period_end(when, when_day),
                         auctionDay=day, nm=name, notice=link, published=published,
                         noticePeriod=when, noticeCap=cap if strip_cap is None else None, combinedCap=cap if strip_cap is not None else None))
        strip_when = match_value(r"단,?스트립비경쟁인수:([^\n]+)", terms)
        strip_day = dated(strip_when or "", day)
        if strip_day and strip_cap is not None:
            rows.append(dict(t="nc3", d=strip_day, auctionDay=day, nm=name, notice=link,
                             published=published, noticePeriod=strip_when, noticeCap=strip_cap))
    return rows


def parse_recruitment(text, key, published):
    starts = list(re.finditer(r"발행종목\s*:\s*\(그룹\s*I\)\s*(" + FULL_NAME +
                              r")\s*\(그룹\s*II\)\s*(" + FULL_NAME + ")", text))
    day = dated(text, published)
    mat = None
    rows = []
    for i, start in enumerate(starts):
        pre = text[:start.start()]
        tenors = re.findall(r"<\s*(\d+)년물\s*>", pre)
        if tenors:
            mat = tenors[-1] + "Y"
        segment = text[start.end():starts[i + 1].start() if i + 1 < len(starts) else len(text)]
        groups = [{"name": start[1]}, {"name": start[2]}]
        values = {}
        for field, label, pattern, conv in [
            ("plan", "입찰금액", QTY, number), ("bid", "응찰금액", QTY, number),
            ("btc", r"응\s*찰\s*률", r"([\d.]+)", float), ("won", "낙찰금액", QTY, number),
            ("partial", "부분낙찰률", r"([\d.]+)", float),
        ]:
            m = re.search(label + r"\s*:\s*" + pattern + r"(?:억원|%)\s*\(그룹\s*I\s*:\s*" +
                          pattern + r"(?:억원|%),\s*그룹\s*II\s*:\s*" + pattern, segment)
            if m:
                values[field] = conv(m[1])
                groups[0][field], groups[1][field] = conv(m[2]), conv(m[3])
        values["rate"] = match_value(r"발행금리\s*:\s*([\d.]+)%", segment, float)
        rows.append(dict(t="nc4", d=day or published, nm="-".join(start[1].split("-")[:2]), mat=mat,
                         children=groups, status="result", result=DETAIL + key, **values))
    if not rows or any(not all(k in r for k in ("plan", "bid", "won")) for r in rows):
        raise ValueError("recruitment result groups not found")
    return rows


def parse_competitive(text, key, day):
    name = re.search(rf"(\d+)년물\s*\(({NAME})\)", text)
    plan = match_value(r"입찰금액\s*:.*?" + QTY + r"\s*억원", text, number)
    won = match_value(r"낙찰금액\s*:\s*" + QTY + r"\s*억원", text, number)
    if not name or plan is None or won is None:
        raise ValueError("competitive result missing name, plan or amount")
    band = re.search(r"응찰금리\s*:\s*([\d.]+)\s*[~∼]\s*([\d.]+)%", text)
    single_rate = (match_value(r"(?<!평균)낙찰금리\s*:\s*([\d.]+)%", text, float)
                   if name[1] == "50" else None)
    source_ref = "MOEF:" + key
    return dict(d=day, t="comp", nm=name[2].replace(" ", ""), mat=name[1] + "Y", plan=plan, won=won,
                bid=match_value(r"응찰금액\s*:\s*" + QTY + r"\s*억원", text, number),
                hi=match_value(r"최고낙찰금리\s*:\s*([\d.]+)%", text, float),
                lo=match_value(r"최저낙찰금리\s*:\s*([\d.]+)%", text, float),
                wavg=match_value(r"가중평균낙찰금리\s*:\s*([\d.]+)%", text, float),
                singleRate=single_rate,
                par=match_value(r"부분낙찰률\s*:\s*([\d.]+)%", text, float),
                bidLo=float(band[1]) if band else None, bidHi=float(band[2]) if band else None,
                bidTime=match_value(r"(\d{1,2}:\d{2}\s*[~∼]\s*\d{1,2}:\d{2})", text),
                code=source_ref, source_ref=source_ref, src="MOFE", seq="—", demoFields=[])


def posts(page):
    for row in re.findall(r"<tr\b.*?</tr>", page, re.S):
        link = re.search(r'fn_egov_(?:updateView|select)\(["\'](MOSF_\d+)["\']\);[^>]*>(.*?)</a>', row, re.S)
        if link:
            yield link[1], plain(link[2]), dated(plain(row))


def merge_event(notice, result):
    merged = {**notice, **{k: v for k, v in result.items() if v is not None}}
    meta = {row["name"]: row for row in notice.get("children", [])}
    for row in result.get("children", []):
        meta[row["name"]] = {**meta.get(row["name"], {}), **row}
    if meta:
        merged["children"] = list(meta.values())
    if notice.get("issue") or result.get("issue"):
        merged["issue"] = {**(notice.get("issue") or {}), **{k: v for k, v in (result.get("issue") or {}).items() if v is not None}}
    return merged


def safe(label, fn, default=None):
    try:
        return fn()
    except (ValueError, OSError, HTTPException, AttributeError, TypeError, IndexError) as error:
        MISSING.append(f"{label}: {error}")
        return default


def monthly_nc1_report(data, source):
    """Read only the labeled I column, using date/name coordinates to keep rows aligned."""
    entries = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            title = re.search(r"2026년\s*(\d+)월\s*국고채\s*발행\s*실적", page.extract_text() or "")
            if not title:
                continue
            for table in page.find_tables():
                extracted = table.extract()
                header = extracted[0]
                index = next((i for i, cell in enumerate(header)
                              if cell and re.search(r"인수\s*\([ⅠI]\)", cell)), None)
                if index is None:
                    continue
                cell = table.rows[0].cells[index]
                if cell is None or not re.search(r"입찰일", str(extracted[:2])):
                    raise ValueError("monthly I column or date header missing")
                words = page.crop(table.bbox).extract_words()
                names = [w for w in words if re.search(NAME, w["text"])]
                days = [w for w in words if re.fullmatch(r"['’]?26\.\d{1,2}\.\d{1,2}\.?", w["text"])]
                for day_word in days:
                    nearby = [w for w in names if w["x0"] < day_word["x0"] and
                              abs(w["top"] - day_word["top"]) < 12]
                    values = [w["text"] for w in words if cell[0] <= w["x0"] < cell[2] and
                              abs(w["top"] - day_word["top"]) < 2]
                    if len(nearby) != 1 or len(values) != 1:
                        raise ValueError("monthly row coordinates are ambiguous")
                    name = re.search(NAME, nearby[0]["text"])[0].replace(" ", "")
                    entries.append(dict(d=dated(day_word["text"]), nm=name, raw=values[0],
                                        month=f"2026-{int(title[1]):02d}", page=page.page_number))
    if not entries:
        raise ValueError("monthly nominal I table not found")
    return dict(source=source, sha256=hashlib.sha256(data).hexdigest(), entries=entries)


def apply_monthly_nc1(rows, reports):
    for row in rows:
        if row["t"] != "nc1" or row.get("won") is not None:
            continue
        exact, provisional = [], []
        for report in reports:
            for entry in report["entries"]:
                if entry["d"] != row["d"]:
                    continue
                if entry["nm"] == row["nm"]:
                    exact.append((report, entry))
                elif row["nm"].startswith("국고00000-") and entry["nm"][-4:] == row["nm"][-4:]:
                    provisional.append((report, entry))
        matches = exact or provisional
        if len(matches) == 1:
            report, entry = matches[0]
            raw = entry["raw"]
            row.update(monthlyResult=report["source"] + f'#page={entry["page"]}',
                       monthlyReview=dict(month=entry["month"], page=entry["page"], bondName=entry["nm"],
                                          raw=raw, match="exact" if exact else "provisionalCoupon"))
            row["resultNote"] = f'{entry["month"]} 발행실적 · {entry["nm"]} · 비경쟁 I 원문 표기 ‘{raw}’'
            if re.fullmatch(r"(?:\d{1,3}(?:,\d{3})+|\d+)", raw):
                row.update(won=number(raw), status="result")
        elif row["nm"].startswith("물가"):
            # These reports have a separate inflation-linked table without an I column.
            month = row["d"][:7]
            matching_reports = [r for r in reports if any(e["month"] == month for e in r["entries"])]
            if len(matching_reports) == 1:
                report = matching_reports[0]
                entry = next(e for e in report["entries"] if e["month"] == month)
                row.update(monthlyResult=report["source"] + f'#page={entry["page"]}',
                           monthlyReview=dict(month=month, page=entry["page"], raw=None, match="noSeparateColumn"),
                           resultNote=f"{month} 발행실적의 물가연동국고채 표에는 비경쟁 I 실배정액 별도 열 없음")


def reconcile_monthly_nc1(fetch, rows):
    sources = [
        ("MOSF_000000000078010", RAW / "hist-plan-06-MOSF_000000000078010.pdf"),
        ("MOSF_000000000078353", RAW / "hist-plan-07-MOSF_000000000078353.pdf"),
        ("MOSF_000000000078773", RAW / "hist-plan-08-MOSF_000000000078773.pdf"),
        ("MOSF_000000000079143", RAW / "sep-plan-attachment.pdf"),
        ("MOSF_000000000079518", RAW / "plan-attachment.body"),
        ("MOSF_000000000079801", None),
        ("MOSF_000000000080077", None),
    ]
    reports = []
    for key, archived in sources:
        source = PLAN + key
        if archived and archived.exists():
            data = archived.read_bytes()
        else:
            page = fetch.page(source, key + "-plan.html")
            link = re.search(r'href="([^"]*?/FileDown\.do[^"]*?)"[^>]*>\s*([^<]*?\.pdf)\b', page, re.I)
            if not link:
                raise ValueError(f"{key}: monthly PDF missing")
            url = MOFE + re.sub(r";jsessionid=[^?]+", "", html.unescape(link[1]))
            data = fetch.get(url, key + "-plan.pdf")
        reports.append(monthly_nc1_report(data, source))
    apply_monthly_nc1(rows, reports)
    return reports


def apply_noncomp_results(rows, results):
    """Match pending options to a unique official result by type, date and bond."""
    reconciled = []
    for row in rows:
        if row["t"] not in ("nc2", "nc3") or row["status"] != "unconfirmed":
            continue
        candidates = [result for result in results if result["t"] == row["t"] and result["d"] == row["d"] and
                      (result["nm"] == row["nm"] or
                       (row["nm"].startswith("국고00000-") and result["nm"][-4:] == row["nm"][-4:]))]
        if len(candidates) != 1:
            continue
        result = candidates[0]
        if row.get("end") and result.get("end") != row["end"]:
            continue
        if row["nm"] != result["nm"]:
            row["noticeBondName"] = row["nm"]
        previous_id = row["id"]
        row.update({key: value for key, value in result.items() if value is not None})
        row["id"] = f'{row["t"]}:{row["d"]}:{row["nm"]}'
        reconciled.append(dict(previousId=previous_id, id=row["id"], result=row["result"]))
    if len({row["id"] for row in rows}) != len(rows):
        raise ValueError("duplicate option rows after reconciliation")
    return reconciled


def reconcile_noncomp(fetch, rows):
    pending = [row for row in rows if row["t"] in ("nc2", "nc3") and row["status"] == "unconfirmed"]
    if not pending:
        return []
    parsed = {}
    sources = []
    names = {row["nm"][-4:] for row in pending}
    for page_no in range(1, 17):
        page = fetch.page(f"{MOFE}/st/fnancstats/ktb50201.do?pageIndex={page_no}", f"recheck-nc-list-{page_no}.html")
        for key, title, published in posts(page):
            if "비경쟁인수 결과" not in title or not any(name in title for name in names):
                continue
            # Titles include the exercise start date, while publication occurs after exercise.
            if not published or not min(row["d"] for row in pending) <= published <= max(row.get("end", row["d"]) for row in pending):
                continue
            body = fetch.page(DETAIL + key, key + "-recheck.html")
            for result in parse_noncomp(body, key, published):
                parsed[(result["t"], result["d"], result["nm"])] = result
            sources.append(dict(url=DETAIL + key, sha256=hashlib.sha256(body.encode("utf-8")).hexdigest(),
                                text=body_of(body)))
    changes = apply_noncomp_results(rows, list(parsed.values()))
    used = {entry["result"] for entry in changes}
    return [dict(**source, matchedIds=[entry["id"] for entry in changes if entry["result"] == source["url"]])
            for source in sources if source["url"] in used]


def collect(fetch, snapshot, since=None):
    catalog = {}
    # Recent results extend the 1–10 month source snapshot.
    for p in range(1, 17):
        page = fetch.page(f"{MOFE}/st/fnancstats/ktb50201.do?pageIndex={p}", f"result-list-{p}.html")
        entries = list(posts(page))
        if since and p == 1 and not entries:
            raise ValueError("최근 입찰결과 목록을 해석하지 못했습니다")
        catalog.update((key, (title, day)) for key, title, day in entries
                       if day and day <= AS_OF and (not since or day >= since))
        if since and entries and all(day and day < since for _, _, day in entries):
            break
    records = []
    competition = []
    for key, (title, day) in list(catalog.items()):
        if "비경쟁인수 결과" in title:
            records.extend(safe(key, lambda: parse_noncomp(fetch.page(DETAIL + key, key + ".html"), key, day), []))
        elif (since or day > "2026-12-01") and re.search(NAME, title) and "경쟁입찰 결과" in title:
            latest = safe(key, lambda: parse_competitive(body_of(fetch.page(DETAIL + key, key + ".html")), key, day))
            if latest:
                competition.append(latest)
    sources = {row["result"] for row in records}
    for item in snapshot["noncomp"]:
        key = item["source_ref"].rsplit(":", 1)[-1]
        if DETAIL + key in sources:
            continue
        paths = [RAW / f"hist-noncomp-{key}.body", RAW / f"sep-noncomp-{key[-6:]}.body"]
        archived = next((path for path in paths if path.exists()), None)
        page = archived.read_text(encoding="utf-8") if archived else safe(key, lambda: fetch.page(DETAIL + key, key + ".html"))
        parsed = safe(key, lambda: parse_noncomp(page, key, item["month"]), []) if page else []
        records.extend(parsed)
        parsed_keys = {(r["t"], r["nm"]) for r in parsed}
        for part in item["parts"]:
            kind, name = part["auction_type"], part["source_name"]
            if (kind, name) not in parsed_keys:
                records.append(dict(t=kind, nm=name, d=dated(part["exercise_period"], item["month"]) or item["month"],
                                    period=part["exercise_period"], won=part["amount"], count=part["institution_count"],
                                    status="result" if part["amount"] else "noExercise", result=DETAIL + key))

    events = {}
    for item in snapshot["events"]:
        key = item["event_key"].rsplit(":", 1)[-1]
        text = safe(key, lambda: result_pdf(fetch, key))
        title = catalog.get(key, ("", ""))[0] or (text or "").split("\n", 1)[0]
        event_type = item["event_type"].lower()
        round_no = match_value(r"제\s*(\d+)\s*차", title, int)
        day = item["event_date"]
        data = safe(key, lambda: event_result(text, event_type, round_no, day, key)) if text and round_no else None
        events[(event_type, round_no, day)] = data or dict(
            t=event_type, d=day, nm=title or item["target_desc"], round=round_no,
            won=item["amount"], result=DETAIL + key, status="result")
        catalog.pop(key, None)
    for key, (title, day) in catalog.items():
        event_type = "bb" if "국고채 매입" in title else "ex" if "국고채 교환" in title else None
        round_no = match_value(r"제\s*(\d+)\s*차", title, int)
        if not event_type or not round_no:
            continue
        event_key = (event_type, round_no, day)
        text = safe(key, lambda: result_pdf(fetch, key))
        if text:
            data = safe(key, lambda: event_result(text, event_type, round_no, day, key))
            if data:
                events[event_key] = data

    recruit = []
    page = fetch.page(f"{MOFE}/st/fnancstats/ktb50601.do?bbsId={BBS}&menuNo=6050300", "recruit-list.html")
    recruit_rates = {}
    for key, title, day in posts(page):
        if not day or not day.startswith("2026-") or day > AS_OF or (since and day < since):
            continue
        if "발행금리 공고" in title:
            recruit_rates[day] = DETAIL + key
        elif "입찰결과" in title:
            recruit.extend(safe(key, lambda: parse_recruitment(body_of(fetch.page(DETAIL + key, key + ".html")), key, day), []))
    for r in recruit:
        r["rateNotice"] = recruit_rates.get(r["d"])

    for p in range(1, 4):
        page = fetch.page(f"{MOFE}/st/fnancstats/ktb50101.do?bbsId=MOSFBBS_000000000028&menuNo=4010100&pageIndex={p}", f"plan-list-{p}.html")
        for key, title, day in posts(page):
            if day and day.startswith("2026-") and day <= AS_OF and (not since or day >= since) and "모집 방식 비경쟁인수" in title and "미실시" in title:
                recruit.append(dict(t="nc4", d=day, nm=day[:7] + " 모집 발행", status="notHeld", notice=PLAN + key))
    # Direct policy releases that may be omitted from the ministry's issuance-plan subcategory.
    for day, link in [
        ("2026-03-19", "https://eiec.kdi.re.kr/policy/materialView.do?num=278246"),
        ("2026-06-18", PLAN + "MOSF_000000000078252"),
        ("2026-07-16", PLAN + "MOSF_000000000078602"),
        ("2026-09-22", PLAN + "MOSF_000000000079416"),
        ("2026-10-22", "https://eiec.kdi.re.kr/policy/materialView.do?num=288461"),
    ]:
        if not since and not any(r["d"].startswith(day[:7]) for r in recruit):
            recruit.append(dict(t="nc4", d=day, nm=day[:7] + " 모집 발행", status="notHeld", notice=link))

    notices = [("https://www.bok.or.kr/portal/bbs/P0001794/view.do?menuNo=200364&nttId=10096603",
                "2026년 2월 국고채권 모집 발행 공고", "2026-02-24")]
    if since:
        notices = []
    for p in range(1, 11):
        page = fetch.page(f"https://ktb.moef.go.kr/isuNdReprchsPblanc.do?pageIndex={p}", f"notice-list-{p}.html")
        page_dates = []
        for row in re.findall(r"<tr\b.*?</tr>", page, re.S):
            m = re.search(r"popup\('(https://www\.bok\.or\.kr/portal/[^']+)'\)[^>]*>(.*?)</a>", row, re.S)
            if not m:
                continue
            title, day = plain(m[2]), dated(plain(row))
            if day:
                page_dates.append(day)
            if day and day <= AS_OF and (not since or day >= since) and re.search(r'국고채권 (?:발행공고|매입 공고|교환 공고|모집 발행 공고)', title) and "외국환" not in title:
                notices.append((html.unescape(m[1]), title, day))
        if since and page_dates and max(page_dates) < since:
            break
        if since and p == 1 and not page_dates:
            raise ValueError("최근 발행공고 목록을 해석하지 못했습니다")
    print(f"{len(set(notices))} official BOK notice entries", flush=True)
    issue_rows = []
    for i, (link, title, published) in enumerate(sorted(set(notices))):
        key = match_value(r"nttId=(\d+)", link)
        if i % 15 == 0:
            print(f"Notice {i + 1}/{len(set(notices))}", flush=True)
        text = safe(key, lambda: notice_pdf(fetch, link, key))
        if not text:
            continue
        if "모집 발행 공고" in title:
            day = dated(date_line(text, r"입\s*찰\s*일") or "")
            pay = dated(date_line(text, r"대금\s*납입일") or "")
            matched = [r for r in recruit if r["d"] == day]
            for record in matched:
                record.update(notice=link, pay=pay, published=published)
            if day and not matched:
                recruit.append(dict(t="nc4", d=day, nm=title, pay=pay, published=published,
                                    plan=match_value(r"합\s*계[^\n]*?" + QTY + r"억원", text, number),
                                    children=bond_rows(text), notice=link))
        elif "매입 공고" in title or "교환 공고" in title:
            kind = "bb" if "매입 공고" in title else "ex"
            seq = match_value(r"제\s*(\d+)\s*차", title, int)
            parsed = safe(key, lambda: event_notice(text, kind, seq, link, published))
            if parsed:
                event_key = kind, seq, parsed["d"]
                events[event_key] = merge_event(parsed, events.get(event_key, {}))
        else:
            issue_rows.extend(safe(key, lambda: issue_notice(text, title, link, published), []))

    for notice in issue_rows:
        candidates = [r for r in records if r["t"] == notice["t"] and r["d"] == notice["d"] and
                      (r["nm"] == notice["nm"] or (notice["nm"][2:7] == "00000" and r["nm"][-4:] == notice["nm"][-4:]))]
        if len(candidates) == 1:
            candidate = candidates[0]
            candidate.update({k: v for k,v in notice.items() if candidate.get(k) is None and v is not None})
        else:
            records.append(notice)
    rows = records + recruit + list(events.values())
    if not since and not any(row["t"] == "bb" and row["d"].startswith("2026-12") for row in rows):
        rows.append(dict(t="bb", d="2026-12-01", monthOnly=True, nm="12월 국고채 매입 계획",
                         plan=2000, status="monthly", notice=PLAN + "MOSF_000000000080077",
                         published="2026-11-26", resultNote="월간 계획 기준 2·3·5년 경과종목 대상. 입찰일은 별도 공고."))
    for row in rows:
        row.setdefault("status", "announced" if (row.get("end") or row["d"]) >= AS_OF else "unconfirmed")
        row["id"] = f'{row["t"]}:{row["d"]}:{row.get("round") or row["nm"]}'
    unique = {row["id"]: {k: v for k,v in row.items() if v is not None} for row in rows}
    return sorted(unique.values(), key=lambda r: (r["d"], r["t"], r["nm"]), reverse=True), competition


def merge_incremental(previous, rows, competition):
    result = dict(previous)
    for field, incoming in (("rows", rows), ("competition", competition)):
        key = (lambda row: row["id"]) if field == "rows" else (lambda row: row["code"])
        merged = {key(row): dict(row) for row in previous.get(field, [])}
        refreshed_results = {row["result"] for row in incoming if row.get("result")}
        incoming_ids = {key(row) for row in incoming}
        # A corrected result can rename or remove a row within the same disclosure.
        merged = {identity: row for identity, row in merged.items()
                  if identity in incoming_ids or row.get("result") not in refreshed_results}
        for row in incoming:
            identity = key(row)
            # Preserve verified historical annotations that are absent from a fresh notice.
            merged[identity] = (merge_event(merged.get(identity, {}), row)
                                if row.get("t") in ("bb", "ex")
                                else {**merged.get(identity, {}), **row})
        result[field] = sorted(merged.values(), key=lambda row: (row["d"], row.get("t", ""), row["nm"]), reverse=True)
    # Checking the site alone must not create a new data revision.
    if any(result.get(field) != sorted(previous.get(field, []),
           key=lambda row: (row["d"], row.get("t", ""), row["nm"]), reverse=True)
           for field in ("rows", "competition")):
        result["asOf"] = AS_OF
    else:
        return previous
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", required=True, type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "data/ktb-v3-p2.json")
    parser.add_argument("--strict", action="store_true", help="Fail if any official source cannot be read.")
    parser.add_argument("--incremental", action="store_true", help="Merge recent disclosures into the existing snapshot.")
    parser.add_argument("--reconcile-nc1-only", action="store_true",
                        help="Reconcile missing I amounts in the existing V3 snapshot only.")
    parser.add_argument("--reconcile-nc23-only", action="store_true",
                        help="Reconcile pending II/III options against official result disclosures.")
    args = parser.parse_args()
    output = args.output
    fetch = Fetcher(args.cache, revalidate=args.incremental)
    if args.incremental:
        previous = json.loads((ROOT / "data/ktb-v3-p2.json").read_text(encoding="utf-8"))
        since = (date.fromisoformat(previous["asOf"]) - timedelta(days=30)).isoformat()
        print(f"증분 확인: {since} 이후 공고 (기존 자료 보존)", flush=True)
        rows, competition = collect(fetch, {"noncomp": [], "events": []}, since=since)
        result = merge_incremental(previous, rows, competition)
    elif args.reconcile_nc1_only or args.reconcile_nc23_only:
        result = json.loads(output.read_text(encoding="utf-8"))
    else:
        snapshot = json.loads((ROOT / "data/ktb-v2-source.json").read_text(encoding="utf-8"))
        rows, competition = collect(fetch, snapshot)
        result = dict(asOf=AS_OF, rows=rows, competition=competition)
        result["nc23Reconciliation"] = reconcile_noncomp(fetch, result["rows"])
    if args.incremental:
        pass
    elif args.reconcile_nc23_only:
        sources = {source["url"]: source for source in result.get("nc23Reconciliation", [])}
        sources.update({source["url"]: source for source in reconcile_noncomp(fetch, result["rows"])})
        result["nc23Reconciliation"] = list(sources.values())
    else:
        result["monthlyNc1Reports"] = reconcile_monthly_nc1(fetch, result["rows"])
    if args.strict and MISSING:
        raise RuntimeError("공식 자료 수집 실패: " + "; ".join(MISSING))
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f'{len(result["rows"])} saved records to {output.name}', flush=True)
    print("\n".join(MISSING), flush=True)


if __name__ == "__main__":
    main()
