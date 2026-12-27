import { stocks, times, profiles, CAPITAL } from "../../../shared/miniGames.js";
// Ten quotes plus closing auction, in fen. The first three paths are stable for older saves.
const tapes = [
  [1070, 1025, 1005, 954, 965, 965, 1038, 1020, 1062, 1050, 1093],
  [1025, 1030, 1055, 995, 974, 974, 1010, 978, 952, 935, 911],
  [965, 955, 975, 933, 938, 938, 970, 985, 1030, 1005, 1014],
  [1010, 961, 978, 925, 950, 950, 1020, 1035, 1050, 1068, 1085],
  [974, 985, 1010, 1000, 1060, 1060, 1075, 1020, 998, 960, 942],
  [1006, 1018, 995, 985, 1012, 1012, 1028, 1015, 996, 1014, 1002],
];
export const pathCount = tapes.length;
export function beginDay(stock, path = Math.floor(Math.random() * tapes.length)) {
  return {
    edition: 2,
    sideStories: true,
    stock,
    path,
    i: 0,
    cash: CAPITAL / 2,
    old: 50000,
    fresh: 0,
    mood: 65,
    job: 40,
    notes: [],
    orders: 0,
  };
}
// The quote tape is chosen once at entry. Different sectors have different
// volatility, not different initial wealth. All trades are in 100-share lots.
const quoteAt = (d, i) => {
  const path = Number.isInteger(d.path) ? d.path : 0;
  const stock = Number.isInteger(d.stock) ? d.stock : 0;
  return 1000 + Math.round((tapes[path][i] - 1000) * (profiles[stock]?.[0] || 1));
};
const quote = (d) => quoteAt(d, d.i);
const PREV_CLOSE = 1000;
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function sessionMinutes(time) {
  const [h, m] = String(time).split(":").map(Number);
  return h * 60 + m;
}
function bridge(from, to, steps, rand, wobble) {
  const pts = [];
  for (let s = 1; s < steps; s++) {
    const u = s / steps;
    const base = from + (to - from) * u;
    const wave = Math.sin(Math.PI * u) * (rand() - 0.5) * 2 * wobble;
    pts.push(Math.max(1, Math.round(base + wave)));
  }
  pts.push(to);
  return pts;
}
export function dayTape(d) {
  const path = Number.isInteger(d.path) ? d.path : 0;
  const stock = Number.isInteger(d.stock) ? d.stock : 0;
  const view = { path, stock };
  const done = d.i >= times.length;
  const lastAct = done ? times.length - 1 : Math.max(0, Math.min(d.i, times.length - 1));
  const anchors = [];
  for (let i = 0; i <= lastAct; i++) {
    anchors.push({ i, t: times[i], fen: quoteAt(view, i) });
  }
  if (done) anchors.push({ i: times.length, t: "15:00", fen: quoteAt(view, times.length) });
  const scale = profiles[stock]?.[0] || 1;
  const wobble = Math.max(2, Math.round(6 * scale));
  const points = [{ t: anchors[0].t, fen: anchors[0].fen, act: 0 }];
  for (let a = 1; a < anchors.length; a++) {
    const prev = anchors[a - 1];
    const next = anchors[a];
    const gap = Math.max(1, sessionMinutes(next.t) - sessionMinutes(prev.t));
    const steps = Math.max(3, Math.min(8, Math.round(gap / 6)));
    const rand = mulberry32((stock + 1) * 10007 + (path + 1) * 9176 + a * 131);
    const mids = bridge(prev.fen, next.fen, steps, rand, wobble);
    const startMin = sessionMinutes(prev.t);
    for (let s = 0; s < mids.length; s++) {
      const u = (s + 1) / mids.length;
      const minute = Math.round(startMin + gap * u);
      const hh = String(Math.floor(minute / 60)).padStart(2, "0");
      const mm = String(minute % 60).padStart(2, "0");
      points.push({
        t: s === mids.length - 1 ? next.t : `${hh}:${mm}`,
        fen: mids[s],
        act: s === mids.length - 1 ? next.i : null,
      });
    }
  }
  const marks = (d.notes || [])
    .map((note, i) => {
      if (!note || !note.shares) return null;
      return {
        i,
        t: times[i] || "15:00",
        fen: note.price,
        side: note.shares > 0 ? "buy" : "sell",
        shares: Math.abs(note.shares),
      };
    })
    .filter(Boolean);
  const fens = points.map((p) => p.fen);
  const last = points.at(-1);
  return {
    prevClose: PREV_CLOSE,
    points,
    marks,
    lastFen: last.fen,
    highFen: Math.max(...fens),
    lowFen: Math.min(...fens),
    closeFen: done ? quoteAt(view, times.length) : last.fen,
  };
}
const amount = (n) => n.toLocaleString("zh-CN");
const yuan = (p) => (p / 100).toFixed(2);
const worth = (d) => d.cash + ((d.old + d.fresh) * quote(d)) / 100;
// Morning choice → lunch invitation → closing decision. Existing saves keep their original options.
const errands = [
  {
    lunch: "老王举着那张截图：午盘直播，你来当嘉宾？",
    accept: ["只讲踩过的坑", 0, 9, -3, "直播间涌进了整个财务部", "lunch"],
    follow: ["回直播间翻弹幕", 0, -4, 8, "榜一大哥的头像怎么像老板？", "onAir"],
    final: "成绩单该交了。榜一发来连麦申请：是老板！",
    resolve: ["接通，反问老板持仓", 0, 16, -12, "老板秒下线，直播间全在刷问号", "tip"],
    badge: "直播翻车",
  },
  {
    lunch: "老王拿最后一个鸡腿打赌：你能找出周报里第三个错吗？",
    accept: ["拿红笔，接招", 0, -4, 16, "第三个错：署名还是前任同事", "lunch"],
    follow: ["抢救错发的周报", 0, -6, 16, "撤回失败，老板已读", "typo"],
    final: "打印机里有封辞职信，背面印的正是你的周报。",
    resolve: ["翻到背面，现场改稿", 0, 6, 18, "老板圈了个优，又在正面批了个不同意", "report"],
    badge: "改稿之王",
  },
  {
    lunch: "老王拎着两份盒饭：早上咖啡我请了，下午你替我接个电话？",
    accept: ["收下盒饭，替他值班", 0, 14, -3, "老王把座机转到了你桌上", "lunch"],
    follow: ["接起老王的分机", 0, 8, -5, "电话那头：请问哪位订了四十杯咖啡？", "delivery"],
    final: "网管刚修好电脑，四十杯咖啡堵住了门。老王还没回来。",
    resolve: ["推着咖啡车去开会", 0, 12, 12, "全员到齐，比老板点名还管用", "pitch"],
    badge: "咖啡救场",
  },
];
// Optional reactions never consume a trading decision. Expiry is checked on the server.
const reactions = {
  boss: { hideScreen: ["job", 8, "切回周报"] },
  phone: { answer: ["mood", 8, "老王请客"], mute: ["job", 6, "专心赶稿"] },
};
export function reactDay(d, action, now = Date.now()) {
  const event = d.event;
  if (!event || event.result || now >= event.until || !Object.hasOwn(reactions[event.kind], action)) return false;
  const [stat, bonus, text] = reactions[event.kind][action];
  const gain = Math.min(100 - d[stat], bonus);
  d[stat] += gain;
  event.result = text + " · " + (stat === "job" ? "工作" : "心态") + (gain ? " +" + gain : "已满");
  return true;
}

