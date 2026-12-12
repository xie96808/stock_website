import { Router } from "express";
import { requireUser } from "../middleware/request.js";
import { ok, fail } from "../lib/http.js";
import { config } from "../lib/config.js";
import { checkCreateGameLimits, rateLimitFail } from "../lib/rateLimit.js";
import { chargeIntradayCreate, settleIntradaySession } from "../lib/intraday.js";

const router = Router();

router.post("/intraday/sessions", requireUser, (req, res) => {
  if (!config.intradayModeEnabled) {
    return fail(res, 403, "FEATURE_DISABLED", "分时做 T 暂未开放");
  }
  if (!config.cloudGamesEnabled) {
    return fail(res, 403, "CLOUD_GAMES_DISABLED", "当前暂停新建云端对局（已有对局仍可完成结算）");
  }
  const createKey = String(req.get("idempotency-key") || req.get("Idempotency-Key") || "");
  if (createKey.length < 8 || createKey.length > 80 || !/^[A-Za-z0-9_-]+$/.test(createKey)) {
    return fail(res, 400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key 必填（8-80，字母数字）");
  }
  const gameLimit = checkCreateGameLimits(req.user.id);
  if (gameLimit.limited) {
    return rateLimitFail(res, gameLimit.retryAfterSec, gameLimit.message);
  }
  const result = chargeIntradayCreate(req.user.id, createKey);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

router.post("/intraday/sessions/:id/settlement", requireUser, (req, res) => {
  const result = settleIntradaySession(req.user.id, req.params.id, req.body);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

export default router;
