"""Daily scorecard. Opens the real app, locks its top picks before each game, grades finished ones.
Usage: python tools/card.py card.json   (run by .github/workflows/scorecard.yml)"""
import json, os, sys
from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "https://ybnad.github.io/better-bets/")
JS = """async card => {
  const now = Date.now(), T = card.totals ??= {}, open = card.open ??= [], seen = new Set(open.map(x => x.g + x.b)), log2 = [];
  for (const k of card.done ??= []) seen.add(k);
  for (const sp of ['nba', 'nfl']) {
    try {
      if (ST[sp] != 'ok') await boot(sp);
      if (ST[sp] != 'ok') { log2.push(sp + ' did not load'); continue }
      const G = games.filter(g => g.sp == sp && +new Date(g.t) > now && new Date(g.t) - now < 3.3 * 36e5);
      if (!G.length) continue;
      await getLines(sp); sport = sp;
      for (const g of G) for (const b in BANDS) {
        if (seen.has(g.id + b)) continue;
        F = { ...F0, stats: [], games: [g.id] }; band = b;
        for (const l of pool(picks().filter(l => priceOf(l))).slice(0, 3)) {
          const x = priceOf(l);
          open.push({ g: g.id, t: g.t, b, i: l.pid, n: l.name, s: l.s, k: l.k, p: +l.p.toFixed(3), o: x.price, bk: x.bk });
        }
      }
    } catch (e) { log2.push(sp + ' ' + e.message) }
  }
  const due = open.filter(x => now - new Date(x.t) > 4 * 36e5), L = {};
  for (const id of new Set(due.map(x => x.i))) try { L[id] = await log(id, true) } catch {}
  for (const x of due) {
    const g = L[x.i]?.find(g => g.id == x.g);
    if (!g && now - new Date(x.t) < 36 * 36e5) continue;
    x.done = 1;
    if (!g) continue; // did not play: no bet
    const hit = val(g, x.s) >= x.k, t = T[x.b] ??= { n: 0, w: 0, e: 0, net: 0 };
    t.n++; t.w += hit; t.e += x.p; t.net += hit ? 10 * (toDec(x.o) - 1) : -10;
    x.v = val(g, x.s); (card.last ??= []).push(x);
  }
  card.done = [...new Set([...card.done, ...open.filter(x => x.done).map(x => x.g + x.b)])].slice(-1500);
  card.open = open.filter(x => !x.done); card.last = (card.last || []).slice(-300);
  card.since ??= new Date().toISOString().slice(0, 10); card.at = new Date().toISOString();
  return { card, log: log2, locked: card.open.length };
}"""

path = sys.argv[1]
card = json.load(open(path)) if os.path.exists(path) else {}
with sync_playwright() as p:
    page = p.chromium.launch().new_page()
    notes = []
    page.on("console", lambda m: m.type == "error" and notes.append(m.text[:200]))
    page.on("requestfailed", lambda r: notes.append(f"{r.url[:90]} {r.failure}"))
    page.on("response", lambda r: r.status >= 400 and notes.append(f"{r.status} {r.url[:90]}"))
    page.goto(URL)
    page.wait_for_function("Object.values(ST).some(x => x == 'ok' || x == 'err')", timeout=180000)
    out = page.evaluate(JS, card)
json.dump(out["card"], open(path, "w"), separators=(",", ":"))
print("waiting:", out["locked"], "totals:", out["card"]["totals"], "problems:", out["log"])
if out["log"]:
    print("::warning::" + " | ".join(out["log"] + notes[:6]).replace("\n", " "))
if len(out["log"]) == 2:
    sys.exit(1)
