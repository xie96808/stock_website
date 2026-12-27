import { stocks, profiles } from "../shared/miniGames.js";
/** Frontend-only art paths for 「股神的一天」. Files live under assets/ so the
 *  release fingerprint step leaves the URLs unchanged. */

export const ENDING_ART_DIR = "assets/mini-games/endings/";
export const SCENE_ART_DIR = "assets/mini-games/scenes/";

export const ENDING_ART_FILES = Object.freeze([
  "ending-00-gongwei-gushen.jpg",
  "ending-01-zhoubao-baoweizhan.jpg",
  "ending-02-gebizhuo-mingdeng.jpg",
  "ending-03-changqi-gudong.jpg",
  "ending-04-wanmei-maifei.jpg",
  "ending-05-daixin-kanpan.jpg",
  "ending-06-xintai-bengle.jpg",
  "ending-07-daka-xiaban.jpg",
  "ending-08-kongcang-biyu.jpg",
  "ending-09-zhifeiji-cizhixin.jpg",
  "ending-10-wenzuo-diaoyutai.jpg",
  "ending-11-wuxiu-hehuoren.jpg",
]);

export const SCENE_ART_FILES = Object.freeze([
  "scene-01-0-maozhua.jpg",
  "scene-01-1-changfeng.jpg",
  "scene-01-2-yunshang.jpg",
  "scene-01-3-xinghe.jpg",
  "scene-01-4-nanshan.jpg",
  "scene-01-5-shenlan.jpg",
  "scene-02-a-chengjiao-tishi.jpg",
  "scene-02-b-anjing-dazi.jpg",
  "scene-03-a-fengxian-fenxi.jpg",
  "scene-03-b-kongbai-zhoubao.jpg",
  "scene-04-0-maopajia.jpg",
  "scene-04-1-tuoche.jpg",
  "scene-04-2-laotu.jpg",
  "scene-04-3-buhege-zhang.jpg",
  "scene-04-4-qingkucun.jpg",
  "scene-04-5-gangkou-dawu.jpg",
  "scene-05-a-yuanpian-dianhua.jpg",
  "scene-05-b-zaoshang-yueding.jpg",
  "scene-05-c-xiaodao-xiaoxi.jpg",
  "scene-06-a-liangfen-hefan.jpg",
  "scene-06-b-wufan-jietu.jpg",
  "scene-06-c-zuihou-jitui.jpg",
  "scene-07-0-maozhua.jpg",
  "scene-07-1-changfeng.jpg",
  "scene-07-2-yunshang.jpg",
  "scene-07-3-xinghe.jpg",
  "scene-07-4-nanshan.jpg",
  "scene-07-5-shenlan.jpg",
  "scene-07-mood-checked.jpg",
  "scene-07-mood-laowang.jpg",
  "scene-07-mood-nap.jpg",
  "scene-08-a-zaohui-natu.jpg",
  "scene-08-b-kehu-jiangjie.jpg",
  "scene-08-c-laoban-beihou.jpg",
  "scene-09-a-hai-mei-xiadan.jpg",
  "scene-09-b-chicang-kong.jpg",
  "scene-09-c-fudong-yingkui.jpg",
  "scene-10-a-chengjidan.jpg",
  "scene-10-b-wangguan-cizhixin.jpg",
  "scene-10-c-renshi-cizhixin.jpg",
]);

const ACT1 = [
  ["猫爪科技", "scene-01-0-maozhua.jpg"],
  ["长风动力", "scene-01-1-changfeng.jpg"],
  ["云上茶社", "scene-01-2-yunshang.jpg"],
  ["星河精工", "scene-01-3-xinghe.jpg"],
  ["南山酒业", "scene-01-4-nanshan.jpg"],
  ["深蓝远航", "scene-01-5-shenlan.jpg"],
];

const ACT4 = [
  ["猫爬架模型", "scene-04-0-maopajia.jpg"],
  ["记者正在拍拖车", "scene-04-1-tuoche.jpg"],
  ["去年的老图", "scene-04-2-laotu.jpg"],
  ["不合格章", "scene-04-3-buhege-zhang.jpg"],
  ["低价清库存", "scene-04-4-qingkucun.jpg"],
  ["港口大雾", "scene-04-5-gangkou-dawu.jpg"],
];

