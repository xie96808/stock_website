#!/usr/bin/env python3
"""抓取分时做 T 第一版用的真实 1 分钟线。

只覆盖 8 个完整交易日：2026-12-02、03、04、07、08、09、10、11。
2026-12-01 分钟线不完整，不进入随机池。

股票池用 data/stocks_data.json 里的代码和名称（现有日 K 只到 2026-09，
不含这 8 天）。日 K 对照另向新浪要这段的不复权日线，用来核对
「第一根开盘 = 当日开盘、15:00 收盘 = 当日收盘」，以及前一交易日收盘价。
不改 stocks_data.json。

完整的一天必须正好是这 238 个时点：09:31–11:30、13:01–14:57、15:00。
没有 09:30、13:00、14:58、14:59。对不上的股票-日不写入随机池。

输出：
  data/intraday/index.json
  data/intraday/b/{code}.json
  data/intraday/coverage.json
可重复跑：已写好的 b/{code}.json 会跳过。
"""

from __future__ import annotations

import json
import multiprocessing as mp
import sys
import time
import traceback
from concurrent.futures import ProcessPoolExecutor, as_completed
from concurrent.futures.process import BrokenProcessPool
from pathlib import Path

import akshare as ak

ROOT = Path(__file__).resolve().parents[1]
POOL_PATH = ROOT / "data" / "stocks_data.json"
OUT_DIR = ROOT / "data" / "intraday"
BAR_DIR = OUT_DIR / "b"

DATES = [
    "2026-12-02",
    "2026-12-03",
    "2026-12-04",
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
    "2026-12-10",
    "2026-12-11",
]
WORKERS = 4
RETRIES = 3


