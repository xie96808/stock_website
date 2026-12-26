import { openDb } from "../db/connection.js";
import { annotateReviews } from "./gameReview.js";

// Never join by a client-supplied player id. Each arm enforces ownership and
// selects only completed records, not the unrevealed market or opponent trades.
const RECORDS = `
WITH records AS (
  SELECT 'day' AS source, s.id, s.game_kind AS kind, s.stock_name AS name,
         s.stock_code AS code, s.fill_mode AS fill, s.status, NULL AS outcome,
         strftime('%Y-%m-%dT%H:%M:%fZ',coalesce(s.finished_at,r.created_at)) AS stamp,
         r.return_ppm AS ppm, r.trade_count AS trades, c.stake, c.payout,
         c.payout-c.stake AS net,
         EXISTS(SELECT 1 FROM game_reviews g WHERE g.game_id=s.id AND g.user_id=@uid AND g.product='route') AS owned
  FROM game_sessions s JOIN game_results r ON r.game_id=s.id
  LEFT JOIN coin_stakes c ON c.game_id=s.id AND c.user_id=@uid AND c.status='settled'
  WHERE s.user_id=@uid AND s.status='settled' AND r.validity='valid'
  UNION ALL
  SELECT 'intraday',i.id,'intraday',i.stock_name,i.code,NULL,i.status,NULL,
         strftime('%Y-%m-%dT%H:%M:%fZ',i.settled_at),i.return_ppm,
         CASE WHEN json_valid(i.trades_json) THEN json_array_length(i.trades_json) ELSE 0 END,
         i.stake,i.payout,i.payout-i.stake,v.session_id IS NOT NULL
  FROM intraday_sessions i LEFT JOIN intraday_reviews v ON v.session_id=i.id AND v.user_id=@uid
  WHERE i.user_id=@uid AND i.status IN ('settled','forfeited')
  UNION ALL
  SELECT 'pvp',m.id,m.mode,CASE WHEN u.status='deleted' THEN '已注销用户' ELSE u.nickname END,
         NULL,NULL,m.status,p.outcome,strftime('%Y-%m-%dT%H:%M:%fZ',m.finished_at/1000.0,'unixepoch'),
         p.return_ppm,p.trade_count,NULL,NULL,p.coin_delta,v.match_id IS NOT NULL
  FROM pvp_match_players p JOIN pvp_matches m ON m.id=p.match_id
  JOIN pvp_match_players other ON other.match_id=m.id AND other.user_id<>@uid
  JOIN users u ON u.id=other.user_id
  LEFT JOIN pvp_intraday_reviews v ON v.match_id=m.id AND v.user_id=@uid
  WHERE p.user_id=@uid AND m.status='settled'
), archive AS (
  SELECT r.*, f.game_id IS NOT NULL AS starred FROM records r
  LEFT JOIN game_favorites f ON f.user_id=@uid AND f.source=r.source AND f.game_id=r.id
)
`;

const filters = {
  all: "1", day: "source='day' AND kind<>'puzzle'", intraday: "source='intraday'",
  pvp: "source='pvp'", puzzle: "source='day' AND kind='puzzle'",
};
const bad = () => ({ error:{status:400,code:"INVALID_FILTER",message:"筛选条件无效"} });

export function listArchive(uid, query, db = openDb()) {
  const { tab = "all", fillMode = "", filter = "all", cursor } = query;
  if (typeof tab !== "string" || !Object.hasOwn(filters,tab) ||
      !["","next_open","same_close"].includes(fillMode) ||
      !["all","starred","owned"].includes(filter)) return bad();
  const params = { uid };
  let where = filters[tab];
  if (filter !== "all") where += filter === "starred" ? " AND starred=1" : " AND owned=1";
  if (fillMode) {
    where += " AND fill=@fill";
    params.fill = fillMode;
  }
  let page = "";
  let key;
  if (cursor) {
    if (typeof cursor !== "string" || cursor.length > 500) return bad();
    try { key = JSON.parse(Buffer.from(cursor,"base64url").toString()); } catch { return bad(); }
    if (!Array.isArray(key) || key.length !== 3 || key.some(x=>typeof x !== "string")) return bad();
    page = " AND (stamp,source,id)<(@stamp,@source,@id)";
  }
  const stats = db.prepare(RECORDS + `
    SELECT COUNT(*) AS count, COALESCE(SUM(trades),0) AS trades, SUM(net) AS net,
      SUM(CASE WHEN source='pvp' THEN outcome='win' WHEN net IS NOT NULL THEN net>0 ELSE ppm>0 END) AS wins,
      MAX(ppm) AS best, ROUND(AVG(ppm)) AS average
    FROM archive WHERE ${where}`).get(params);
  if (key) [params.stamp,params.source,params.id] = key;
  const rows = db.prepare(RECORDS + `SELECT * FROM archive WHERE ${where}${page}
    ORDER BY stamp DESC, source DESC, id DESC LIMIT 21`).all(params);
  const more = rows.length > 20;
  if (more) rows.pop();
  const last = rows.at(-1);
  const dayReviews = annotateReviews(uid, rows.filter(r=>r.source==="day").map(r=>({gameId:r.id,gameKind:r.kind})));
  const byId = new Map(dayReviews.map(g=>[g.gameId,g.review]));
  const items = rows.map(r=>({
    source:r.source, gameId:r.id, gameKind:r.kind, stockName:r.name, stockCode:r.code,
    fillMode:r.fill, status:r.status, outcome:r.outcome, finishedAt:r.stamp, returnPpm:r.ppm,
    tradeCount:r.trades, net:r.net, owned:!!r.owned, starred:!!r.starred,
    review:r.source==="day" ? byId.get(r.id) : undefined,
    stake:r.stake == null ? null : { amount:r.stake, payout:r.payout, net:r.net, status:r.status },
  }));
  const nextCursor = more ? Buffer.from(JSON.stringify([last.stamp,last.source,last.id])).toString("base64url") : null;
  return { status:200, data:{items,stats,nextCursor} };
}

export function setFavorite(uid, source, id, starred, db = openDb()) {
  if (typeof starred !== "boolean" || !["day","intraday","pvp"].includes(source)) return bad();
  const mine = db.prepare(RECORDS+"SELECT 1 FROM records WHERE source=@source AND id=@id").get({uid,source,id});
  if (!mine) return {error:{status:404,code:"NOT_FOUND",message:"没有这局战绩"}};
  db.prepare(starred
    ? "INSERT OR IGNORE INTO game_favorites(user_id,source,game_id) VALUES(?,?,?)"
    : "DELETE FROM game_favorites WHERE user_id=? AND source=? AND game_id=?").run(uid,source,id);
  return {status:200,data:{starred}};
}
