-- Platform-deduplicated daily identities. A person active on web and mobile counts once.
-- Never sum platform rows of reporting.reader_day to get this number.
CREATE TABLE IF NOT EXISTS reporting.daily_identities (
  day DATE NOT NULL,
  population VARCHAR(32) NOT NULL,
  active_identities BIGINT NOT NULL CHECK (active_identities >= 0),
  newly_active_identities BIGINT NOT NULL CHECK (newly_active_identities >= 0),
  weekly_active_identities BIGINT NOT NULL CHECK (weekly_active_identities >= 0),
  monthly_active_identities BIGINT NOT NULL CHECK (monthly_active_identities >= 0),
  calculation_version VARCHAR(80) NOT NULL,
  refreshed_at TIMESTAMPTZ NOT NULL,
  source_watermark TIMESTAMPTZ,
  PRIMARY KEY (day, population)
);
