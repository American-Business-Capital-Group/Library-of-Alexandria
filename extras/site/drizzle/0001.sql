CREATE VIRTUAL TABLE IF NOT EXISTS doab_books USING fts5(
  handle, title, credit, isbn, codes, doi, publisher, yr UNINDEXED, pdf UNINDEXED,
  tokenize='unicode61 remove_diacritics 2'
);
--> statement-breakpoint
CREATE TABLE doab_batches (
  digest TEXT PRIMARY KEY NOT NULL,
  quantity INTEGER NOT NULL
);
