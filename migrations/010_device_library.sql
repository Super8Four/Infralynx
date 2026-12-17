-- Content-addressed blobs avoid storing the same elevation images twice.
-- These definitions are outside the transactional inventory snapshot. A sync
-- may contain many thousands of templates but creates no deployed devices.
CREATE TABLE infralynx.repositories (
 name text PRIMARY KEY,
 revision text NOT NULL,
 updated timestamptz NOT NULL DEFAULT now(),
 definitions integer NOT NULL DEFAULT 0,
 images integer NOT NULL DEFAULT 0,
 linked integer NOT NULL DEFAULT 0
);
CREATE TABLE infralynx.repository_blobs (
 digest text PRIMARY KEY,
 payload bytea NOT NULL
);
CREATE TABLE infralynx.repository_files (
 id serial PRIMARY KEY,
 repo text NOT NULL REFERENCES infralynx.repositories(name),
 path text NOT NULL,
 digest text NOT NULL REFERENCES infralynx.repository_blobs(digest),
 manufacturer text, model text, slug text,
 lookup text, mime text,
 front_id integer, rear_id integer,
 UNIQUE(repo,path)
);
CREATE INDEX repository_digest ON infralynx.repository_files(digest);
CREATE UNIQUE INDEX repository_lookup ON infralynx.repository_files(repo,lookup) WHERE lookup IS NOT NULL;
CREATE UNIQUE INDEX repository_slug ON infralynx.repository_files(repo,lower(slug)) WHERE slug IS NOT NULL;
CREATE UNIQUE INDEX repository_model ON infralynx.repository_files(repo,lower(manufacturer),lower(model)) WHERE manufacturer IS NOT NULL;
