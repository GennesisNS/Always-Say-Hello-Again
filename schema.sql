CREATE TABLE IF NOT EXISTS letters (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  uid  TEXT    NOT NULL,
  body TEXT    NOT NULL,
  ts   INTEGER NOT NULL
);

-- One recording per person per number, so neither person can overwrite the other.
CREATE TABLE IF NOT EXISTS takes (
  uid          TEXT    NOT NULL,
  num          TEXT    NOT NULL,
  label        TEXT    NOT NULL DEFAULT 'Message',
  listed       INTEGER NOT NULL DEFAULT 1,
  audio_key    TEXT    NOT NULL,
  content_type TEXT    NOT NULL,
  ts           INTEGER NOT NULL,
  PRIMARY KEY (uid, num)
);

CREATE TABLE IF NOT EXISTS attempts (
  ip TEXT    NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS attempts_ip ON attempts (ip, ts);
