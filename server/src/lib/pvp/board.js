import { titleForRating, rankPoints } from "../../../../shared/pvpRating.js";
import { frameProp } from "../frameProp.js";
import { publicNickname } from "./names.js";

// Read only the shared ratings already maintained by PvP settlement. No solo returns.
export function duelBoard(db, viewerId = null) {
  const rows = db
    .prepare(
      `
    WITH ranked AS (
      SELECT r.user_id, r.rating, r.games, r.wins, r.losses, r.draws,
        row_number() OVER (ORDER BY r.rating DESC, r.wins DESC, r.user_id ASC) AS place
      FROM pvp_ratings r JOIN users u ON u.id=r.user_id
      WHERE u.role='user' AND u.status='active' AND u.is_bot=0 AND u.is_guest=0
        AND u.leaderboard_opt_in=1 AND r.games>0
    )
    SELECT ranked.*,u.nickname,u.avatar_id,u.avatar_frame,u.avatar_custom_path
    FROM ranked JOIN users u ON u.id=ranked.user_id
    WHERE place<=10 OR ranked.user_id=? ORDER BY place
  `,
    )
    .all(viewerId);
  const entries = rows.map((r) => {
    const title = titleForRating(r.rating, r.games);
    return {
      rank: r.place,
      nickname: publicNickname(r),
      avatarId: r.avatar_id,
      avatarUrl: r.avatar_custom_path ? "/api/v1/avatars/" + encodeURIComponent(r.avatar_custom_path) : null,
      ...frameProp(r.avatar_frame),
      title: title.name,
      icon: title.iconPath,
      points: rankPoints(r.rating),
      placement: title.inPlacement,
      games: r.games,
      wins: r.wins,
      losses: r.losses,
      draws: r.draws,
      winRate: Math.round((1000 * r.wins) / r.games) / 10,
    };
  });
  const mine = entries[rows.findIndex((r) => r.user_id === viewerId)];
  return {
    gameKind: "pvp",
    top10: entries.slice(0, 10),
    myRank: mine?.rank ?? null,
    myEntry: mine?.rank > 10 ? mine : null,
  };
}
