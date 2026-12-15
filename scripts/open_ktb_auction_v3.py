"""Refresh the standalone V3 disclosure snapshot before opening the page."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "data/ktb-v3-p2.json"
PAGE = ROOT / "KTB_AUCTION_V3.html"
COLLECTION_TIMEOUT = 600


def collect_snapshot(candidate: Path, cache: Path) -> None:
    stopped = threading.Event()

    def progress():
        elapsed = 0
        while not stopped.wait(15):
            elapsed += 15
            print(f"공시 확인 진행 중 ({elapsed}초) · 먼저 열린 화면을 이용할 수 있습니다.", flush=True)

    worker = threading.Thread(target=progress, daemon=True)
    worker.start()
    try:
        # Inherit the console so source-reader progress and errors are visible immediately.
        collected = subprocess.run([sys.executable, "-u", str(ROOT / "scripts/collect_ktb_auction_v3.py"),
                                    "--cache", str(cache), "--output", str(candidate), "--strict", "--incremental"],
                                   cwd=ROOT, timeout=COLLECTION_TIMEOUT)
        if collected.returncode:
            raise RuntimeError(f"수집기 종료 코드 {collected.returncode} (위 오류 참조)")
    except subprocess.TimeoutExpired as error:
        raise RuntimeError("공시 확인 제한 시간(10분)을 초과했습니다. 기존 데이터를 유지합니다.") from error
    finally:
        stopped.set()
        worker.join()


def refresh() -> bool:
    with tempfile.TemporaryDirectory(prefix="ktb-v3-", dir=ROOT) as temporary:
        work = Path(temporary)
        candidate = work / "snapshot.json"
        print("공식 입찰 공고·결과 확인 중...", flush=True)
        collect_snapshot(candidate, ROOT / ".cache/ktb-v3")
        new_data = json.loads(candidate.read_text(encoding="utf-8"))
        old_data = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
        if new_data == old_data:
            print("새 공시 데이터가 없습니다.", flush=True)
            return False
        built = work / "KTB_AUCTION_V3.html"
        subprocess.run(["node", str(ROOT / "scripts/build_ktb_auction_v3.js"),
                        str(candidate), str(built)], cwd=ROOT, check=True, timeout=60)
        if not built.is_file() or built.stat().st_size < 1000:
            raise RuntimeError("V3 화면 생성에 실패했습니다")
        candidate.replace(SNAPSHOT)
        built.replace(PAGE)
        print("새 공시를 반영했습니다.", flush=True)
        return True


def main() -> int:
    print("저장된 V3 화면을 먼저 엽니다. 최신 공시 확인은 계속 진행합니다.", flush=True)
    webbrowser.open(PAGE.as_uri())
    try:
        if refresh():
            print("갱신한 V3 화면을 엽니다.", flush=True)
            webbrowser.open(PAGE.as_uri())
    except Exception as error:
        print(f"자동 갱신 실패: {error}", file=sys.stderr, flush=True)
        print("먼저 열린 화면에서 기존 데이터를 계속 이용할 수 있습니다.", file=sys.stderr, flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
