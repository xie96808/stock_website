"""Build the PvP-only history pack. Tencent unadjusted day bars: date, O,C,H,L (fen), volume (lots)."""
import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1] / "data" / "intraday"
INDEX = json.loads((ROOT / "index.json").read_text())
START = date.fromisoformat(INDEX["dates"][0]) - timedelta(days=70)
END = INDEX["dates"][-1]
OUT = ROOT / "premarket.json"


def fetch(code):
    symbol = ("sh" if code.startswith("6") else "sz") + code
    url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={symbol},day,{START},{END},80,"
    for attempt in range(3):
        try:
            raw = subprocess.check_output(["curl", "-fsS", "--max-time", "12", url])
            rows = json.loads(raw)["data"][symbol]["day"]
            result = []
            for row in rows:
                o, c, h, l = [round(float(v) * 100) for v in row[1:5]]
                volume = round(float(row[5]))
                if not (0 < l <= min(o,c) <= max(o,c) <= h and volume >= 0):
                    raise ValueError("bad OHLCV")
                if result and row[0] <= result[-1][0]:
                    raise ValueError("unordered dates")
                result.append([row[0], o, c, h, l, volume])
            return code, result
        except (subprocess.CalledProcessError, OSError, ValueError, LookupError, TypeError) as exc:
            if attempt == 2:
                print(code, str(exc)[:90], flush=True)
            time.sleep(1 + attempt)
    return code, []


if __name__ == "__main__":
    codes = sorted({code for code, _, _ in INDEX["pool"]})
    pack = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        for i, (code, rows) in enumerate(pool.map(fetch, codes), 1):
            if len(rows) >= 21:
                pack[code] = rows
            if i % 100 == 0:
                print(i, len(pack), flush=True)
            if i == 12 and not pack:
                raise SystemExit("No data: check source")
    if len(pack) < 0.9 * len(codes):
        raise SystemExit("Insufficient coverage; existing pack unchanged")
    temp = OUT.with_suffix(".tmp")
    temp.write_text(json.dumps(pack, separators=(",", ":")) + "\n")
    temp.replace(OUT)
    print("stocks", len(pack))
