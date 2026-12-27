CREATE TABLE library_records (
  id TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  expires INTEGER
);
--> statement-breakpoint
CREATE INDEX library_expiry ON library_records(expires);
--> statement-breakpoint
CREATE TABLE library_parts (
  id TEXT NOT NULL REFERENCES library_records(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (id, part)
);
