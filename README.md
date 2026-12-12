# Party line

A rotary phone that plays voice messages, and a shared letter thread, for two people.

- `public/index.html` is the whole front end (one file, no build step).
- `functions/api/[[path]].js` is the API (sign-in, letters, recordings). It runs as a Cloudflare Pages Function.
- `schema.sql` creates the database tables.
- Letters and recording details live in a Cloudflare D1 database. Audio lives in a Cloudflare R2 bucket.

GitHub Pages alone cannot host this, because it has no server for sign-in, letters or audio. Keep the code on GitHub and let Cloudflare Pages deploy it from there.

R2 asks for a payment method when you turn it on. Two people's voice messages stay well inside the free allowance.

## Deploy (about 15 minutes)

### 1. Put the code on GitHub
Create a private repository and push this folder to it. `.dev.vars` is ignored, so no passwords go up.

### 2. Create the database and the bucket
In the Cloudflare dashboard:

1. **Storage & databases > D1 > Create database**. Name it `party-line`. Open its **Console** tab, paste in the contents of `schema.sql` and run it.
2. **Storage & databases > R2 > Create bucket**. Name it `party-line-audio`.

(Command-line version: `npx wrangler d1 create party-line`, then `npx wrangler d1 execute party-line --remote --file=schema.sql`, then `npx wrangler r2 bucket create party-line-audio`.)

### 3. Create the Pages project
1. **Workers & Pages > Create > Pages > Connect to Git** and choose your repository.
2. Build command: leave empty. Build output directory: `public`. Save and deploy.

### 4. Connect storage and set the two logins
In the project, open **Settings**:

- **Bindings**: add a D1 database binding named `DB` (choose `party-line`) and an R2 bucket binding named `AUDIO` (choose `party-line-audio`).
- **Variables and Secrets** (add as secrets): `USER_A_NAME`, `USER_A_PASS`, `USER_B_NAME`, `USER_B_PASS`, and `SESSION_SECRET` (any random string of 32 or more characters).

Add them for **Production** (and Preview if you use it), then redeploy from the **Deployments** tab. Open the `*.pages.dev` address and sign in with a name and password.

To use your own domain, add it under **Custom domains**.

## How it behaves

- Only the two accounts you set can sign in. Sessions last 30 days. After 10 wrong passwords from one address, sign-in is blocked for 15 minutes.
- Each person keeps one recording per number. Dialing a number plays every recording left there, oldest first. Recording again at a number replaces only your own.
- Letters and recordings refresh every 5 seconds while the page is open.
- To change a password, edit the secret and redeploy. Everyone is signed out only when `SESSION_SECRET` changes.
- The microphone button needs HTTPS, which `pages.dev` and custom domains provide.

## Run it on your computer (optional)

```
cp .dev.vars.example .dev.vars        # then edit the names and passwords
npx wrangler d1 execute party-line --local --file=schema.sql
npx wrangler pages dev public --d1 DB=party-line --r2 AUDIO
```
