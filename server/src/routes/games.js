import { Router } from "express";
import { requireUser, requireUserOrGuest } from "../middleware/request.js";
import { ok, fail } from "../lib/http.js";
import {
  createGame,
  getActiveGame,
  abandonGame,
  finishGame,
  getGameForOwner,
  listMyGames,
  myStats,
} from "../lib/games.js";
import { getGameState, appendDecision } from "../lib/gameProtocol.js";
import { rewindGame } from "../lib/gameRewind.js";
import { listArchive, setFavorite } from "../lib/personalArchive.js";
import { annotateReviews } from "../lib/gameReview.js";
import { getDatasetMeta, ensureDatasetLoaded } from "../lib/dataset.js";
import { RULE_VERSION, FILL_MODES } from "../../../shared/rules.js";
import { config } from "../lib/config.js";
import { checkCreateGameLimits, rateLimitFail } from "../lib/rateLimit.js";
import { maybeRewardInvite } from "../lib/invite.js";

const router = Router();

router.post("/games", requireUserOrGuest, (req, res) => {
  if (!config.cloudGamesEnabled) {
    return fail(res, 403, "CLOUD_GAMES_DISABLED", "当前暂停新建云端对局（已有对局仍可完成结算）");
  }
  const gameLimit = checkCreateGameLimits(req.user.id);
  if (gameLimit.limited) {
    return rateLimitFail(res, gameLimit.retryAfterSec, gameLimit.message);
  }
  const createKey = req.get("idempotency-key") || req.get("Idempotency-Key");
  const fillMode = req.body?.fillMode;
  let pickOpts = {};
  if (process.env.STOCKGAME_ALLOW_PICK_OVERRIDE === "1" && req.body?.pick) {
    pickOpts = {
      stockIndex: req.body.pick.stockIndex,
      windowStartIndex: req.body.pick.windowStartIndex,
      historyLength: req.body.pick.historyLength,
    };
  }
  const result = createGame(req.user.id, { fillMode, gameKind: req.body?.gameKind, createKey, stake: req.body?.stake, pickOpts });
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

router.get("/games/active", requireUserOrGuest, (req, res) => {
  return ok(res, getActiveGame(req.user.id));
});

router.post("/games/:id/abandon", requireUserOrGuest, (req, res) => {
  const result = abandonGame(req.user.id, req.params.id);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, null, 204);
});

router.post("/games/:id/finish", requireUserOrGuest, (req, res) => {
  const body = {
    actions: req.body?.actions,
    finish: req.body?.finish,
    expectedRevision: req.body?.expectedRevision,
  };
  const commandKey = req.get("idempotency-key") || req.get("Idempotency-Key");
  const result = finishGame(req.user.id, req.params.id, body, commandKey);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  // 邀请奖励: a first settle answers 201 (a replay is 200). Additive field, only present when it just paid.
  if (result.status === 201) {
    const inviteReward = maybeRewardInvite(req.user.id);
    if (inviteReward) return ok(res, { ...result.data, inviteReward }, result.status);
  }
  return ok(res, result.data, result.status);
});


router.post("/games/:id/rewind", requireUser, (req, res) => {
  const commandKey = req.get("idempotency-key") || req.get("Idempotency-Key");
  const result = rewindGame(req.user.id, req.params.id, req.body || {}, commandKey);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

router.get("/games/:id/state", requireUserOrGuest, (req, res) => {
  const result = getGameState(req.user.id, req.params.id);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

router.post("/games/:id/decisions", requireUserOrGuest, (req, res) => {
  const commandKey = req.get("idempotency-key") || req.get("Idempotency-Key");
  const result = appendDecision(req.user.id, req.params.id, req.body || {}, commandKey);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message, result.error.details);
  }
  return ok(res, result.data, result.status);
});

router.get("/games/:id", requireUserOrGuest, (req, res) => {
  const result = getGameForOwner(req.user.id, req.params.id);
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message);
  }
  return ok(res, result.data, result.status);
});

router.get("/me/archive", requireUser, (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const result = listArchive(req.user.id, req.query);
  if (result.error) return fail(res, result.error.status, result.error.code, result.error.message);
  return ok(res, result.data);
});

router.post("/me/archive/:source/:id/favorite", requireUser, (req, res) => {
  const result = setFavorite(req.user.id, req.params.source, req.params.id, req.body?.starred);
  if (result.error) return fail(res, result.error.status, result.error.code, result.error.message);
  return ok(res, result.data);
});

router.get("/me/games", requireUser, (req, res) => {
  const result = listMyGames(req.user.id, {
    fillMode: req.query.fillMode,
    ruleVersion: req.query.ruleVersion,
    datasetVersion: req.query.datasetVersion,
    cursor: req.query.cursor,
    limit: req.query.limit,
  });
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message);
  }
  return ok(res, { ...result.data, items: annotateReviews(req.user.id, result.data.items) }, result.status);
});

router.get("/me/stats", requireUser, (req, res) => {
  const result = myStats(req.user.id, {
    fillMode: req.query.fillMode,
    ruleVersion: req.query.ruleVersion,
    datasetVersion: req.query.datasetVersion,
    assistClass: req.query.assistClass,
  });
  if (result.error) {
    return fail(res, result.error.status, result.error.code, result.error.message);
  }
  return ok(res, result.data, result.status);
});

export function gamesConfigPayload() {
  let datasetVersion = null;
  try {
    datasetVersion = getDatasetMeta().datasetVersion;
  } catch {
    datasetVersion = null;
  }
  return {
    ruleVersion: RULE_VERSION,
    datasetVersion,
    fillModes: [...FILL_MODES],
    avatarCount: 12,
    passwordMinLength: 4,
    features: {
      miniGames: true,
      registration: !!config.registrationEnabled,
      guestPlay: !!(config.guestPlayEnabled && config.registrationEnabled && config.cloudGamesEnabled),
      cloudGames: !!config.cloudGamesEnabled,
      leaderboard: !!config.leaderboardEnabled,
      protocolEventV1: !!config.protocolEventV1Enabled,
      quizRewards: !!config.quizRewardsEnabled,
      dailyChallenge: !!config.dailyChallengeEnabled,
      gameRewind: !!config.gameRewindEnabled,
      puzzleChapter: !!config.puzzleChapterEnabled,
      puzzleWeekly: !!config.puzzleWeeklyEnabled,
      oneshotMode: !!config.oneshotModeEnabled,
      survivalMode: !!config.survivalModeEnabled,
      intradayMode: !!config.intradayModeEnabled,
      ghostDuel: !!config.ghostDuelEnabled,
      loginStreak: !!config.loginStreakEnabled,
      inviteRewards: !!config.inviteRewardsEnabled,
      achievements: !!config.achievementsEnabled,
      avatarFrames: !!config.avatarFramesEnabled,
      pvpCosmetics: !!config.pvpCosmeticsEnabled,
      titleShop: !!config.titleShopEnabled,
      renameCard: !!config.renameCardEnabled,
      gameReview: !!config.gameReviewEnabled,
      coinStake: !!config.coinStakeEnabled,
      coinBoard: !!config.coinBoardEnabled,
      pvpBattle: !!config.pvpBattleEnabled,
      pvpBots: !!(config.pvpBattleEnabled && config.pvpBotsEnabled),
      pvpIntraday: !!(config.pvpBattleEnabled && config.pvpIntradayEnabled),
      adminPublic: false,
      adminEnabled: !!config.adminEnabled,
    },
  };
}

export function warmDataset() {
  try {
    ensureDatasetLoaded();
  } catch (e) {
    console.warn("dataset warm failed:", e.message || e);
  }
}

export default router;
