import { publicNickname } from "./names.js";
import { withImmediate } from "./tx.js";
import { insertJiuCoinLedger, shanghaiYmd } from "../jiuCoin.js";
import { invalidateCoinBoardCache } from "../coinBoard.js";

const PRICES = Object.freeze({ leaf: 0, tomato: 5, fish: 10, flower: 10, coffee: 20, pipe: 50 });
export const REACTION_KINDS = Object.freeze(Object.keys(PRICES));
const DAILY_PAID_LIMIT = 10;
const KEEP_MS = 45_000;

function deny(code, message, status = 409) {
  return { ok: false, code, message, status };
}

function seats(db, matchId, userId) {
  return db.prepare(`
    SELECT m.status, a.jiu_coin_balance AS balance, b.id AS recipient,
      a.is_bot AS sender_bot, b.is_bot AS recipient_bot,
      a.status = 'active' AND b.status = 'active' AND NOT a.is_guest AND NOT b.is_guest
        AND NOT EXISTS (SELECT 1 FROM pvp_blocks
          WHERE (blocker_user_id = a.id AND blocked_user_id = b.id)
             OR (blocker_user_id = b.id AND blocked_user_id = a.id)) AS allowed,
      g.kind AS sent
    FROM pvp_matches m
    JOIN pvp_match_players s ON s.match_id = m.id AND s.user_id = ?
    JOIN pvp_match_players r ON r.match_id = m.id AND r.user_id <> s.user_id
    JOIN users a ON a.id = s.user_id
    JOIN users b ON b.id = r.user_id
    LEFT JOIN pvp_gifts g ON g.match_id = m.id AND g.sender_id = s.user_id
    WHERE m.id = ?
  `).get(userId, matchId);
}

export function giftOptions(db, matchId, userId) {
  const pair = seats(db, matchId, userId);
  if (!pair?.allowed || pair.sender_bot || pair.status !== "settled") return null;
  return { sent: pair.sent, prices: PRICES, effectOnly: !!pair.recipient_bot };
}

export function sendReaction(db, { matchId, fromUserId, kind, expectedCost, effectOnly = false, now = Date.now() }) {
  if (!Object.hasOwn(PRICES, kind)) return deny("BAD_PAYLOAD", "未知礼物", 400);
  const cost = PRICES[kind];
  // Older clients send only a kind. Never silently charge them for a former free action.
  if ((expectedCost ?? 0) !== cost) return deny("PRICE_CHANGED", "请刷新页面，确认礼物价格后再送");
  const result = withImmediate(db, () => {
    const pair = seats(db, matchId, fromUserId);
    if (!pair) return deny("NOT_FOUND", "对局不存在", 404);
    if (pair.status !== "settled") return deny("NOT_FINISHED", "仅已结算的对局可以送礼");
    if (!pair.allowed || pair.sender_bot) {
      return deny("GIFT_UNAVAILABLE", "当前无法赠送该礼物", 403);
    }
    // A client that has not shown the practice-only notice must not spend coins.
    if (cost && effectOnly !== !!pair.recipient_bot) {
      return deny("GIFT_MODE_CHANGED", "请刷新页面，确认赠礼对象后再送");
    }
    if (pair.sent) return deny("ALREADY_SENT", "本局已送出礼物");
    if (pair.balance < cost) return deny("INSUFFICIENT_FUNDS", "余额不足", 402);
    const day = shanghaiYmd(new Date(now));
    if (cost) {
      const sent = db.prepare("SELECT count(*) n FROM pvp_gifts WHERE sender_id=? AND day=? AND cost>0").get(fromUserId, day);
      const received = !pair.recipient_bot && db.prepare("SELECT count(*) n FROM pvp_gifts WHERE recipient_id=? AND day=? AND cost>0").get(pair.recipient, day);
      if (sent.n >= DAILY_PAID_LIMIT || received?.n >= DAILY_PAID_LIMIT) {
        return deny("GIFT_LIMIT", "今日付费礼物收送已达上限", 429);
      }
    }
    // Practice gifts buy the throw animation. Never credit a robot wallet.
    const credit = pair.recipient_bot ? 0 : Math.round(cost * 7 / 10);
    const { lastInsertRowid: id } = db.prepare(`INSERT INTO pvp_gifts
      (match_id,sender_id,recipient_id,kind,cost,credit,day,created_ms) VALUES (?,?,?,?,?,?,?,?)`)
      .run(matchId, fromUserId, pair.recipient, kind, cost, credit, day, now);
    if (cost) {
      const update = db.prepare("UPDATE users SET jiu_coin_balance=jiu_coin_balance+? WHERE id=? RETURNING jiu_coin_balance AS balance");
      for (const [userId, delta, reason] of [[fromUserId, -cost, "gift_sent"], [pair.recipient, credit, "gift_received"]]) {
        if (delta === 0) continue;
        const {balance} = update.get(delta, userId);
        insertJiuCoinLedger(db, { userId, delta, balanceAfter: balance, reason, refType:"pvp_gift", refId:String(id), meta:{kind,matchId} });
      }
    }
    return {
      ok: true,
      recipient: pair.recipient_bot ? null : pair.recipient,
      event: { id: Number(id), kind, at: now, cost, balance: pair.balance - cost },
    };
  });
  if (result.ok && cost) invalidateCoinBoardCache();
  return result;
}

export function listIncoming(db, userId, after = 0, now = Date.now()) {
  const rows = db.prepare(`SELECT g.id, g.match_id AS matchId, g.kind, g.created_ms AS at,
    g.credit, u.nickname, u.status FROM pvp_gifts g JOIN users u ON u.id = g.sender_id
    WHERE g.recipient_id=? AND g.id>? AND g.created_ms>=? ORDER BY g.id LIMIT 30`)
    .all(userId, after, now - KEEP_MS);
  return { now, events: rows.map(({status, nickname, ...gift}) =>
    ({...gift, nickname:publicNickname({status,nickname})})) };
}
