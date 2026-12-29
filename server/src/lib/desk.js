import { openDb } from "../db/connection.js";
import { insertJiuCoinLedger } from "./jiuCoin.js";
import { invalidateCoinBoardCache } from "./coinBoard.js";

// Stable ids are stored in the wallet ledger and loadout. Only this catalog sets prices.
const catalog = [
  [
    "天气",
    ["sun", "晴空", 0],
    ["sunset", "橘子落日", 0],
    ["night", "深夜盯盘", 0],
    ["rain", "江南细雨", 0],
    ["sakura", "晴日樱吹雪", 180],
    ["aurora", "极光雪夜", 320],
  ],
  ["头饰", ["bare", "原样", 0], ["crown", "涨停皇冠", 280], ["phones", "打工耳机", 180], ["bud", "牛市发芽", 80]],
  [
    "眼镜",
    ["round", "圆框眼镜", 0],
    ["dark", "大佬墨镜", 200],
    ["rose", "玫瑰镜片", 120],
    ["blue", "海盐蓝", 120],
  ],
  ["杯子", ["mug", "搪瓷杯", 0], ["lemon", "柠檬汽水", 90], ["tea", "抹茶拿铁", 120], ["red", "锦鲤红杯", 160]],
  ["摆件", ["plain", "原样", 0], ["cat", "招财喵", 320], ["cactus", "好运仙掌", 150], ["bull", "小金牛", 520]],
].map(([name, ...items]) => ({ name, items: items.map(([id, title, price]) => ({ id, title, price })) }));

function read(db, uid) {
  const user = db
    .prepare(
      "SELECT jiu_coin_balance AS balance FROM users WHERE id=? AND status='active' AND is_bot=0 AND is_guest=0",
    )
    .get(uid);
  if (!user) return null;
  const owned = db.prepare("SELECT item FROM desk_ownership WHERE user_id=?").pluck().all(uid);
  const row = db.prepare("SELECT choices,revision FROM desk_loadouts WHERE user_id=?").get(uid);
  const selection = row ? JSON.parse(row.choices) : [];
  const choices = catalog.map(
    ({ items }, i) =>
      items.find((it) => it.id === selection[i] && (!it.price || owned.includes(it.id)))?.id ?? items[0].id,
  );
  return { catalog, owned, choices, balance: user.balance, revision: row?.revision ?? 0 };
}
const error = (status, message) => ({ status, message });
export function getDesk(uid) {
  const db = openDb();
  return db.transaction(() => read(db, uid))();
}
export function saveDesk(uid, body = {}) {
  const db = openDb();
  const result = db
    .transaction(() => {
      const state = read(db, uid);
      if (!state) return error(403, "当前账号不可购买");
      const { choices, revision, cost } = body;
      if (!Array.isArray(choices) || choices.length !== catalog.length) return error(400, "请选择完整搭配");
      const items = catalog.map((group, i) => group.items.find((it) => it.id === choices[i]));
      if (items.some((it) => !it)) return error(400, "装扮与位置不匹配");
      if (revision !== state.revision) {
        if (choices.every((id, i) => id === state.choices[i])) return { state, charged: 0 };
        return error(409, "工位已在其他页面更新，请重新打开");
      }
      const purchases = items.filter((it) => it.price && !state.owned.includes(it.id));
      const total = purchases.reduce((sum, it) => sum + it.price, 0);
      if (cost !== total) return error(409, "价格或已购状态变化，请重新打开");
      if (total > state.balance) return error(402, "余额不足，本次未扣费");
      let balance = state.balance;
      for (const it of purchases) {
        db.prepare("INSERT INTO desk_ownership(user_id,item,price) VALUES(?,?,?)").run(uid, it.id, it.price);
        balance -= it.price;
        insertJiuCoinLedger(db, {
          userId: uid,
          delta: -it.price,
          balanceAfter: balance,
          reason: "desk_purchase",
          refType: "desk_item",
          refId: it.id,
          meta: { name: it.title },
        });
      }
      if (total)
        db.prepare("UPDATE users SET jiu_coin_balance=?, updated_at=datetime('now') WHERE id=?").run(balance, uid);
      db.prepare(
        `INSERT INTO desk_loadouts(user_id,choices,revision) VALUES(?,?,1)
      ON CONFLICT(user_id) DO UPDATE SET choices=excluded.choices,revision=revision+1`,
      ).run(uid, JSON.stringify(choices));
      return { state: read(db, uid), charged: total };
    })
    .immediate();
  if (result.charged) invalidateCoinBoardCache();
  return result;
}
