// Better Bets relay (Supabase Edge Function). Holds the PropLine key so the app and friends never see it.
// Only two lookups are allowed, and lines are shared for 3 minutes so everyone stays under the free limit.
const API = "https://api.prop-line.com/v1/";
const OK_ORIGIN = "https://ybnad.github.io";
const PICK: Record<string, { keys: string[]; markets: string }> = {
  nba: { keys: ["basketball_nba"], markets: "player_points,player_rebounds,player_assists,player_threes,player_points_rebounds_assists,player_steals,player_blocks" },
  nfl: { keys: ["football_nfl", "americanfootball_nfl"], markets: "player_pass_yds,player_pass_tds,player_pass_completions,player_pass_attempts,player_rush_yds,player_rush_attempts,player_receptions,player_reception_yds,player_rush_reception_yds,player_anytime_td" },
  cfb: { keys: ["football_ncaaf", "americanfootball_ncaaf"], markets: "player_pass_yds,player_pass_tds,player_pass_completions,player_pass_attempts,player_rush_yds,player_rush_attempts,player_receptions,player_reception_yds,player_rush_reception_yds,player_anytime_td" },
};
// h2h is the team to win (moneyline).
const linesPath = (key: string, markets: string) => `sports/${key}/odds?markets=h2h,${markets}&bookmakers=fanduel,draftkings&includeBookIds=true`;
// One phone or computer can ask 40 times a minute, far more than the app needs.
const LIMIT = 40, seen = new Map<string, { at: number; n: number }>();
function tooMany(who: string) {
  const now = Date.now(), s = seen.get(who);
  if (!s || now - s.at > 60_000) {
    if (seen.size > 5000) seen.clear();
    seen.set(who, { at: now, n: 1 });
    return false;
  }
  return ++s.n > LIMIT;
}
const cache = new Map<string, { at: number; status: number; body: string }>();

// Keep only what the app needs: about 6 MB becomes a few hundred KB.
// Team rows use "home" or "away" as the player, and h and a are the team names.
// Row: [player, market, line (10 means 10+, or over/under 9.5), under 0/1, price, id]
// deno-lint-ignore no-explicit-any
function trim(body: string) {
  const j = JSON.parse(body);
  // deno-lint-ignore no-explicit-any
  return JSON.stringify((Array.isArray(j) ? j : []).map((e: any) => ({
    t: e.commence_time,
    h: e.home_team,
    a: e.away_team,
    // deno-lint-ignore no-explicit-any
    b: Object.fromEntries((e.bookmakers ?? []).map((b: any) => {
      const rows = [];
      for (const m of b.markets ?? []) {
        if (m.period || m.suspended_at) continue;
        if (m.key === "h2h") {
          for (const o of m.outcomes ?? []) {
            const side = o.side ?? (o.name === e.home_team ? "home" : o.name === e.away_team ? "away" : "");
            if (side === "home" || side === "away") rows.push([side, "h2h", 1, 0, o.price, o.book_outcome_id ? o.outcome_id ?? null : null]);
          }
          continue;
        }
        for (const o of m.outcomes ?? []) {
          const plus = /^(\d+)\+/.exec(o.name ?? ""), under = /^under$/i.test(o.name ?? "");
          const k = plus ? +plus[1] : (under || /^over$/i.test(o.name ?? "")) && o.point > 0 && o.point % 1 === 0.5 ? o.point + 0.5 : 0;
          const td = m.key === "player_anytime_td" && !/^(no|under|over)$/i.test(o.name ?? "");
          if (td && o.outcome_id != null && o.book_outcome_id) rows.push([o.description || o.name, m.key, 1, 0, o.price, o.outcome_id]);
          else if (k && o.outcome_id != null && o.book_outcome_id) rows.push([o.description, m.key, k, under ? 1 : 0, o.price, o.outcome_id]);
        }
      }
      return [b.key, rows];
    })),
  })));
}

Deno.serve(async (req) => {
  const headers = {
    "Access-Control-Allow-Origin": OK_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
    "X-Content-Type-Options": "nosniff",
  };
  const say = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "GET") return say(405, "get only");
  if (req.headers.get("origin") !== OK_ORIGIN) return say(403, "not allowed");

  if (tooMany(req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "?")) return say(429, "slow down");

  const url = new URL(req.url);
  const ids = url.searchParams.get("outcome_ids");
  let path: string, keep: number, backup = "", lines = false;
  if (url.pathname.endsWith("/lines")) {
    const s = PICK[url.searchParams.get("sport") ?? "nba"];
    if (!s) return say(404, "unknown sport");
    lines = true;
    path = linesPath(s.keys[0], s.markets);
    if (s.keys[1]) backup = linesPath(s.keys[1], s.markets);
    keep = 180_000;
  } else if (url.pathname.endsWith("/slip") && ids && /^[\w.-]{1,40}(,[\w.-]{1,40}){0,11}$/.test(ids)) {
    path = `bet-links/parlay?outcome_ids=${ids}`;
    keep = 60_000;
  } else return say(404, "unknown request");

  const key = Deno.env.get("PROPLINE_KEY")?.trim();
  if (!key) return say(500, "key not set");
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < keep) return new Response(hit.body, { status: hit.status, headers });
  try {
    const ask = (p: string) => fetch(API + p, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(25_000) });
    let r = await ask(path);
    if (r.status === 404 && backup) r = await ask(backup);
    let body = await r.text();
    if (r.ok && lines) body = trim(body);
    if (r.ok) {
      if (cache.size > 50) cache.clear();
      cache.set(path, { at: Date.now(), status: 200, body });
    }
    return new Response(body, { status: r.status, headers });
  } catch {
    return say(502, "PropLine did not answer");
  }
});
