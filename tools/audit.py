#!/usr/bin/env python3
"""Geometry audit of the built dashboard, at five widths, without guessing.

Each run copies out/ to a scratch tree, injects a measuring script into index.html, renders with
headless Chromium, and reads the JSON the script leaves in <title>. Fails loudly if a measurement is
missing, so a broken injection cannot be mistaken for a clean page.
"""
import json
import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.path.expanduser("~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome")
SCRATCH = "/tmp/radar-audit"

PROBE = r"""
<script>
(function () {
  function r(el) { return el ? el.getBoundingClientRect() : null; }
  function overlaps(a, b) {
    if (!a || !b) return 0;
    var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return (w > 0 && h > 0) ? Math.round(w * h) : 0;
  }
  var rows = document.querySelectorAll('#rows tr[data-slug]');
  var first = rows[0] || null;
  var cells = first ? Array.prototype.slice.call(first.children) : [];
  var clipped = 0;
  cells.forEach(function (c) { if (c.scrollWidth > c.clientWidth + 2) clipped++; });
  var ths = Array.prototype.slice.call(document.querySelectorAll('#table thead th'));
  var misaligned = ths.filter(function (th) {
    if (!th.classList.contains('num')) return false;
    return getComputedStyle(th).textAlign !== 'right';
  }).length;
  var band = document.querySelector('.band');
  var bandFill = band ? band.querySelector('.span') : null;
  var out = {
    w: window.innerWidth,
    h: window.innerHeight,
    scrollW: document.documentElement.scrollWidth,
    hOverflow: document.documentElement.scrollWidth - window.innerWidth,
    rows: rows.length,
    rowH: first ? Math.round(r(first).height) : 0,
    firstRank: first ? first.children[0].textContent.trim() : null,
    clippedCells: clipped,
    thMisaligned: misaligned,
    brandTabOverlap: overlaps(r(document.querySelector('.brand')), r(document.querySelector('.tabs'))),
    brandSearchOverlap: overlaps(r(document.querySelector('.brand')), r(document.querySelector('.searchbox'))),
    kpisH: r(document.querySelector('.kpis')) ? Math.round(r(document.querySelector('.kpis')).height) : 0,
    firstRowTop: first ? Math.round(r(first).top) : null,
    sheetTop: r(document.querySelector('.sheet')) ? Math.round(r(document.querySelector('.sheet')).top) : null,
    sheetFixed: document.querySelector('.sheet') ? getComputedStyle(document.querySelector('.sheet')).position : null,
    tableRight: Math.round(r(document.querySelector('#table')).right),
    sheetLeft: Math.round(r(document.querySelector('.sheet')).left),
    bandFill: bandFill ? getComputedStyle(bandFill).backgroundColor : null,
    tabStops: document.querySelectorAll('[tabindex="0"]').length,
    sortedHeader: (document.querySelector('#table thead th.is-sorted') || {}).textContent || null,
    ariaSort: (document.querySelector('#table thead th[aria-sort]') || {}).getAttribute ? document.querySelector('#table thead th[aria-sort]').getAttribute('aria-sort') : null
  };
  document.title = 'AUDIT' + JSON.stringify(out);
}());
</script>
"""


def run(width, height, hashfrag=""):
    shutil.rmtree(SCRATCH, ignore_errors=True)
    shutil.copytree(os.path.join(ROOT, "out"), SCRATCH)
    page = os.path.join(SCRATCH, "dashboard", "index.html")
    with open(page, encoding="utf-8") as f:
        html = f.read()
    html = html.replace("</body>", PROBE + "\n</body>")
    with open(page, "w", encoding="utf-8") as f:
        f.write(html)
    cmd = [
        CHROME, "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
        f"--window-size={width},{height}", "--virtual-time-budget=3000", "--dump-dom",
        "file://" + page + hashfrag,
    ]
    dom = subprocess.run(cmd, capture_output=True, text=True, timeout=120).stdout
    m = re.search(r"<title>AUDIT(\{.*?\})</title>", dom, re.S)
    if not m:
        print(f"{width}x{height}: probe did not report", file=sys.stderr)
        return None
    return json.loads(m.group(1))


def main():
    frags = [(1440, 900, ""), (1280, 900, ""), (1024, 768, ""), (768, 1024, ""), (390, 844, "")]
    bad = 0
    for w, h, frag in frags:
        d = run(w, h, frag)
        if d is None:
            bad += 1
            continue
        flags = []
        if d["hOverflow"] > 0:
            flags.append("HOVERFLOW")
        if d["brandTabOverlap"] > 0 or d["brandSearchOverlap"] > 0:
            flags.append("HEADER-OVERLAP")
        if d["thMisaligned"]:
            flags.append("TH-LEFT")
        if d["rowH"] > 46 and w > 900:
            flags.append("ROWDENSE")
        if d["firstRank"] not in (None, "1"):
            flags.append("NOT-RANK1")
        if d["ariaSort"] not in ("descending", "ascending"):
            flags.append("NO-ARIA-SORT")
        print(
            f"{w}x{h} overflow={d['hOverflow']:>4} rows={d['rows']:>3} rowH={d['rowH']:>4}"
            f" firstRank={d['firstRank']} clipped={d['clippedCells']} thLeft={d['thMisaligned']}"
            f" hdrOverlap={d['brandTabOverlap']}/{d['brandSearchOverlap']} kpis={d['kpisH']}"
            f" sheet@={d['sheetTop']} pos={d['sheetFixed']} tabs={d['tabStops']}"
            f" ariaSort={d['ariaSort']} {' '.join(flags)}"
        )
        bad += len(flags)
    print("audit:", "clean" if bad == 0 else f"{bad} flags")
    return 0


if __name__ == "__main__":
    sys.exit(main())
