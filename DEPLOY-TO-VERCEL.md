# Putting VOID Studio Manager online (Vercel)

This guide puts the software on the internet, so it can be used from any computer, tablet or phone. It takes about 30–40 minutes the first time and needs no programming.

You will create three free accounts:

| Service | What it does | Free allowance |
|---|---|---|
| **GitHub** | Stores the program files. Vercel reads the files from here. | Free |
| **Vercel** | Runs the software and gives it a web address. | Hobby plan |
| **Turso** | The cloud database: clients, projects, BOQs, money. | 5 GB |
| **Vercel Blob** (inside Vercel) | Drawings, 3D images, documents, logo and backups. Kept **private**. | 1 GB storage, 10 GB downloads per month |

> **Please read:** Vercel's free *Hobby* plan is meant for personal, non-commercial projects. Vercel asks business users to use the *Pro* plan ($20 per month). The software works the same on both plans, so you can upgrade later without changing anything.

> **Storage limit:** on the free plan, if Blob storage goes over 1 GB, uploads stop working until the next month. Keep drawings reasonably sized, for example save 3D renders as JPG rather than huge PNG files.

---

## Step 1: Put the files on GitHub

1. Go to **github.com** and create a free account, or sign in.
2. Click **+** (top right) → **New repository**.
3. Fill in the form:
   - Name: `void-studio`
   - Choose **Private** (important).
   - Click **Create repository**.
4. On the next page, click the link **"uploading an existing file"**.
5. Open the **VOID Studio Manager** folder on your computer. Select everything **except the `data` folder**, then drag it into the GitHub page.
6. Wait until all files are listed, then click **Commit changes**.

Check that you can see the folders `api`, `lib` and `public`, and the files `vercel.json` and `package.json` at the top level of the repository.

---

## Step 2: Create the Vercel project

1. Go to **vercel.com** and click **Sign Up** → **Continue with GitHub**.
2. Click **Add New… → Project**. Find `void-studio` and click **Import**. If it isn't listed, click "Adjust GitHub App permissions" and allow access to the repository.
3. **Framework Preset:** choose **Other**. Leave the build settings as they are.
4. Open **Environment Variables** and add these three:

   | Name | Value |
   |---|---|
   | `APP_PASSWORD` | The password the studio will use to sign in. Make it long, at least 12 characters. |
   | `SESSION_SECRET` | Any long random mix of letters and numbers, 40 or more characters. You never need to type it again. |
   | `CRON_SECRET` | Another long random mix, 30 or more characters. This protects the nightly backup. |

5. Click **Deploy**. The first deployment works, but the app will say the database is missing. You fix that in the next step.

---

## Step 3: Create the database (Turso)

**Option A: from inside Vercel (easiest)**
1. In your Vercel project, open the **Storage** tab.
2. Under the Marketplace databases, choose **Turso Cloud** → **Install/Create**.
3. Accept the free plan.
4. Create a database. Pick the location **closest to Bangladesh**, for example Mumbai or Singapore if offered.
5. **Connect** the database to the `void-studio` project, for all environments.
6. Vercel adds the database address and access key to the project by itself.

**Option B: directly on turso.tech**
1. Go to **turso.tech** and sign up, using GitHub is fine.
2. **Create Database:** name it `void-studio` and choose the location closest to Bangladesh.
3. Open the database. Copy its **URL**, which starts with `libsql://`, and **create a token**. Copy the token too.
4. In Vercel, go to **Project → Settings → Environment Variables** and add:
   - `TURSO_DATABASE_URL`: the `libsql://…` address
   - `TURSO_AUTH_TOKEN`: the token

---

## Step 4: Create the private file storage (Vercel Blob)

1. In your Vercel project, open the **Storage** tab.
2. Click **Create** → **Blob**.
3. Set **Access** to **Private**. This is important, so that client drawings are never public.
4. Name it `void-files` and click **Create**.
5. **Connect** it to the `void-studio` project, for all environments.

---

## Step 5: Redeploy

Environment variables only take effect after a new deployment.

1. Open **Deployments** in the left sidebar.
2. On the top row, click the small **⋯** at the far right end. On a narrow window, widen it or zoom out.
3. Choose **Redeploy**, then click **Redeploy** again in the pop-up.

**Or**, if you can't find it: in GitHub, open `README.md`, click the pencil, add a blank line, and click **Commit changes**. Vercel makes a fresh deployment automatically within a minute.

---

## Step 6: Sign in and check everything

1. Open the project's **main address**. In Vercel, click the project name and look under **Domains** on the overview page, for example `https://void-studio-xxxx.vercel.app`.
   - Use **that** address. Do **not** use the long addresses containing `-git-main-` or random letters, which Vercel shows under each deployment. Those preview addresses ask for a *Vercel* login, so the client could not open them.
   - If even the main address asks for a Vercel login, go to **Settings → Deployment Protection** and set **Vercel Authentication** to protect *Preview deployments only*, or turn it off. The app has its own password.