const ACT7 = [
  ["猫爬架卖断货", "scene-07-0-maozhua.jpg"],
  ["忘了充电", "scene-07-1-changfeng.jpg"],
  ["联名杯比茶还抢手", "scene-07-2-yunshang.jpg"],
  ["章拿反了", "scene-07-3-xinghe.jpg"],
  ["新品第一批售罄", "scene-07-4-nanshan.jpg"],
  ["货轮终于出港", "scene-07-5-shenlan.jpg"],
];

// Reuse a matching sector illustration without changing the original six or the gallery.
for (let id = 6; id < stocks.length; id++) {
  const family = profiles[id][3];
  for (const [pairs, field] of [[ACT1,0],[ACT4,3],[ACT7,4]]) {
    pairs.push([stocks[id][field], pairs[family][1]]);
  }
}

function sceneSrc(file) {
  return file ? SCENE_ART_DIR + file : "";
}

function matchNeedle(text, pairs) {
  for (const [needle, file] of pairs) {
    if (text.includes(needle)) return sceneSrc(file);
  }
  return "";
}

export function endingArtSrc(index) {
  const file = ENDING_ART_FILES[index];
  return file ? ENDING_ART_DIR + file : "";
}

/**
 * Map act (1..10) + scenario desc to a scene file under assets/mini-games/scenes/.
 * Act 7: nap / checked use the mood illustration; otherwise the stock update image.
 */
export function resolveDayScene(act, desc) {
  const text = String(desc || "");
  switch (Number(act)) {
    case 1:
      return matchNeedle(text, ACT1);
    case 2:
      if (text.includes("成交提示")) return sceneSrc("scene-02-a-chengjiao-tishi.jpg");
      if (text.includes("安静地打字")) return sceneSrc("scene-02-b-anjing-dazi.jpg");
      return "";
    case 3:
      if (text.includes("风险分析页")) return sceneSrc("scene-03-a-fengxian-fenxi.jpg");
      if (text.includes("空白的周报")) return sceneSrc("scene-03-b-kongbai-zhoubao.jpg");
      return "";
    case 4:
      return matchNeedle(text, ACT4);
    case 5:
      if (text.includes("刚看完原片") || text.includes("刚核对完资料")) return sceneSrc("scene-05-a-yuanpian-dianhua.jpg");
      if (text.includes("早上的约定")) return sceneSrc("scene-05-b-zaoshang-yueding.jpg");
      if (text.includes("小道消息")) return sceneSrc("scene-05-c-xiaodao-xiaoxi.jpg");
      return "";
    case 6:
      if (text.includes("两份盒饭")) return sceneSrc("scene-06-a-liangfen-hefan.jpg");
      if (text.includes("那张截图")) return sceneSrc("scene-06-b-wufan-jietu.jpg");
      if (text.includes("最后一个鸡腿")) return sceneSrc("scene-06-c-zuihou-jitui.jpg");
      return "";
    case 7:
      if (text.includes("你刚睡醒")) return sceneSrc("scene-07-mood-nap.jpg");
      if (text.includes("线索对上了")) return sceneSrc("scene-07-mood-checked.jpg");
      if (text.includes("老王又开始刷屏")) {
        const stockSrc = matchNeedle(text, ACT7);
        return stockSrc || sceneSrc("scene-07-mood-laowang.jpg");
      }
      return matchNeedle(text, ACT7);
    case 8:
      if (text.includes("早会那张图")) return sceneSrc("scene-08-a-zaohui-natu.jpg");
      if (text.includes("亲自讲两句")) return sceneSrc("scene-08-b-kehu-jiangjie.jpg");
      if (text.includes("切回表格")) return sceneSrc("scene-08-c-laoban-beihou.jpg");
      return "";
    case 9:
      if (text.includes("还没下单")) return sceneSrc("scene-09-a-hai-mei-xiadan.jpg");
      if (text.includes("持仓空了")) return sceneSrc("scene-09-b-chicang-kong.jpg");
      if (text.includes("账面浮动")) return sceneSrc("scene-09-c-fudong-yingkui.jpg");
      return "";
    case 10:
      if (text.includes("成绩单该交了")) return sceneSrc("scene-10-a-chengjidan.jpg");
      if (text.includes("网管刚修好电脑")) return sceneSrc("scene-10-b-wangguan-cizhixin.jpg");
      if (text.includes("打印机里有封辞职信")) return sceneSrc("scene-10-c-renshi-cizhixin.jpg");
      return "";
    default:
      return "";
  }
}
