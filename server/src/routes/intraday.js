import { Router } from "express";
import { requireUser } from "../middleware/request.js";
import { ok, fail } from "../lib/http.js";
import { config } from "../lib/config.js";
import { checkCreateGameLimits, rateLimitFail } from "../lib/rateLimit.js";
import {
  archiveIntraday,
  createIntradaySession,
  forfeitIntradaySession,
  parseIntradayStake,
  parseIntradayTrades,
  peekIntradayCreate,
  settleIntradaySession,
} from "../lib/intraday.js";
import { unlockIntradayReview } from "../lib/intradayReview.js";

const router = Router();

function idempotencyKey(req) {
  return String(req.get("idempotency-key") || req.get("Idempotency-Key") || "");
}

function keyOk(key) {
  return key.length >= 8 && key.length <= 80 && /^[A-Za-z0-9_-]+$/.test(key);
}

router.post("/intraday/sessions", requireUser, (req, res) => {
  const createKey = idempotencyKey(req);
  if (!keyOk(createKey)) {
    return fail(res, 400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key 必填（8-80，字母数字）");
  }
  const stakeRaw = req.body ? req.body.stake : undefined;
  const leverageRaw = req.body ? req.body.leverage : undefined;
  const parsed = parseIntradayStake(stakeRaw, leverageRaw);
  const replay = peekIntradayCreate(req.user.id, createKey, parsed.stake);
  if (replay) {
    if (replay.error) return fail(res, replay.error.status, replay.error.code, replay.error.message, replay.error.details);
    return ok(res, replay.data, replay.status);
  }
  if (parsed.error) {
    return fail(res, parsed.error.status, parsed.error.code, parsed.error.message, parsed.error.details);
  }
  if (!config.intradayModeEnabled) {
    return fail(res, 403, "FEATURE_DISABLED", "韭币局（分时）暂未开放");
  }
  if (!config.cloudGamesEnabled) {
    return fail(res, 403, "CLOUD_GAMES_DISABLED", "当前暂停新建云端对局（已有对局仍可完成结算）");
  }
  const gameLimit = checkCreateGameLimits(req.user.id);
  if (gameLimit.limited) {
    return rateLimitFail(res, gameLimit.retryAfterSec, gameLimit.message);
  }
  const result = createIntradaySession(req.user.id, createKey, parsed.stake);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

router.post("/intraday/sessions/:id/settle", requireUser, (req, res) => {
  const parsed = parseIntradayTrades(req.body);
  if (parsed.error) {
    return fail(res, parsed.error.status, parsed.error.code, parsed.error.message);
  }
  const result = settleIntradaySession(req.user.id, String(req.params.id || ""), parsed.trades);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

router.post("/intraday/sessions/:id/forfeit", requireUser, (req, res) => {
  const result = forfeitIntradaySession(req.user.id, String(req.params.id || ""));
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

router.get("/intraday/sessions/:id", requireUser, (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const result = archiveIntraday(req.user.id, req.params.id);
  if (result.error) return fail(res, result.error.status, result.error.code, result.error.message);
  return ok(res, result.data);
});

router.post("/intraday/sessions/:id/review", requireUser, (req, res) => {
  res.set("Cache-Control", "no-store");
  const result = unlockIntradayReview(req.user.id, String(req.params.id || ""));
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

export default router;