2. Sign in with the `APP_PASSWORD`.
3. Go to **Settings & Backup** → **Run system check**. Every line should show ✓:
   - Database read
   - Database transaction
   - File storage
   - Signed download links
   - Upload permission
   - Login protection
   - Daily backup schedule

If a line shows ✕, the message beside it says what is missing. See **Problems** at the end of this guide.

---

## Step 7: Move your existing data from the computer to the cloud

1. **On the computer:** open the local VOID Studio.
2. Go to **Settings & Backup** → **Back up now**.
3. Click the **⬇** next to the new backup to download the `.zip` file.
4. **In the cloud version:** go to **Settings & Backup** → **Restore from a backup file…** and choose that `.zip`.
5. Wait for "Restore complete". Everything is moved: clients, projects, BOQs, quotations, invoices, payments, expenses, the three lists, settings, the logo, and all drawings and files.

From now on, work in the cloud version only. The local copy stays on the computer as an archive.

---

## Using it every day

- **Any device:** open the web address on any computer, tablet or phone and sign in. A sign-in lasts 30 days on each device. **Sign out** is at the bottom of the menu.
- **Change the password:** change `APP_PASSWORD` in Vercel, then redeploy. Everyone is signed out.
- **Nightly backups:** a backup of all records is made automatically every night and kept in the private storage. The last 14 are kept.
- **Manual backups:** **Settings → Back up now**.
- **Weekly safety copy:** once a week, download a backup and keep it on your computer or Google Drive.
- **Updates:** when you get a new version of the software, upload the changed files to the same GitHub repository with **Add file → Upload files**. Vercel redeploys automatically within a minute.

---

## Problems

| Message | What to do |
|---|---|
| "Set the APP_PASSWORD environment variable" / "No password has been set up yet" | Add `APP_PASSWORD` (Step 2), then redeploy (Step 5). |
| "The cloud database is not connected yet" | The Turso settings aren't reaching the app. The message lists the database variables it can see. Check that `TURSO_DATABASE_URL` (starting with `libsql://`) and `TURSO_AUTH_TOKEN` exist and are ticked for **Production**, then redeploy. Names with a prefix added by the integration, such as `STORAGE_TURSO_DATABASE_URL`, also work. |
| "Server error 404 …" | The server part of the app is missing. Check that the GitHub repository has the `api` and `lib` folders and `vercel.json` at the top level. |
| "Server error 500 …" or "Request failed" | Open **Vercel → your project → Logs**, click the red line and read the message, or send it to whoever maintains the app. |
| The app address shows a Vercel login page | You are using a preview address. See Step 6. |
| "Cannot reach the cloud database…" | The Turso details are missing or wrong. Redo Step 3, then redeploy. |
| "Cloud file storage is not connected" | Create and connect the Blob store (Step 4), then redeploy. |
| "CRON_SECRET is not set" | Add `CRON_SECRET` (Step 2), then redeploy. Without it, nightly backups don't run. |
| Uploads stopped working | The free 1 GB Blob storage may be full. Check **Vercel → Storage → your Blob store → Usage**. Delete old files, or upgrade the plan. |
| "Too many wrong passwords" | Wait 10 minutes and try again. |
| The page looks out of date | Press Ctrl+F5 (Windows) or Cmd+Shift+R (Mac). |

---

## Technical notes (for whoever maintains this)

- **Entry point:** `api/index.js` → `lib/router.js`, with every `/api/*` request rewritten to it (see `vercel.json`).
- **Static files:** served from `public/`.
- **Function settings:** region `bom1` (Mumbai), `maxDuration` 300 s.
- **Database:**
  - `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN`, via `@libsql/client/web` (HTTP).
  - The tables are created automatically on first use.
  - `TURSO_URL` and `TURSO_TOKEN` are also accepted.
- **Files:**
  - A private Vercel Blob store, authenticated through Vercel OIDC (or `BLOB_READ_WRITE_TOKEN`).
  - Browsers upload directly with presigned PUT URLs (`/api/blob-upload` → `handleUploadPresigned`), so there is no 4.5 MB function body limit. The server then registers the file.
  - Downloads are 302 redirects to presigned GET URLs that expire after 15 minutes.
- **Backups:**
  - `/api/cron/backup` runs daily at 20:00 UTC (02:00 Dhaka), protected by `CRON_SECRET`.
  - Backups are stored at `backups/*.zip` in Blob: a SQLite file containing all tables. The drawings themselves stay in Blob.
  - Restore accepts local backups (database plus `uploads/`) and cloud backups.
- **Login:**
  - `APP_PASSWORD` with an HMAC-signed, HttpOnly session cookie (30 days). Changing `APP_PASSWORD` or `SESSION_SECRET` signs everyone out.
  - 5 wrong attempts lock out for 10 minutes, per instance.
- **Local mode:**
  - `node server.js` without `TURSO_*` uses the built-in SQLite file in `data/`, and no login unless `APP_PASSWORD` is set.
  - The `@libsql/client` and `@vercel/blob` packages are only needed in the cloud.
- **Browser upload helper:** rebuild `public/vendor/blob-client.js` with `npm run build:blob-client`. It bundles `@vercel/blob/client`.
