-- Update the original seed in place without overwriting an editor's changes.
UPDATE announcements
SET title = '⏱️ 新玩法：分时对战 & 好友约战优化',
    body = '双人对战新增「分时对战」：和朋友看同一天的分时图，看看谁做 T 更厉害～
之前有小伙伴反馈分时图走得太快了，这次把一局从 60 秒调到了 120 秒。开盘前有 10 秒看近 5 个交易日的 K 线和昨天的分时图，倒计时 3 秒后开盘。
收到好友约战，直接点「接受」就能进房间，不用再回大厅了。
分时和日 K 共用段位分，也可以找「杭州小韭菜」练练手。

欢迎大家持续体验&反馈 bugs，玩得开心！',
    updated_at = datetime('now')
WHERE title = '分时对战上线' AND status = 'published' AND created_by IS NULL
  AND body = '双人对战新增「分时对战」模式：约 60 秒快节奏真实分时做 T，在大厅即可切换体验，与日 K 对战共用段位分，还有「杭州小韭菜」等陪练机器人等你来战。';
