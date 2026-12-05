CREATE INDEX news_articles_source_recent
  ON news_articles(source_id, COALESCE(published_at, first_seen_at) DESC, canonical_url);
