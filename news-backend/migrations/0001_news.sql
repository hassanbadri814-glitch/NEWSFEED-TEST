CREATE TABLE news_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  category TEXT NOT NULL,
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  next_fetch_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  etag TEXT,
  last_modified TEXT,
  last_checked_at INTEGER,
  last_success_at INTEGER,
  last_result TEXT,
  failures INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX news_sources_due ON news_sources(enabled, next_fetch_at, lease_until);

CREATE TABLE news_articles (
  source_id TEXT NOT NULL REFERENCES news_sources(id),
  canonical_url TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  image_url TEXT,
  publisher TEXT NOT NULL,
  published_at INTEGER,
  source_updated_at INTEGER,
  first_seen_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (source_id, canonical_url)
) WITHOUT ROWID;

CREATE INDEX news_articles_recent ON news_articles(COALESCE(published_at, first_seen_at) DESC, source_id, canonical_url);

CREATE TABLE news_revisions (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  FOREIGN KEY (source_id, canonical_url) REFERENCES news_articles(source_id, canonical_url)
);

CREATE TRIGGER news_articles_insert_revision AFTER INSERT ON news_articles
BEGIN
  INSERT INTO news_revisions(source_id, canonical_url) VALUES (NEW.source_id, NEW.canonical_url);
END;

CREATE TRIGGER news_articles_update_revision AFTER UPDATE ON news_articles
BEGIN
  INSERT INTO news_revisions(source_id, canonical_url) VALUES (NEW.source_id, NEW.canonical_url);
END;
