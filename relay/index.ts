// Better Bets relay (Supabase Edge Function). Holds the PropLine key so the app and friends never see it.
// Only two lookups are allowed, and lines are shared for 3 minutes so everyone stays under the free limit.
const API = "https://api.prop-line.com/v1/";
const OK_ORIGIN = "https://ybnad.github.io";
const MARKETS = "player_points,player_rebounds,player_assists,player_threes,player_points_rebounds_assists,player_steals,player_blocks";
const LINES = `sports/basketball_nba/odds?markets=${MARKETS}&bookmakers=fanduel,draftkings&includeBookIds=true`;
const cache = new Map<string, { at: number; status: number; body: string }>();

Deno.serve(async (req) => {
  const headers = {
    "Access-Control-Allow-Origin": OK_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
  const say = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "GET") return say(405, "get only");
  if (req.headers.get("origin") !== OK_ORIGIN) return say(403, "not allowed");

  const url = new URL(req.url);
  const ids = url.searchParams.get("outcome_ids");
  let path: string, keep: number;
  if (url.pathname.endsWith("/lines")) {
    path = LINES;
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
    const r = await fetch(API + path, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(20_000) });
    const body = await r.text();
    if (r.ok) {
      if (cache.size > 50) cache.clear();
      cache.set(path, { at: Date.now(), status: 200, body });
    }
    return new Response(body, { status: r.status, headers });
  } catch {
    return say(502, "PropLine did not answer");
  }
});