function scene(d) {
  const [name, , news, shock, update] = stocks[d.stock],
    price = quote(d);
  // [choice, shares, mood delta, work delta, consequence, story flag]
  const buy = (cap, m, j, why) => {
    const q = Math.min(cap, Math.floor(d.cash / price) * 100);
    return q
      ? ["买入 " + amount(q) + " 股", q, m, j, why]
      : ["余额不够，记一笔模拟单", 0, 2, 2, "连一手都买不起，笔记本倒是还有空位"];
  };
  const sell = (cap, m, j, why) => {
    const q = Math.min(cap, d.old);
    return q
      ? ["卖出 " + amount(q) + " 股", -q, m, j, why]
      : d.fresh
        ? ["查看可卖数量", 0, -2, 5, "今天新买的还锁着。你在屏幕上贴了张 T+1 便签"]
        : ["空仓围观群聊", 0, 3, 2, "你没有持仓，倒比群主还关心股价"];
  };
  switch (d.i) {
    case 0:
      return [
        "竞价结束",
        "晨会群已经在催到场。" +
          name +
          "今天有场「" +
          news +
          "」。老板要看周报，你打开文件，里面只有四个字：下周计划。",
        [
          buy(40000, 8, -12, "成交了，周报倒是还没动。早会还差你一个"),
          sell(50000, 4, 0, "底仓清空，鼠标终于移向周报"),
          ["先写周报，仓位不动", 0, 3, 22, "写了半页，标题占了四行。思考那栏还空着", "report"],
        ],
      ];
    case 1:
      return [
        "同事发来一个问号",
        d.orders
          ? "早会刚开，老王瞄到了成交提示：「老师，下一步怎么说？」"
          : "老王看见你安静地打字，眉头皱着：「今天连盘都不看了？」",
        [
          ["答应收盘给他看实盘", 0, 7, -6, "老王把你的备注改成了营业部", "promise"],
          ["把周报发给他帮忙看看", 0, 2, 15, "老王发现你把今年写成了去年，还问思考在哪里", "report"],
          ["拉上他去楼下买咖啡", 0, 12, -8, "别问，问就是开会去了。咖啡是老王请的，午饭轮到你了", "friend"],
        ],
      ];
    case 2:
      return [
        "早会点名",
        d.report
          ? "老板翻到了你的风险分析页，问你举个例子。"
          : "投屏已经亮了，空白的周报格外刺眼。",
        [
          ["拿刚才的走势举例", 0, -4, d.report ? 16 : -10, "客户问这张图的横坐标为什么是九点半", "exposed"],
          ["关掉行情，认真讲项目", 0, 1, 20, "老板让你下午再给客户讲一遍", "pitch"],
          sell(20000, -5, -12, "提示音响彻会议室，老板也听见了"),
        ],
      ];
    case 3:
      return [
        "突发消息",
        shock +
          "。群里一片问号。" +
          (d.fresh ? "你今天新买的份额还不能卖。" : ""),
        [
          sell(50000, 8, 0, "你撤掉了手里能卖的底仓，屏幕秒切回表格"),
          buy(25000, -12, -6, "老王问你是在补仓还是补课"),
          [profiles[d.stock][1], 0, 5, 8, profiles[d.stock][2], "checked"],
        ],
      ];
    case 4:
      return [
        "午休来电",
        d.checked
          ? "你刚核对完资料，跨部门的人还没回。老王打来电话想确认细节。"
          : d.promise
            ? "老王问你还记不记得早上的约定。微信群里已经有人在传裁员。"
            : "老王听了半天小道消息，来找你拿主意。",
        [
          ["只转发原始消息", 0, 6, 4, "老王说这回总算有出处了", "friend"],
          ["把持仓截图发进群", 0, 8, -9, "截图被置顶，连老板也点了个赞", "tip"],
          ["先把未交的材料补齐", 0, -4, 18, "周报终于过审，手机却多了十条未读", "report"],
        ],
      ];
    case 5: {
      const errand = !d.tip && errands[d.morning];
      return [
        "迟到的午饭",
        errand
          ? errand.lunch
          : d.friend
            ? "刚准备下楼吃饭，老王拎着两份盒饭过来了，问你晚上打算吃什么。"
            : d.tip
              ? "午饭桌上所有人都在等你讲那张截图。食堂窗口已经排起了队。"
              : "食堂只剩最后一个鸡腿，隔壁工位也在排队。老板邮件这时甩来一堆 comments。",
        [
          errand ? errand.accept : ["和老王分一份饭", 0, 14, 0, "老王分给你半个鸡腿，约好收盘一起复盘", "lunch"],
          ["趴下睡二十分钟", 0, 22, -5, "梦里涨停了两次，醒来手都麻了，行情早就变了", "nap"],
          ["赶工做客户演示", 0, -8, 25, "材料发出去了，午饭也凉了", "pitch"],
        ],
      ];
    }
    case 6:
      return [
        "午后反转",
        update +
          "。" +
          (d.nap
            ? "你刚睡醒，差点点错交易方向。脑子像裹了层棉花。"
            : d.checked
              ? "和你上午查到的线索对上了。"
              : "老王又开始刷屏。") +
          "需求被改了，群里还在对为什么被改。",
        [
          buy(30000, 5, -10, "又一笔成交，账户可用资金跟着缩水"),
          sell(50000, 6, 0, "清掉了可卖份额，老王发来一个问号"),
          ["静音，去见客户", 0, 2, 18, "客户很欣赏你不看手机的习惯。对方其实就关心还能涨多少", "pitch"],
        ],
      ];
    case 7:
      if (d.edition === 2 && d.checked) {
        return [
          "老板站在你背后",
          "还没来得及切回表格，老板看到了你的笔记：「" +
            profiles[d.stock][2] +
            "。这条线索能给客户看吗？」同一时段又甩来几件加急，新的永远排第一。",
          [
            ["补齐证据，写成简报", 0, -5, 18, "简报发出去了，老板让你在收盘前补一条结论", "brief"],
            ["先发给老王，看看他的反应", 0, 8, -4, "老王把你的笔记转进了股友群", "tip"],
            sell(20000, 4, -8, "你先减了仓，老板还在等你回答"),
          ],
        ];
      }
      return [
        "老板站在你背后",
        d.exposed
          ? "老板指着你的屏幕：「早会那张图，后来怎么走的？」工位背后就是玻璃，他站在外面也能看见。"
          : d.pitch
            ? "客户临时想听你亲自讲两句。对方其实就关心这票还能涨多少。"
            : "你还没来得及切回表格，老板就来了。一进门就能瞟到屏幕上是啥。",
        [
          [
            "主动讲项目进度",
            0,
            -4,
            d.report || d.pitch ? 20 : 7,
            "老板留下了一张待办清单，每条都标了立刻完成",
            "report",
          ],
          ["把行情最小化，假装死机", 0, -9, -10, "老板真的叫来了网管", "crash"],
          ["坦白今天的操作", 0, 10, -4, "老板说他也在看同一只票", "tip"],
        ],
      ];
    case 8:
      return [
        "收盘倒计时十分钟",
        d.orders === 0
          ? "你还没下单。有人已经把包背起来，又放下了。"
          : d.old + d.fresh === 0
            ? "持仓空了，老王问会不会后悔。尾盘还有人在等回升。"
            : "账面浮动 " +
              amount(Math.round(worth(d) - CAPITAL)) +
              " 元。老王问你还动不动。",
        [
          sell(50000, 4, -3, "最后一笔底仓也成交了"),
          buy(10000, -10, -9, "又添了一笔明天才能卖的仓位"),
          d.acceptedErrand && !d.brief
            ? errands[d.morning].follow
            : [
                d.pitch ? "给客户回电话" : "把交易软件缩到角落",
                0,
                8,
                10,
                d.pitch ? "客户想约明早开盘，你看了眼持仓" : "你在收盘前把明天的事都安排好了",
                "plan",
              ],
        ],
      ];
    case 9:
      if (d.brief)
        return [
          "收盘铃响",
          "人事问你为什么打印机里有封辞职信。偏偏这时客户追问：「" + name + "的消息，算落实了吗？」",
          [
            ["附上原始记录，只写核实过的部分", 0, 8, 14, "客户收下了简报，老王也撤回了群里的小道消息", "verified"],
            ["贴上自己的盈亏截图", 0, 5, -10, "客户回了句：我问的是公司，不是你的账户", "tip"],
            ["把简报和辞职信一起收进抽屉", 0, -6, -8, "收盘铃响了，草稿箱里还有一封没发出的邮件", "draft"],
          ],
        ];
      return [
        "收盘铃响",
        d.followed
          ? errands[d.morning].final
          : d.promise
            ? "答应给老王的成绩单该交了。收盘铃一响，群里又开始问割肉还是抄底。"
            : d.crash
              ? "网管刚修好电脑，打印机却吐出一封辞职信。"
              : "人事问你为什么打印机里有封辞职信。到点了，有人最少还要再坐一会儿才敢走。",
        [
          d.followed
            ? errands[d.morning].resolve
            : [
                d.orders ? "给老王看今天的成交记录" : "给老王看空白的成交记录",
                0,
                6,
                -3,
                d.orders ? "老王把你拉进了三个复盘群" : "老王说，原来高手都不动手",
                "tip",
              ],
          [d.followed ? "折架纸飞机飞向老板" : "把辞职信折成纸飞机", 0, 10, 10, "纸飞机精准落到了老板桌上", "plane"],
          ["盯到收盘，不再操作", 0, -18, -10, "收盘铃响了，你终于松开鼠标。基金收益曲线比KPI还难看", "watch"],
        ],
      ];
    default:
      throw new Error("day already finished");
  }
}
export function act(d, n) {
  if (!Number.isInteger(n) || n < 0 || n > 2) throw new Error("invalid choice");
  const [label, q, m, j, result, flag] = scene(d)[2][n];
  const price = quote(d);
  if (q > 0) d.fresh += q;
  else d.old += q;
  d.cash -= (q * price) / 100;
  if (q) d.orders++;
  if (flag) d[flag] = true;
  d.mood = Math.min(100, Math.max(0, d.mood + m));
  d.job = Math.min(100, Math.max(0, d.job + j));
  if (d.sideStories && d.i === 1) d.morning = n;
  if (d.i === 5 && !d.tip && errands[d.morning] && n === 0) d.acceptedErrand = true;
  if (d.i === 8 && d.acceptedErrand && !d.brief && n === 2) d.followed = true;
  const note = { label, result, price, shares: q };
  if (d.followed && d.i === 9 && n === 0) note.badge = errands[d.morning].badge;
  if (d.event?.result) note.reaction = d.event.result;
  d.notes.push(note);
  d.i++;
  if (d.event) delete d.event;
  if (d.sideStories && (d.i === 2 || d.i === 4)) {
    d.event = { kind: d.i === 2 ? "boss" : "phone", until: Date.now() + 10000 };
  }
}
export function ending(d) {
  const v = worth(d);
  if (d.mood <= 27) return 6;
  if (d.job <= 20) return 5;
  if (d.promise && d.tip) return 2;
  if (d.old + d.fresh === 0) return d.notes.filter((n) => n.shares < 0).at(-1).price > quote(d) ? 8 : 4;
  if (!d.orders) return 10;
  if (d.friend && d.lunch) return 11;
  if (d.plane) return 9;
  if (d.job >= 95 && d.report) return 1;
  if (v >= 1050000) return 0;
  if (d.fresh && v < CAPITAL) return 3;
  return 7;
}
export function dayEpilogue(d) {
  const pnl = Math.round(worth(d) - CAPITAL);
  const beats = [];
  if (d.job <= 35) {
    beats.push({
      time: "15:05",
      text: "收盘铃刚停，老板把周报打回来，思考那栏还空着。你把电脑重新打开。",
    });
  } else if (d.verified) {
    beats.push({
      time: "15:05",
      text: "客户回了句材料清楚。你把简报存进文件夹，桌上那封辞职信还压在打印机旁边。",
    });
  } else if (d.pitch || d.report) {
    beats.push({
      time: "15:05",
      text: "你把周报和客户材料又对了一遍。老板回了个收到，顺手又丢来两条 comments。",
    });
  } else {
    beats.push({
      time: "15:05",
      text: "你把交易软件缩到角落，假装还在改表。包已经放到脚边，又被你踢了回去。",
    });
  }
  if (d.job >= 60 && !d.crash) {
    beats.push({
      time: "18:35",
      text:
        pnl >= 0
          ? "地铁上你没再打开交易页。股友群还在刷收盘截图，你把通知按掉了。"
          : "地铁上有人外放收盘新闻。你把耳机戴上，账户数字还在眼前晃。",
    });
  } else {
    beats.push({
      time: "18:35",
      text: "加班盒饭凉了。你一边扒饭一边翻群，有人在问今天到底谁卖在了高点。",
    });
  }
  if (d.mood <= 30) {
    beats.push({
      time: "21:30",
      text: "到家后手机扣在桌上。今天的分时还在脑子里来回走，你决定先不看。",
    });
  } else if (d.friend && d.lunch) {
    beats.push({
      time: "21:30",
      text: "老王又发来半个鸡腿的表情。你回了个收到，这才把今天从工位上卸下来。",
    });
  } else {
    beats.push({
      time: "21:30",
      text: "洗完澡你又点开一眼收盘价，然后把手机扣上。明天还要开盘。",
    });
  }
  let monologue;
  if (d.mood <= 27) monologue = "心态先收盘了。数字还在跳，你已经不想再解释今天为什么手抖。";
  else if (d.job <= 20) monologue = "盘是看完了，活却没看完。收盘之后，真正难熬的是把周报重新打开。";
  else if (pnl >= 20000) monologue = "账户是红的，周报却还欠着思考。今天到底算赢了盘，还是只是赶上了收盘铃。";
  else if (pnl <= -20000) monologue = "曲线比这周的进度还难看。你把复盘写到一半，决定先把明天的事排上。";
  else if (d.verified) monologue = "线索总算落到了纸面上。赚没赚到另说，至少客户问的时候你拿得出出处。";
  else if (!d.orders) monologue = "一整天没动手，倒把办公室的茶续了几回。收盘之后，你居然觉得这样也不坏。";
  else monologue = "没赚到大钱，也没把工作彻底砸了。收盘之后，你只想把这一天从脑子里清出去。";
  return { beats, monologue };
}
export function publicDay(d, { includeTape = true } = {}) {
  const done = d.i === times.length;
  const remaining = d.event && !d.event.result ? d.event.until - Date.now() : 0;
  const [title, desc, options] = done ? [null, null, []] : scene(d);
  return {
    i: d.i,
    stock: d.stock,
    cash: d.cash,
    old: d.old,
    fresh: d.fresh,
    mood: d.mood,
    job: d.job,
    price: yuan(quote(d)),
    wealth: worth(d),
    sticker:
      (d.i === 5 && !d.tip) || (d.i === 8 && d.acceptedErrand && !d.brief) || d.followed
        ? ["phone", "book", "coffee"][d.morning] || null
        : null,
    event: remaining > 0 ? { kind: d.event.kind, left: remaining } : null,
    impact: d.event?.result || null,
    investigation:
      done && d.edition === 2 && d.checked
        ? d.verified
          ? "核实完成 · 客户采纳"
          : d.brief
            ? "提交简报 · 未完成核实"
            : "找到线索 · 未提交简报"
        : null,
    notes: d.notes,
    title,
    desc,
    options: options.map((o) => o[0]),
    epilogue: done ? dayEpilogue(d) : null,
    tape: includeTape ? dayTape(d) : undefined,
  };
}
