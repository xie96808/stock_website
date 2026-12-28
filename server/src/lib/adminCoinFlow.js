// Wallet changes are facts; prices and reward settings may have changed since purchase.
const labels = new Map(Object.entries({
  desk_purchase: "工位装扮", game_create: "单人开局", pvp_entry: "对战入场", game_rewind: "反悔",
  mini_game_entry: "小游戏入场", mini_day_reroll: "股神的一天 · 换批",
  review_purchase: "日 K 复盘", intraday_review_purchase: "分时复盘",
  pvp_intraday_review_purchase: "分时对战复盘", cosmetic_purchase: "对战装扮",
  title_purchase: "称号", frame_purchase: "头像框", rename_card_purchase: "改名卡",
  stake_escrow: "日 K 托管", stake_payout: "日 K 结算",
  intraday_escrow: "分时托管", intraday_payout: "分时结算",
  gift_sent: "送出礼物", gift_received: "收到礼物", pvp_reward: "对战奖励", pvp_refund: "对战退款",
  register_grant: "注册赠送", guest_grant: "游客赠送", backfill_grant: "历史补发",
  daily_claim: "每日签到", lucky_wheel: "幸运转盘", streak_claim: "连续签到",
  puzzle_first_clear: "残局首通", puzzle_three_star: "残局三星", quiz_daily_reward: "答题奖励",
  achievement_claim: "成就奖励", invite_inviter: "邀请好友", invite_invitee: "受邀奖励",
  admin_adjust: "后台调整",
}));
const spend = new Set([
  "desk_purchase", "game_create", "pvp_entry", "game_rewind", "mini_game_entry", "mini_day_reroll",
  "review_purchase", "intraday_review_purchase", "pvp_intraday_review_purchase",
  "cosmetic_purchase", "title_purchase", "frame_purchase", "rename_card_purchase",
]);
const games = new Map(Object.entries({
  classic: "经典练习", daily: "今日挑战", archive_practice: "历史练习",
  puzzle: "残局挑战", oneshot: "一把梭", survival: "生存模式", ghost: "幽灵对局",
}));
function label(reason, kind) {
  if (reason === "mini_game_entry" && kind === "day") return "股神的一天 · 入场";
  if (reason === "mini_game_entry" && kind === "king") return "谁是涨停王 · 入场";
  if (reason === "game_create" && games.has(kind)) return games.get(kind) + " · 开局";
  return labels.get(reason) || "其他 · " + reason;
}

// Keep unmatched historical entries even when the referenced game has been removed.
const kindSql = `CASE
  WHEN l.reason='mini_game_entry' THEN
    CASE WHEN json_valid(l.meta_json) THEN
      CASE json_extract(l.meta_json,'$.kind') WHEN 'day' THEN 'day' WHEN 'king' THEN 'king' END
    END
  WHEN l.reason='game_create' THEN
    (SELECT game_kind FROM game_sessions g WHERE g.id=l.ref_id AND g.user_id=l.user_id)
  END`;

export function coinFlow(db, from, now) {
  const grouped = db.prepare(`
    SELECT l.user_id AS uid, l.reason, ${kindSql} AS variant,
           l.delta < 0 AS debit, COUNT(*) AS entries, ABS(SUM(l.delta)) AS amount
      FROM jiu_coin_ledger l JOIN users u ON u.id=l.user_id
     WHERE l.created_at >= datetime(?, '-8 hours') AND l.created_at <= datetime(?, 'unixepoch')
       AND l.delta != 0 AND u.role='user' AND u.status!='deleted' AND u.is_guest=0 AND u.is_bot=0
     GROUP BY uid, l.reason, variant, debit`);
  const groups = new Map();
  const spenders = new Set();
  let incoming = 0, outgoing = 0, spent = 0, purchases = 0;
  for (const row of grouped.iterate(from, Math.floor(now / 1000))) {
    const { uid, reason, variant, debit, entries, amount } = row;
    const purchase = !!debit && spend.has(reason);
    if (debit) outgoing += amount;
    else incoming += amount;
    if (purchase) {
      spent += amount;
      purchases += entries;
      spenders.add(uid);
    }
    const key = JSON.stringify([reason, variant, debit]);
    if (!groups.has(key)) groups.set(key, {
      reason, label: label(reason, variant), type: purchase ? "spend" : debit ? "other" : "income",
      amount: 0, entries: 0, users: 0,
    });
    const group = groups.get(key);
    group.amount += amount;
    group.entries += entries;
    group.users++;
  }
  return {
    incoming, outgoing, net: incoming - outgoing, spent, purchases, spenders: spenders.size,
    rows: [...groups.values()].sort((a, b) => b.amount - a.amount),
  };
}

export function recentCoins(db, uid) {
  return db.prepare(`
    SELECT datetime(l.created_at,'+8 hours') AS time, l.reason, ${kindSql} AS variant,
           l.delta, l.balance_after AS balance
      FROM jiu_coin_ledger l WHERE l.user_id=? AND l.delta!=0
     ORDER BY l.created_at DESC,l.id DESC LIMIT 20`).all(uid)
    .map(({ time, reason, variant, delta, balance }) => ({ time, label: label(reason, variant), delta, balance }));
}
