import test from "node:test";
import assert from "node:assert/strict";
import { prepareTestEnv, startTestServer } from "../helpers.js";
import { seedUser, balanceOf, NOW } from "./fixture.js";

prepareTestEnv();
const { config } = await import("../../src/lib/config.js");
const { openDb } = await import("../../src/db/connection.js");
const { createSession } = await import("../../src/lib/sessions.js");
const { createChallenge, acceptChallenge, markReady } = await import("../../src/lib/pvp/challenges.js");
const { forfeitMatch } = await import("../../src/lib/pvp/match.js");
const { setIntradaySessionPicker } = await import("../../src/lib/pvp/intradayMatch.js");
const { sendReaction, giftOptions, listIncoming } = await import("../../src/lib/pvp/reactions.js");
config.pvpBattleEnabled = config.pvpIntradayEnabled = true;
const http = await startTestServer();
test.after(() => http.stop());
const db = openDb();
setIntradaySessionPicker(() => ({
  code:"600519", name:"样本", date:"2024-08-08", prevCloseCents:1000,
  bars:Array.from({length:238},()=>[1000,100]),
}));
let seq = 0;
function pair(mode="daily", finish=true) {
  const n = ++seq;
  const a = seedUser(db,{name:"give"+n});
  const b = seedUser(db,{name:"receive"+n});
  const now = NOW + n * 100000;
  const made = createChallenge(db,{fromUserId:a,toUserId:b,mode,createKey:"gift-create-key-"+n,now});
  assert.ok(made.ok,JSON.stringify(made));
  const {matchId} = acceptChallenge(db,{challengeId:made.challenge.id,userId:b,now});
  markReady(db,{matchId,userId:a,now});
  assert.ok(markReady(db,{matchId,userId:b,now}).started);
  if (finish) assert.ok(forfeitMatch(db,{matchId,userId:b,now:now+15000,commandKey:"gift-forfeit-key-"+n}).ok);
  return { matchId, a, b };
}

for (const mode of ["daily","intraday"]) test(mode+" gift via HTTP credits only the opponent and survives re-open",async()=>{
  const {a,b,matchId} = pair(mode);
  const session = createSession(a);
  const headers = {Cookie:config.cookieName+"="+session.sessionToken};
  const url = "/api/v1/pvp/matches/"+matchId;
  const post = body => http.api(url+"/reactions",{method:"POST",headers,csrf:session.csrfToken,body});
  const before = [balanceOf(db,a),balanceOf(db,b)];
  assert.equal((await http.api(url,{headers})).json.data.gifts.prices.coffee,20);
  assert.equal((await post({kind:"coffee"})).status,409);
  assert.equal((await post({kind:"coffee",expectedCost:1})).status,409);
  assert.equal((await post({kind:"coffee",expectedCost:20,credit:999})).status,400);
  assert.equal((await post({kind:"coffee",expectedCost:20,effectOnly:"true"})).status,400);
  assert.equal((await post({kind:"coffee",expectedCost:20,effectOnly:true})).status,409);
  const body = {kind:"coffee",expectedCost:20};
  const res = await post(body);
  assert.equal(res.status,201,JSON.stringify(res.json));
  assert.equal(res.json.data.balance,before[0]-20);
  assert.equal(res.json.data.credit,undefined);
  assert.equal((await post(body)).status,409);
  assert.equal((await http.api(url,{headers})).json.data.gifts.sent,"coffee");
  assert.deepEqual([balanceOf(db,a),balanceOf(db,b)],[before[0]-20,before[1]+14]);
  const received = listIncoming(db,b).events;
  assert.equal(received.length,1);
  assert.equal(received[0].credit,14);
  assert.equal(listIncoming(db,b,received[0].id).events.length,0);
  assert.equal(listIncoming(db,a).events.length,0);
  assert.equal(db.prepare("SELECT count(*) n FROM jiu_coin_ledger WHERE ref_type='pvp_gift' AND ref_id=?").get(String(received[0].id)).n,2);
});

test("free, price rounding, blocked, insufficient, bots, strangers and unfinished games",()=>{
  const {a,b,matchId} = pair();
  const give = (kind,expectedCost) => sendReaction(db,{fromUserId:a,matchId,kind,expectedCost});
  assert.equal(give("coin",0).code,"BAD_PAYLOAD");
  assert.equal(sendReaction(db,{matchId,fromUserId:999999,kind:"leaf"}).code,"NOT_FOUND");
  db.prepare("INSERT INTO pvp_blocks VALUES (?,?,?)").run(b,a,NOW);
  assert.equal(give("flower",10).code,"GIFT_UNAVAILABLE");
  db.prepare("DELETE FROM pvp_blocks WHERE blocker_user_id=?").run(b);
  db.prepare("UPDATE users SET jiu_coin_balance=4 WHERE id=?").run(a);
  const poor = give("tomato",5);
  assert.equal(poor.code,"INSUFFICIENT_FUNDS");
  assert.equal(poor.message,"余额不足");
  db.prepare("UPDATE users SET jiu_coin_balance=5 WHERE id=?").run(a);
  const prev=balanceOf(db,b);
  assert.equal(give("tomato",5).ok,true);
  assert.equal(balanceOf(db,b),prev+4);
  db.prepare("UPDATE users SET is_bot=1 WHERE id=?").run(a);
  assert.equal(giftOptions(db,matchId,b).prices.pipe,50);
  assert.equal(sendReaction(db,{matchId,fromUserId:b,kind:"pipe",expectedCost:50}).code,"GIFT_MODE_CHANGED");
  assert.equal(sendReaction(db,{matchId,fromUserId:b,kind:"leaf"}).ok,true);
  assert.equal(balanceOf(db,b),prev+4);
  const playing=pair("daily",false);
  assert.equal(sendReaction(db,{matchId:playing.matchId,fromUserId:playing.a,kind:"leaf"}).code,"NOT_FINISHED");
});

