# Optional private Sites Worker

This adapter builds The Library of Alexandria as one Worker ES module. It embeds the Vite client and public artwork and routes `/api/desk` to the shared server code. It does not deploy anything or use the default app database.

## Test locally

From the application root, use Node 22.16 or later and install the locked project dependencies with `npm ci`. The extra test dependency stays in an ignored directory.

```sh
mkdir -p extras/site/.check
npm install --prefix extras/site/.check --no-package-lock --no-fund --no-audit miniflare@4.20260730.0
node extras/site/build.mjs --check
node extras/site/test.mjs
```

The check stages local output under `extras/site/.check`. It runs the bundled Worker with synthetic accounts and ephemeral D1 storage. It verifies the client assets, account sessions, authorization, searchable catalog, reading notes, quote handling, multi-row records and conflicting writes.

## Build for Sites

Use a separate clean checkout with the application sources, `public/`, `vercel.json` for the response headers, package files and this adapter, including its hidden manifest. Exclude local databases, credentials, model data, test artifacts and other build outputs. Preserve the registered Site's private audience and its source manifest. For a new Site, use the Sites project ID helper in Worker mode first.

1. Confirm the root `.openai/hosting.json` has the assigned `project_id` and no `static` entry. Use `DB` for D1 and `BOOKS` for the separate R2 catalog.
2. Install the locked dependencies. Run `node extras/site/build.mjs` from the checkout root. The script preserves the Site ID, adds the storage binding, stages `drizzle/0000.sql` and `drizzle/0001.sql`, and checks the bundled `dist/server/index.js` and `dist/.openai/hosting.json`. The Sites source helper packages the migration. Keep applied migrations unchanged.
3. Configure both runtime secrets through the private Sites secret controls before use. Keep the source, build output, shell arguments and logs free of secret values.
4. Use the normal Sites source and private publication workflow with the Worker build command above. Keep this checkout's build separate from the ordinary Vite build.

The book metadata index uses a separate FTS5 table. Seed it separately from the exported monograph feed after migration. The deployment does not bundle book files or a public database-write route.

The private BOOKS bucket stores the OpenAlex edition at `openalex/2026-10-14/` and full texts in `fulltext/` inside that prefix. Store an unchanged PDF at `fulltext/<sha256>.pdf`. Compare its stored digest with the approved file before adding it to `fulltext/catalog.json`, a JSON array of [Work](../../src/types.ts) objects. Each work retains its source ID and supplies a copy with a 64-character lowercase SHA-256, byte and page counts, complete attribution, original URL, license name and canonical license URL. Only approved editions belong in this manifest. Store the source link alone if the edition has unresolved restrictions. The reader validates the session and checks membership in this manifest even for byte-range requests. Removing an entry takes effect after the manifest cache expires (30 seconds).

## Runtime secrets

- `LIBRARY_KEY` must be a stable, high-entropy secret such as 32 random bytes encoded as hex. Preserve it securely. Replacing it without migrating the records makes existing data inaccessible.
- `LIBRARY_ADMIN` is a serialized JSON owner profile containing `firstName`, `lastName`, `email`, `phone`, `city`, `state`, `country` and `hash`. During trusted provisioning, use the exported `hash(password)` from `extras/site/password.mjs` in memory. Store only the resulting profile through the private secret controls. A stored owner account takes precedence over the initial profile. Use account settings for subsequent password changes.

The Worker uses six sequential, separately salted PBKDF2-HMAC-SHA256 stages of 100,000 iterations each. The ordinary server uses scrypt. Their password hashes are incompatible. This fallback starts with its own D1 records and does not import existing accounts, sessions, bookshelves or quotes. Check the target runtime's CPU allowance before relying on hosted authentication. The Worker needs Node compatibility and D1 migrations.

## Administrator acquisition service

Only the signed-in master administrator may POST to `/api/acquisitions`. Send the exact site origin and the `X-Library` header set to `acquisitions`. Use HTTPS, prohibit redirects, and keep the session cookie in memory. Log out as soon as work ends. Never put an account password, cookie or OpenAlex credential in a URL, environment file in source control, client bundle or public log.

- `?action=allowance` reads the server-side OpenAlex budget. The response contains the reset time, current free allowance, content price and reserved amount.
- `?action=review&id=W…` retrieves one candidate PDF using the server-side agent credential. The operation stops when pricing cannot be verified or the free allowance would fall below the search reserve. It does not publish the file. Use only public works eligible for review. Check publisher terms, full pagination, DOI, contributor credits and all separately credited material against the actual PDF.
- `?action=publish` requires the unchanged reviewed PDF as an `application/pdf` body, up to 24,000,000 bytes. Set `X-Edition` to the base64url encoding of the UTF-8 JSON Work with copy details, and `X-Reviewed-SHA256` to the lowercase digest of the reviewed bytes. The source must be a DOAB or Open Textbook Library record. The publication checks the digest, validates the declared license, verifies the stored bytes and appends the entry using a conditional write. It never replaces an existing edition. Repeat an identical submission to confirm a receipt after a network interruption.

Review and publish one book at a time. Each Worker instance accepts one active transfer. Both review and publication check the byte limit as data arrives, even when the sender omits the file size. The Worker reads the stored PDF back in chunks and verifies the complete digest before adding the book to the catalog. Keep a source link for editions above the limit or those that your hosting provider cannot transfer. Keep the original PDF intact.

Inspect files in an isolated environment first. Metadata validation cannot confirm legal permission or guarantee PDF safety. Keep rights evidence and the publisher credit with each release. Reopen the signed-in reader, compare the downloaded digest with the approved file, and retain a receipt before clearing any staging copy. Other workers can cache the previous inventory for 30 seconds.
