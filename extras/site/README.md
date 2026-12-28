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

1. Confirm the root `.openai/hosting.json` has the assigned `project_id` and no `static` entry. Use the D1 binding `DB` and leave R2 unset.
2. Install the locked dependencies. Run `node extras/site/build.mjs` from the checkout root. The script preserves the Site ID, adds the storage binding, stages `drizzle/0000.sql` and `drizzle/0001.sql`, and checks the bundled `dist/server/index.js` and `dist/.openai/hosting.json`. The Sites source helper packages the migration. Keep applied migrations unchanged.
3. Configure both runtime secrets through the private Sites secret controls before use. Keep the source, build output, shell arguments and logs free of secret values.
4. Use the normal Sites source and private publication workflow with the Worker build command above. Keep this checkout's build separate from the ordinary Vite build.

The book metadata index uses a separate FTS5 table. Seed it separately from the exported monograph feed after migration. The deployment does not bundle book files or a public database-write route.

## Runtime secrets

- `LIBRARY_KEY` must be a stable, high-entropy secret such as 32 random bytes encoded as hex. Preserve it securely. Replacing it without migrating the records makes existing data inaccessible.
- `LIBRARY_ADMIN` is a serialized JSON owner profile containing `firstName`, `lastName`, `email`, `phone`, `city`, `state`, `country` and `hash`. During trusted provisioning, use the exported `hash(password)` from `extras/site/password.mjs` in memory. Store only the resulting profile through the private secret controls. A stored owner account takes precedence over the initial profile. Use account settings for subsequent password changes.

The Worker uses six sequential, separately salted PBKDF2-HMAC-SHA256 stages of 100,000 iterations each. The ordinary server uses scrypt. Their password hashes are incompatible. This fallback starts with its own D1 records and does not import existing accounts, sessions, bookshelves or quotes. Check the target runtime's CPU allowance before relying on hosted authentication. The Worker needs Node compatibility and D1 migrations.