test("credit failure rolls back the sender, receipt and both ledger rows",()=>{
  const {a,b,matchId}=pair();
  const prev=balanceOf(db,a);
  db.exec("CREATE TEMP TRIGGER fail_credit BEFORE INSERT ON jiu_coin_ledger WHEN NEW.reason='gift_received' BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  try {
    assert.throws(()=>sendReaction(db,{matchId,fromUserId:a,kind:"fish",expectedCost:10}),/test rollback/);
    assert.equal(balanceOf(db,a),prev);
    assert.equal(giftOptions(db,matchId,a).sent,null);
    assert.equal(listIncoming(db,b).events.length,0);
    assert.equal(db.prepare("SELECT count(*) n FROM jiu_coin_ledger WHERE user_id=? AND reason='gift_sent'").get(a).n,0);
  } finally { db.exec("DROP TRIGGER fail_credit"); }
});

test("limits paid sends and receipts by Shanghai day, without blocking free gifts", () => {
  const {a,b,matchId} = pair();
  const now = Date.parse("2026-12-19T15:59:59Z");
  const record = db.prepare("INSERT INTO pvp_gifts (match_id,sender_id,recipient_id,kind,cost,credit,day,created_ms) VALUES (?,?,?,'flower',10,7,'2026-12-19',?)");
  for (let i=0; i<10; i++) {
    const other = pair();
    record.run(other.matchId,a,b,now-1000);
  }
  const send = (time) => sendReaction(db,{matchId,fromUserId:a,kind:"flower",expectedCost:10,now:time});
  assert.equal(send(now).code,"GIFT_LIMIT");
  assert.equal(send(now+1000).ok,true);
  assert.equal(listIncoming(db,b,0,now+1000).events.at(-1).credit,7);
});

for (const mode of ["daily", "intraday"]) test(mode+" practice gifts: six choices, explicit effect-only confirmation and no bot income", async () => {
  const {a,b,matchId} = pair(mode);
  db.prepare("UPDATE users SET is_bot=1 WHERE id=?").run(b);
  const session = createSession(a);
  const headers = { Cookie: config.cookieName+"="+session.sessionToken };
  const url = "/api/v1/pvp/matches/"+matchId;
  const post = body => http.api(url+"/reactions",{method:"POST",headers,csrf:session.csrfToken,body});
  const before = [balanceOf(db,a),balanceOf(db,b)];
  const opts = (await http.api(url,{headers})).json.data.gifts;
  assert.deepEqual(opts.prices, {leaf:0,tomato:5,fish:10,flower:10,coffee:20,pipe:50});
  assert.equal(opts.effectOnly,true);
  const gift = {kind:"coffee",expectedCost:20};
  assert.equal((await post(gift)).status,409);
  assert.equal(balanceOf(db,a),before[0]);
  const request = {...gift,effectOnly:true};
  const result = await post(request);
  assert.equal(result.status,201,JSON.stringify(result.json));
  assert.equal((await post(request)).status,409);
  assert.deepEqual([balanceOf(db,a),balanceOf(db,b)],[before[0]-20,before[1]]);
  assert.equal(db.prepare("SELECT credit FROM pvp_gifts WHERE match_id=?").get(matchId).credit,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM jiu_coin_ledger WHERE user_id=? AND reason='gift_received'").get(b).n,0);
  assert.equal(sendReaction(db,{matchId,fromUserId:b,kind:"leaf"}).status,403);
});

test("bot daily received count does not block human senders from throwing paid practice gifts", () => {
  const {a,b,matchId} = pair("daily");
  db.prepare("UPDATE users SET is_bot=1 WHERE id=?").run(b);
  const now = Date.parse("2026-12-20T04:00:00Z");
  const record = db.prepare("INSERT INTO pvp_gifts (match_id,sender_id,recipient_id,kind,cost,credit,day,created_ms) VALUES (?,?,?,'flower',10,0,'2026-12-20',?)");
  for (let i=0; i<10; i++) {
    const other = pair("daily");
    record.run(other.matchId,other.a,b,now-1000);
  }
  const res = sendReaction(db,{matchId,fromUserId:a,kind:"tomato",expectedCost:5,effectOnly:true,now});
  assert.equal(res.ok,true);
});
