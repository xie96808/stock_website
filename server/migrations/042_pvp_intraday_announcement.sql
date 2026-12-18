-- 分时对战上线公告。和 007 一样按标题去重，重复迁移不会插第二条。
INSERT INTO announcements (title, body, status, published_at, created_at, updated_at, created_by)
SELECT '分时对战上线',
       '双人对战新增「分时对战」模式：约 60 秒快节奏真实分时做 T，在大厅即可切换体验，与日 K 对战共用段位分，还有「杭州小韭菜」等陪练机器人等你来战。',
       'published',
       datetime('now'),
       datetime('now'),
       datetime('now'),
       NULL
WHERE NOT EXISTS (
  SELECT 1 FROM announcements
  WHERE title = '分时对战上线'
);
