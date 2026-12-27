CREATE TABLE IF NOT EXISTS account (
  user_id TEXT PRIMARY KEY,
  tokens TEXT NOT NULL,              -- AES-GCM, access + refresh token together
  expires_at INTEGER NOT NULL,       -- ms, of the access token
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_by TEXT NOT NULL DEFAULT '',
  broken INTEGER NOT NULL DEFAULT 0, -- 1 = the lifter has to connect again
  events_since TEXT NOT NULL,
  events_at INTEGER NOT NULL DEFAULT 0,
  username TEXT NOT NULL DEFAULT '',
  busy_until INTEGER NOT NULL DEFAULT 0, -- a week is being written
  half INTEGER NOT NULL DEFAULT 0,       -- 1 = the last week was not written to its end
  broken_at INTEGER NOT NULL DEFAULT 0,
  seen_at INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,               -- digest of the cookie, never the cookie
  user_id TEXT NOT NULL REFERENCES account(user_id) ON DELETE CASCADE,
  until INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS slot (     -- one Hevy routine per training day, reused every week and by the next plan
  user_id TEXT NOT NULL REFERENCES account(user_id) ON DELETE CASCADE,
  day INTEGER NOT NULL,
  routine_id TEXT NOT NULL,
  routine_updated_at TEXT NOT NULL,
  sent TEXT NOT NULL,  -- digest of what was written last
  PRIMARY KEY (user_id, day)
) STRICT;
CREATE TABLE IF NOT EXISTS pending (  -- noted before a routine is written, gone once Hevy's answer is stored
  user_id TEXT NOT NULL REFERENCES account(user_id) ON DELETE CASCADE,
  day INTEGER NOT NULL,
  plan_id TEXT NOT NULL,
  week INTEGER NOT NULL,
  routine_id TEXT,     -- null: a new one
  known TEXT NOT NULL, -- JSON: routines that were there before
  shape TEXT NOT NULL, -- digest of the content, as it can be read back
  sent TEXT NOT NULL,
  began INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
) STRICT;
CREATE TABLE IF NOT EXISTS span (     -- which week a routine stood for, and since when
  user_id TEXT NOT NULL REFERENCES account(user_id) ON DELETE CASCADE,
  routine_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  week INTEGER NOT NULL,
  day INTEGER NOT NULL,
  since INTEGER NOT NULL,
  PRIMARY KEY (user_id, routine_id, since)
) STRICT;
CREATE TABLE IF NOT EXISTS workout (  -- only workouts started from our routines
  user_id TEXT NOT NULL REFERENCES account(user_id) ON DELETE CASCADE,
  workout_id TEXT NOT NULL,
  routine_id TEXT NOT NULL,
  started INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  body TEXT NOT NULL,                -- AES-GCM
  PRIMARY KEY (user_id, workout_id)
) STRICT;
CREATE TABLE IF NOT EXISTS pick (     -- workouts without one of our routines, taken in by the lifter, who said which week and day
  user_id TEXT NOT NULL REFERENCES account(user_id) ON DELETE CASCADE,
  workout_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  week INTEGER NOT NULL,
  day INTEGER NOT NULL,
  started INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  body TEXT NOT NULL,                -- AES-GCM
  PRIMARY KEY (user_id, workout_id)
) STRICT;
CREATE TABLE IF NOT EXISTS inbox (    -- webhook deliveries still to be fetched
  user_id TEXT NOT NULL REFERENCES account(user_id) ON DELETE CASCADE,
  workout_id TEXT NOT NULL,
  arrived INTEGER NOT NULL,
  PRIMARY KEY (user_id, workout_id)
) STRICT;
