# Always Say Hello Again

A rotary phone that plays voice messages, and a shared letter thread, for two people.

- `public/index.html` is the whole front end (one file, no build step).
- `src/index.js` sends `/api/*` to the API and serves everything else from `public/`.
- `src/api.js` is the API (sign-in, letters, recordings).
- `schema.sql` creates the database tables.
- `wrangler.jsonc` tells Cloudflare the name of the project and which database and bucket to use.
- Letters and recording details live in a Cloudflare D1 database. Audio lives in a Cloudflare R2 bucket.

GitHub Pages alone cannot host this, because it has no server for sign-in, letters or audio. Keep the code on GitHub and let Cloudflare deploy it from there.

R2 asks for a payment method when you turn it on. Two people's voice messages stay well inside the free allowance.

## Deploy

1. **GitHub.** Push this folder to a private repository, with `public`, `src`, `schema.sql` and `wrangler.jsonc` at the top level.
2. **Database.** In Cloudflare, create a D1 database named `party-line`. In its Console tab, run the statements in `schema.sql` (one at a time if the console asks). Copy the **Database ID** shown on the database's page.
3. **Bucket.** Create an R2 bucket named `party-line-audio`.
4. **Config.** In `wrangler.jsonc`, replace `PASTE-YOUR-D1-DATABASE-ID-HERE` with the Database ID. The project `name` must match the name of your Cloudflare project.
5. **Project.** Workers & Pages > Create application > connect your GitHub repository. Build command: none. Deploy command: `npx wrangler deploy`. Root directory: `/`.
6. **Logins.** In the project's Settings > Variables and Secrets, add these as secrets: `USER_A_NAME`, `USER_A_PASS`, `USER_B_NAME`, `USER_B_PASS`, and `SESSION_SECRET` (a random string of 32 or more characters). Then retry the deployment.

Open the `*.workers.dev` address shown on the project's overview page and sign in.

## How it behaves

- Only the two accounts you set can sign in. Sessions last 30 days. After 10 wrong passwords from one address, sign-in is blocked for 15 minutes.
- Each person keeps one recording per number. Dialing a number plays every recording left there, oldest first. Recording again at a number replaces only your own.
- Letters and recordings refresh every 5 seconds while the page is open.
- To change a password, edit the secret and redeploy. Changing `SESSION_SECRET` signs everyone out.
- The microphone button needs HTTPS, which `workers.dev` and custom domains provide.

## Run it on your computer (optional)

```
cp .dev.vars.example .dev.vars        # then edit the names and passwords
npx wrangler d1 execute party-line --local --file=schema.sql
npx wrangler dev
```
