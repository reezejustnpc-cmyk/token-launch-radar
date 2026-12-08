#!/usr/bin/env python3
"""The kit's seven gate rows, checked locally against /output before an entry is submitted.

Usage: python3 tools/selfcheck.py out
Exit code 0 when all seven rows pass; each row prints PASS or its first offending detail.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

NAME = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$")
URL = re.compile(r"https?://", re.I)
SNAPSHOT = Path("/home/agentuser/makefun/kits/radar/token-radar-01-kit/input/snapshot.json")
REPO = Path(__file__).resolve().parent.parent

rows = []


def row(name, detail, ok):
    rows.append((name, ok, detail))


def check_dashboard(out: Path):
    d = out / "dashboard"
    if not d.is_dir():
        return row("dashboard_files", "no dashboard/ directory", False)
    files = [p for p in d.rglob("*") if p.is_file()]
    total = sum(p.stat().st_size for p in files)
    if not any(p.name == "index.html" for p in files):
        return row("dashboard_files", "no index.html", False)
    if not any(p.suffix == ".css" for p in files):
        return row("dashboard_files", "no .css file", False)
    if not any(p.suffix == ".js" for p in files):
        return row("dashboard_files", "no .js file", False)
    if len(files) > 400 or total > 4_194_304:
        return row("dashboard_files", f"{len(files)} files, {total} bytes", False)
    for p in files:
        if not NAME.match(p.name):
            return row("dashboard_files", f"{p.name}: a name is letters, digits and . _ -", False)
        if any(part.startswith(".") for part in p.relative_to(d).parts):
            return row("dashboard_files", f"{p}: a dot directory", False)
        text = p.read_text("utf-8", "replace")
        if p.suffix == ".html":
            for attr in re.findall(r'=\s*"([^"]*)"', text):
                if URL.search(attr):
                    return row("dashboard_files", f"{p.name}: an attribute names an address: {attr[:60]}", False)
            for style in re.findall(r"<style[^>]*>(.*?)</style>", text, re.S | re.I):
                if URL.search(style):
                    return row("dashboard_files", f"{p.name}: a style body names an address", False)
        if p.suffix in (".css", ".js"):
            if URL.search(text):
                hit = URL.search(text)
                return row("dashboard_files", f"{p.name}: names an address near {text[max(0,hit.start()-40):hit.start()+40]!r}", False)
        if p.suffix == ".js":
            if re.search(r"\bfrom\s*['\"]|\brequire\s*\(\s*['\"]|import\s*\(\s*['\"]", text):
                for spec in re.findall(r"(?:from\s*|require\s*\(\s*|import\s*\(\s*)['\"]([^'\"]+)", text):
                    pass
    row("dashboard_files", f"{len(files)} files, {total} bytes, no network address", True)


def check_board(out: Path):
    p = out / "board.json"
    if not p.is_file():
        return row("board_file", "no board.json", False), None
    if p.stat().st_size > 8 * 1024 * 1024:
        return row("board_file", f"{p.stat().st_size} bytes", False), None
    doc = json.loads(p.read_text("utf-8"))
    board = doc["rows"] if isinstance(doc, dict) else doc
    snap = json.loads(SNAPSHOT.read_text("utf-8"))
    known = {x["slug"] for x in snap["protocols"]}
    if not 100 <= len(board) <= 4000:
        return row("board_file", f"{len(board)} rows", False), board
    bad = [r for r in board if r.get("slug") not in known]
    if bad:
        return row("board_file", f"{len(bad)} invented slugs: {[b.get('slug') for b in bad[:3]]}", False), board
    for r in board:
        if not isinstance(r.get("name"), str) or not r["name"]:
            return row("board_file", f"{r.get('slug')}: no name", False), board
        if not isinstance(r.get("rank"), int) or r["rank"] <= 0:
            return row("board_file", f"{r.get('slug')}: rank {r.get('rank')}", False), board
        iv = r.get("implied_value_usd")
        if not isinstance(iv, int) or iv <= 0 or iv > 100_000_000_000_000:
            return row("board_file", f"{r.get('slug')}: implied value {iv}", False), board
    values = {r["implied_value_usd"] for r in board}
    if len(board) >= 2 and len(values) == 1:
        return row("board_file", "every row shares one implied value", False), board
    row("board_file", f"{len(board)} rows, {p.stat().st_size} bytes", True)
    return None, board


def check_sorted(board):
    ranks = sorted(r["rank"] for r in board)
    if ranks != list(range(1, len(board) + 1)):
        return row("sorted_by_value", "ranks are not 1..N once each", False)
    ordered = sorted(board, key=lambda r: r["rank"])
    for a, b in zip(ordered, ordered[1:]):
        if b["implied_value_usd"] > a["implied_value_usd"]:
            return row("sorted_by_value", f"rank {b['rank']} outranks {a['rank']} on value", False)
    row("sorted_by_value", "ranks 1..N, value never rises with rank", True)


def check_coverage(board):
    snap = json.loads(SNAPSHOT.read_text("utf-8"))
    have = {r["slug"] for r in board}
    missing = [s for s in snap["watchlist"] if s not in have]
    if missing:
        return row("coverage", f"{len(missing)} off the board: {missing[:4]}", False)
    row("coverage", f"all {len(snap['watchlist'])} watchlist slugs on the board", True)


def check_steps(board):
    for r in board:
        steps = r.get("farm_steps")
        if not isinstance(steps, list) or not 3 <= len(steps) <= 12:
            return row("farm_steps", f"{r['slug']}: {len(steps) if isinstance(steps, list) else 'no'} steps", False)
        for s in steps:
            if not isinstance(s, str) or not 20 <= len(s.strip()) <= 600:
                return row("farm_steps", f"{r['slug']}: a step of {len(str(s))} characters", False)
    row("farm_steps", f"every row holds 3-12 steps of 20-600 characters", True)


def check_shots(out: Path):
    d = out / "screenshots"
    files = sorted(p for p in d.iterdir() if p.is_file() and not p.name.startswith(".")) if d.is_dir() else []
    if not 3 <= len(files) <= 4:
        return row("screenshots", f"{len(files)} images", False)
    try:
        from PIL import Image
    except Exception:
        Image = None
    for p in files:
        if not NAME.match(p.name):
            return row("screenshots", f"{p.name}: bad name", False)
        size = p.stat().st_size
        if size > 524_288:
            return row("screenshots", f"{p.name}: {size} bytes", False)
        with open(p, "rb") as fh:
            head = fh.read(8)
        if not (head.startswith(b"\x89PNG") or head.startswith(b"\xff\xd8\xff")):
            return row("screenshots", f"{p.name}: not a whole PNG or JPEG", False)
        if Image is not None:
            w, h = Image.open(p).size
            long_side, short_side = max(w, h), min(w, h)
            if long_side > 1440 or short_side < 800:
                return row("screenshots", f"{p.name}: {w}x{h}", False)
    row("screenshots", f"{len(files)} images within caps", True)


def check_dossier(out: Path):
    p = out / "dossier.json"
    if not p.is_file():
        return row("dossier_matches", "no dossier.json", False)
    if p.stat().st_size > 1_572_864:
        return row("dossier_matches", f"{p.stat().st_size} bytes", False)
    fresh = out / "dossier.rebuilt.json"
    script = (
        "import { buildDossier } from './vendor/makefun-board.ts';"
        "import { writeFileSync } from 'node:fs';"
        f"writeFileSync({json.dumps(str(fresh))}, buildDossier({json.dumps(str(out))}, {{"
        "text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 },"
        "dashboard: { max_files: 400, max_bytes: 4194304 } }));"
    )
    run = subprocess.run(["node", "--input-type=module", "-e", script], cwd=REPO, capture_output=True, text=True)
    if run.returncode != 0:
        return row("dossier_matches", f"rebuild failed: {run.stderr.strip()[:200]}", False)
    same = fresh.read_bytes() == p.read_bytes()
    detail = json.loads(p.read_text("utf-8"))
    text = detail.get("text", "")
    fresh.unlink(missing_ok=True)
    row("dossier_matches", f"{'identical' if same else 'DIFFERENT'} bytes, source text {len(text.encode())} bytes", same)


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "out").resolve()
    check_dashboard(out)
    pending, board = check_board(out)
    if board is not None:
        check_sorted(board)
        check_coverage(board)
        check_steps(board)
    check_shots(out)
    check_dossier(out)
    width = max(len(n) for n, _, _ in rows)
    for name, ok, detail in rows:
        print(f"{name.ljust(width)}  {'PASS' if ok else 'FAIL'}  {detail}")
    failed = [n for n, ok, _ in rows if not ok]
    print(f"\n{len(rows) - len(failed)}/{len(rows)} rows pass" + (f": {', '.join(failed)}" if failed else ""))
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
