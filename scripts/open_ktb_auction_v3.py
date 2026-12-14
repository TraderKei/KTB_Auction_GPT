"""Refresh the standalone V3 disclosure snapshot before opening the page."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "data/ktb-v3-p2.json"
PAGE = ROOT / "KTB_AUCTION_V3.html"


def refresh() -> bool:
    with tempfile.TemporaryDirectory(prefix="ktb-v3-", dir=ROOT) as temporary:
        work = Path(temporary)
        candidate = work / "snapshot.json"
        print("공식 입찰 공고·결과 확인 중...", flush=True)
        collected = subprocess.run([sys.executable, str(ROOT / "scripts/collect_ktb_auction_v3.py"),
                                    "--cache", str(work / "cache"), "--output", str(candidate), "--strict"],
                                   cwd=ROOT, capture_output=True, text=True)
        if collected.returncode:
            raise RuntimeError(collected.stderr.strip().splitlines()[-1] if collected.stderr.strip()
                               else f"수집기 종료 코드 {collected.returncode}")
        print(collected.stdout, end="", flush=True)
        new_data = json.loads(candidate.read_text(encoding="utf-8"))
        old_data = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
        if new_data == old_data:
            print("새 공시 데이터가 없습니다.", flush=True)
            return False
        built = work / "KTB_AUCTION_V3.html"
        subprocess.run(["node", str(ROOT / "scripts/build_ktb_auction_v3.js"),
                        str(candidate), str(built)], cwd=ROOT, check=True)
        if not built.is_file() or built.stat().st_size < 1000:
            raise RuntimeError("V3 화면 생성에 실패했습니다")
        candidate.replace(SNAPSHOT)
        built.replace(PAGE)
        print("새 공시를 반영했습니다.", flush=True)
        return True


def main() -> int:
    try:
        refresh()
    except Exception as error:
        print(f"자동 갱신 실패: {error}", file=sys.stderr, flush=True)
        print("기존 V3 화면을 엽니다. 위 오류를 확인해 주세요.", file=sys.stderr, flush=True)
    webbrowser.open(PAGE.as_uri())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