def expected_times():
    out = []

    def push(h, m):
        out.append(f"{h:02d}:{m:02d}")

    t = 9 * 60 + 31
    while t <= 11 * 60 + 30:
        push(t // 60, t % 60)
        t += 1
    t = 13 * 60 + 1
    while t <= 14 * 60 + 57:
        push(t // 60, t % 60)
        t += 1
    push(15, 0)
    return out


EXPECTED = expected_times()
assert len(EXPECTED) == 238, len(EXPECTED)


def to_sina_symbol(stock_code: str) -> str:
    code = str(stock_code).zfill(6)
    if code.startswith(("6", "9")):
        return f"sh{code}"
    if code.startswith(("0", "2", "3")):
        return f"sz{code}"
    if code.startswith(("4", "8")):
        return f"bj{code}"
    return f"sz{code}"


def ymd(value) -> str:
    if hasattr(value, "strftime"):
        return value.strftime("%Y-%m-%d")
    return str(value)[:10]


def hhmm(value) -> str:
    text = str(value)
    if " " in text:
        text = text.split(" ", 1)[1]
    return text[:5]


def to_cents(value) -> int:
    return int(round(float(value) * 100))


def load_pool():
    with POOL_PATH.open(encoding="utf-8") as f:
        data = json.load(f)
    pool = []
    seen = set()
    for row in data:
        code = str(row.get("code") or "").zfill(6)
        name = str(row.get("name") or "").strip()
        if not code or code in seen or not name:
            continue
        seen.add(code)
        pool.append({"code": code, "name": name})
    return pool


def fetch_minute(symbol: str):
    last = None
    for attempt in range(1, RETRIES + 1):
        try:
            df = ak.stock_zh_a_hist_min_sina(symbol=symbol, period="1", adjust="")
            return df
        except Exception as e:  # noqa: BLE001 — network / parse, retry
            last = e
            time.sleep(0.6 * attempt)
    raise last


def fetch_daily(symbol: str):
    last = None
    for attempt in range(1, RETRIES + 1):
        try:
            df = ak.stock_zh_a_hist_sina(
                symbol=symbol,
                period="daily",
                start_date="20261120",
                end_date="20261212",
                adjust="",
            )
            return df
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(0.6 * attempt)
    raise last


def daily_map(df):
    out = {}
    if df is None or len(df) == 0:
        return out
    for _, row in df.iterrows():
        day = ymd(row["date"])
        out[day] = {
            "open": to_cents(row["open"]),
            "close": to_cents(row["close"]),
        }
    return out


def prev_close(days: dict, session_date: str):
    earlier = [d for d in days if d < session_date]
    if not earlier:
        return None
    return days[max(earlier)]["close"]


def slice_day(df, day: str):
    if df is None or len(df) == 0 or "day" not in df.columns:
        return None
    mask = df["day"].astype(str).str.slice(0, 10) == day
    sub = df.loc[mask]
    if len(sub) == 0:
        return None
    rows = []
    for _, row in sub.iterrows():
        t = hhmm(row["day"])
        close = to_cents(row["close"])
        open_ = to_cents(row["open"])
        vol = int(float(row["volume"]))
        if close <= 0 or vol < 0:
            return None
        rows.append((t, open_, close, vol))
    rows.sort(key=lambda item: item[0])
    times = [item[0] for item in rows]
    bars = [(item[1], item[2], item[3]) for item in rows]
    return times, bars


def accept_day(times, bars, daily_row):
    if times != EXPECTED:
        return None
    if daily_row is None:
        return None
    first_open = bars[0][0]
    last_close = bars[-1][1]
    if first_open != daily_row["open"] or last_close != daily_row["close"]:
        return None
    return [[close, vol] for _open, close, vol in bars]


def fetch_stock(stock):
    code = stock["code"]
    path = BAR_DIR / f"{code}.json"
    if path.exists():
        try:
            saved = json.loads(path.read_text(encoding="utf-8"))
            return {"code": code, "name": stock["name"], "days": saved.get("days") or {}, "skipped": True}
        except Exception:
            pass
    symbol = to_sina_symbol(code)
    minute = fetch_minute(symbol)
    daily = daily_map(fetch_daily(symbol))
    days = {}
    for day in DATES:
        sliced = slice_day(minute, day)
        if not sliced:
            continue
        times, bars = sliced
        prev = prev_close(daily, day)
        accepted = accept_day(times, bars, daily.get(day))
        if accepted is None or prev is None or prev <= 0:
            continue
        days[day] = {"prev": prev, "bars": accepted}
    path.write_text(json.dumps({"v": 1, "days": days}, separators=(",", ":")), encoding="utf-8")
    return {"code": code, "name": stock["name"], "days": days, "skipped": False}


def write_index(results):
    names = {}
    pool = []
    counts = {d: 0 for d in DATES}
    kept_stocks = 0
    for row in results:
        days = row["days"]
        if not days:
            continue
        kept_stocks += 1
        names[row["code"]] = row["name"]
        for day, payload in days.items():
            if day not in counts:
                continue
            counts[day] += 1
            pool.append([row["code"], day, payload["prev"]])
    pool.sort(key=lambda item: (item[1], item[0]))
    index = {
        "version": 1,
        "dates": DATES,
        "barCount": len(EXPECTED),
        "names": names,
        "pool": pool,
    }
    (OUT_DIR / "index.json").write_text(
        json.dumps(index, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    coverage = {
        "dates": DATES,
        "poolStocks": len(results),
        "stocksWithAnyDay": kept_stocks,
        "sessions": len(pool),
        "byDate": counts,
    }
    (OUT_DIR / "coverage.json").write_text(
        json.dumps(coverage, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return coverage


def pending_stocks(pool):
    pending = []
    for stock in pool:
        path = BAR_DIR / f"{stock['code']}.json"
        if not path.exists():
            pending.append(stock)
    return pending


def harvest(pool):
    """Read whatever b/{code}.json the workers managed to write."""
    rows = []
    for stock in pool:
        path = BAR_DIR / f"{stock['code']}.json"
        if not path.exists():
            continue
        try:
            saved = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        rows.append({"code": stock["code"], "name": stock["name"], "days": saved.get("days") or {}})
    return rows


def main():
    if len(EXPECTED) != 238:
        print("expected clock is not 238", file=sys.stderr)
        return 1
    BAR_DIR.mkdir(parents=True, exist_ok=True)
    pool = load_pool()
    todo = pending_stocks(pool)
    print(f"pool {len(pool)} stocks, pending {len(todo)}, workers {WORKERS}", flush=True)
    failed = []
    if todo:
        ctx = mp.get_context("spawn")
        try:
            with ProcessPoolExecutor(max_workers=WORKERS, mp_context=ctx) as ex:
                futs = {ex.submit(fetch_stock, stock): stock for stock in todo}
                done = 0
                for fut in as_completed(futs):
                    stock = futs[fut]
                    done += 1
                    try:
                        row = fut.result()
                        n = len(row["days"])
                        flag = "skip" if row.get("skipped") else f"{n}d"
                        if done % 10 == 0 or (n == 0 and not row.get("skipped")):
                            print(f"[{done}/{len(todo)}] {stock['code']} {stock['name']} {flag}", flush=True)
                        if done % 40 == 0:
                            print(json.dumps(write_index(harvest(pool)), ensure_ascii=False), flush=True)
                    except BrokenProcessPool:
                        raise
                    except Exception as e:  # noqa: BLE001
                        failed.append(stock)
                        print(f"[{done}/{len(todo)}] FAIL {stock['code']} {stock['name']}: {e}", flush=True)
        except BrokenProcessPool as e:
            print(f"worker pool crashed ({e}); remaining stocks will be retried one by one", flush=True)
    leftover = pending_stocks(pool)
    if leftover:
        print(f"serial retry {len(leftover)}", flush=True)
        still = []
        for i, stock in enumerate(leftover, 1):
            try:
                row = fetch_stock(stock)
                if i % 10 == 0 or len(row["days"]) == 0:
                    print(f"serial [{i}/{len(leftover)}] {stock['code']} {stock['name']} {len(row['days'])}d", flush=True)
            except Exception as e:  # noqa: BLE001
                still.append({"code": stock["code"], "name": stock["name"], "error": str(e)})
                print(f"serial fail {stock['code']}: {e}", flush=True)
                traceback.print_exc()
        if still:
            (OUT_DIR / "failures.json").write_text(
                json.dumps(still, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
    coverage = write_index(harvest(pool))
    print(json.dumps(coverage, ensure_ascii=False, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
