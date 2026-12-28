import { getDesk, saveDesk } from "../lib/desk.js";
import { Router } from "express";
import { requireUser } from "../middleware/request.js";
import { ok, fail } from "../lib/http.js";
import { pvpCosmeticsEnabled, buyCosmetic, equipEntrance, getCosmeticState } from "../lib/cosmetics.js";
import { findUserById, publicUser } from "../lib/users.js";

const router = Router();

/** 对战装扮 state. enabled:false (not 404) when the flag is off, so the client just hides the entry. */
router.get("/me/cosmetics", requireUser, (req, res) => {
  res.set("Cache-Control", "no-store");
  if (!pvpCosmeticsEnabled()) return ok(res, { enabled: false });
  return ok(res, getCosmeticState(req.user.id));
});

router.post("/me/cosmetics/equip-entrance", requireUser, (req, res) => {
  res.set("Cache-Control", "no-store");
  const r = equipEntrance(req.user.id, req.body?.id);
  if (r.error) return fail(res, r.error.status, r.error.code, r.error.message, r.error.details);
  return ok(res, { ...r.data, user: publicUser(findUserById(req.user.id)) }, r.status);
});

router.post("/me/cosmetics/:id/buy", requireUser, (req, res) => {
  res.set("Cache-Control", "no-store");
  const r = buyCosmetic(req.user.id, req.params.id);
  if (r.error) return fail(res, r.error.status, r.error.code, r.error.message, r.error.details);
  return ok(res, r.data, r.status);
});

router.get("/me/desk", requireUser, (req, res) => {
  res.set("Cache-Control", "no-store");
  const state = getDesk(req.user.id);
  return state ? ok(res, state) : fail(res, 403, "DESK_DISABLED", "当前账号不可使用工位");
});

router.post("/me/desk", requireUser, (req, res) => {
  res.set("Cache-Control", "no-store");
  const result = saveDesk(req.user.id, req.body || {});
  if (result.message) return fail(res, result.status, "DESK_ERROR", result.message);
  return ok(res, result);
});

export default router;
