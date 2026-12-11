# V3 입찰 공고·결과 블로터

`KTB_AUCTION_V3.html`을 저장소에서 직접 엽니다. P2에는 경쟁, 비경쟁 I~IV, 매입, 교환 탭이 있습니다. 캘린더 칩을 누르면 해당 탭과 상세 행이 열립니다. 기간 또는 만기 필터로 숨긴 행도 캘린더에서 선택하면 볼 수 있습니다.

V3의 P2는 2026-12-11 기준 공시 스냅샷을 사용합니다. 재정경제부 입찰결과와 모집 방식 결과·금리 공시, 한국은행 입찰공고 및 첨부 표를 연결했습니다. 매입·교환은 회차별 합계를 목록에 표시하고 종목별 금액과 금리는 상세에 표시합니다. 비경쟁 II·III의 인수가능액과 기관 수는 결과에 공개된 값을 사용합니다. I의 배정 한도는 확인된 공고에서 가져오며 실배정액이 발표되지 않은 항목은 빈값입니다. 게시판 범위나 첨부 접근 제한으로 일부 과거 공고 링크와 공고 값은 비어 있습니다. 행사 없음과 미실시는 원문 확인을 기준으로 표시합니다.

## 재생성

공시 데이터를 갱신할 때만 수집기를 실행합니다. 기존 JSON으로 화면을 다시 만드는 데 네트워크는 필요하지 않습니다.

```powershell
python scripts/collect_ktb_auction_v3.py --cache <캐시-폴더>
node scripts/build_ktb_auction_v3.js
node scripts/check_ktb_auction_v3.js
```

수집기에는 `pdfplumber`가 필요합니다. 브라우저 검증은 Playwright와 Microsoft Edge를 사용합니다. V3 빌더는 `KTB_AUCTION_V2.html`을 입력으로 읽고, `data/ktb-v3-p2.json`과 `scripts/ktb_auction_v3_p2.js`를 새 HTML에 포함합니다.
