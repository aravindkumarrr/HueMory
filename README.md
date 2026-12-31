# HueMory

HueMory is a private photo color journal. The collector turns a photo into a palette, organizes palettes on feeling and collection boards, and connects entries in a personal color graph.

## Try it locally

Install Python 3.12 and Node.js 22.12 or newer. From the repository root in PowerShell, run:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe -m uvicorn backend.main:create_app --factory --host 127.0.0.1 --port 8000
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000) and create an account. Local data lives under `.data/` by default. For hot reload, start the same backend with `--reload`, run `npm.cmd --prefix frontend run dev` in a second terminal, and open [http://localhost:5173](http://localhost:5173).

On macOS or Linux, replace `.\.venv\Scripts\python.exe` with `.venv/bin/python` and `npm.cmd` with `npm`.

### Try the collector

Use **Quick Drop** on the journal for instant photo saves. The Gallery picker supports multiple files. The app keeps capture dates when the photo has usable metadata, and resizes large photos in the browser. Use **Drop a color** for an entry without an image.

Open **Profile → Quick Drop settings** to choose what happens after one photo and pin fields to the after-save sheet. The full editor starts with the complete photo and saves drafts in this browser. You can change the entry date in **Palette details**. A valid session renews with activity, at most once per day.

Use **Don’t bring this back** to exclude an entry from related results and anniversary memories. **Let it go** clears the note and its search terms now or after 24 hours. Scheduled deletion runs while HueMory is running and catches up when it starts again. Deleted palettes can be recovered for 30 days under **Journal tools → Recently deleted**. Set a PIN in **Profile → Journal lock**. The server locks journal access across tabs and sessions. Changing or removing the PIN requires the current PIN. If it is forgotten, use **Forgot PIN?** with the account password. The PIN controls journal access. Notes, photos, and local drafts use their normal storage formats. Notes and browser drafts are stored without note-level encryption.

1. Add a palette and use your camera or upload a JPEG, PNG, or WebP. Drag the crop corners to resize it and move the frame by dragging inside it. The arrow keys also work when a crop control has focus.
2. Extract colors. Select a swatch, then tap the photo to replace its hex value. On a keyboard, focus the photo, move with the arrow keys, and press Enter to sample.
3. Save immediately or add an optional feeling or note. The feeling input accepts your own text and offers suggestions. Open **Palette details** for the title, category, tags, and observations, or **Collections** to organize the palette.
4. Browse your journal by feeling or open all palettes. Search using words or a six-digit hex value. The color control also lets you browse by color family or pick a color. Nearby color returns palettes within ΔE 15, closest first.
5. Open a palette to copy hex values, edit details, or delete it. Use the collection controls to create, rename, or delete a board. Palettes remain in the journal when you delete a board.
6. The profile icon opens account settings and the personal accent controls. Verify your current password to change your email or password or to delete your account.

The longest photo edge used for extraction is 150 px. The collector uses CIELAB k-means with ten clusters and a fixed seed, ranks them by area and chroma, and suppresses near duplicates with CIEDE2000. It assigns the area of omitted clusters to the nearest displayed swatch so the strip totals 100%. Replacing a swatch keeps its area share. Adding a swatch assigns it an equal starting share and scales the other shares to fit. Removing a swatch scales the remaining shares proportionally. Up to 12 swatches can be saved manually. The app stores a cropped image and a thumbnail with a longest edge of 600 px. Older palettes receive a thumbnail the first time it is requested. Both image sizes revalidate using ETags after authentication.

Open **Timeline** from the header for the monthly color calendar and On This Day memories from earlier years. Search accepts approximate color names alongside feelings, notes, and hex values. Open a palette to export a PNG card, CSS variables, or design tokens for compatible Figma plugins. Open a collection and choose **Add palettes** to add existing entries. **Download journal backup** under Profile exports a ZIP containing the full stored photos, palette metadata, and collection membership. These photos are the crops saved to the journal. **Restore from backup** previews and validates a HueMory ZIP before merge or replacement. Replacement requires typing REPLACE. The archive upload limit is 128 MiB. For offline capture, open HueMory online first. The installable app queues photos on the device until an authenticated session can upload them. It caches the app shell and keeps private journal reads online.

### Password recovery

For email recovery, set `HUEMORY_PUBLIC_URL` to the exact public HTTPS origin. Render supplies its `onrender.com` origin automatically. Set `BREVO_API_KEY` and `BREVO_FROM` to send over Brevo's HTTPS API. To use SMTP, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, and, if required, `SMTP_USERNAME` and `SMTP_PASSWORD`. The server must support STARTTLS. Brevo also offers `smtp-relay.brevo.com:2525` with a Brevo SMTP login and SMTP key. HTTP on a loopback origin is supported for local testing. [Brevo SMTP ports](https://help.brevo.com/hc/en-us/articles/10905415650322-Which-SMTP-port-should-I-use-Port-587-465-or-2525)

For a local journal without SMTP, run the following from the repository. The operator command prompts for the new password and signs out all sessions for that account.

```powershell
.\.venv\Scripts\python.exe -m backend.recovery you@example.com
```

Use the same `HUEMORY_DATA_DIR` or `DATABASE_URL` as the running app if you override the default storage location.

### Find related palettes

Open **Color graph** in the header to browse palettes by hue and vividness. Select a dot to preview the photo and see links to nearby colors. Choose **More like this** on a palette to open the ranked list of related entries. Entries marked **Don’t bring this back** stay out of shared-color links, related results, and anniversary memories.

The matching engine uses direct palette and feeling similarity below 30 palettes, then personalized PageRank on photo, group, feeling, and category nodes. Links to rarer nodes have higher weight. The list shows up to 18 related palettes from the signed-in account. The automatic accent selects from active color groups after five palettes, preserves the source hue at accessible contrast, and switches when a new group leads the current group by two photos. Profile settings let you lock it or return to automatic selection.

### Rebuild color groups

Startup assigns groups to existing palettes automatically. Exact saved hex values stay on each palette. Group rules are versioned in `backend/groups.py`. Each group keeps the first color that created it and accepts other colors within ΔE 10. The rebuild assigns colors in photo creation order, then by persisted photo ID and swatch position.

```powershell
.\.venv\Scripts\python.exe -m backend.rebuild_groups
.\.venv\Scripts\python.exe -m backend.rebuild_groups --email you@example.com
```

Run one of these commands against your configured database. Rebuilding recalculates automatic accents and preserves explicitly locked colors. For a deployed instance, use `docker compose exec app python -m backend.rebuild_groups`.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest -q
```

Tests cover extraction, area shares, metadata removal, two-account isolation, session revocation, collection and profile management, color group rebuilds, graph ranking, and automatic accent contrast and switching.

## Deploy for free on Render Singapore

The [Render Blueprint](render.yaml) builds the root Dockerfile and serves React and FastAPI on one HTTPS origin. It uses one Free web service in Singapore and checks `/api/health`. PostgreSQL and photo files live in Neon so they persist through Render restarts and deploys.

1. In the [Neon Console](https://console.neon.tech/), create a dedicated **Free** project in **AWS Asia Pacific (Singapore)**. Use its production branch for both PostgreSQL and Object Storage. Under **Connect**, copy the direct PostgreSQL connection string for the database owner. HueMory initializes its schema on startup. Keep the TLS parameters in the copied URL. [Neon connection guide](https://neon.com/docs/guides/sqlalchemy)
2. In that branch's Object Storage settings, create a **private** bucket named `huemory-photos`. Copy the branch S3 endpoint and create a credential with `storage:read` and `storage:write` on that branch. Copy its access key ID and S3 secret access key. HueMory fetches images server-side after checking journal access. [Neon Object Storage setup](https://neon.com/docs/storage/get-started)
3. In [Brevo](https://app.brevo.com/), create and verify a sender named **HueMory** using an email address you control. Create an API key with write access to **Transactional email**. The Free plan includes 300 emails per day. Render Free uses the HTTPS API on port 443. [Brevo sender setup](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email) · [Brevo key permissions](https://help.brevo.com/hc/en-us/articles/40158277171474-About-API-key-permissions) · [Render outbound connections](https://render.com/docs/outbound-connections)
4. Commit and push the deployment files to GitHub. In the [Render Dashboard](https://dashboard.render.com/), choose **New → Blueprint**, connect `aravindkumarrr/HueMory` on `main`, and confirm the preview shows a **Free** Docker web service in **Singapore**. Enter these values when prompted, then deploy.

   | Render variable | Value |
   | --- | --- |
   | `DATABASE_URL` | Full direct connection string copied from Neon |
   | `S3_BUCKET` | `huemory-photos` |
   | `S3_ENDPOINT_URL` | Neon's branch S3 endpoint, without a bucket or object path |
   | `AWS_ACCESS_KEY_ID` | Neon Object Storage access key ID |
   | `AWS_SECRET_ACCESS_KEY` | Neon Object Storage secret access key |
   | `BREVO_API_KEY` | Brevo Transactional email API key |
   | `BREVO_FROM` | Email address of your verified Brevo sender |

   The Blueprint sets the port, secure cookies and S3 region. Store credentials in Render's environment settings. For a custom domain, set `HUEMORY_PUBLIC_URL` to its HTTPS origin so recovery links point there.

5. Verify the deployed `/api/health` returns `{"status":"ok"}`. Create a test account and upload a sample photo. Open its thumbnail and full image, then confirm the same image URL requires sign-in in a private window. Request a password reset and follow the link. Confirm the entry survives a redeploy. If you want to bring an existing journal to the hosted account, export and restore it through **Profile**.

For a portfolio, link the verified `onrender.com` URL and the GitHub repository on your résumé. The landing page shows sample palettes before sign-in. Render Free sleeps after 15 minutes idle and may take about a minute to wake. Keep the Render workspace on Hobby with Free compute and no payment method to avoid overage charges. Neon Free includes 1 GB of PostgreSQL and 5 GB of object storage per project, with 5 GB of monthly transfer shared by database and storage. [Render Free limits](https://render.com/docs/free) · [Neon Free limits](https://neon.com/docs/introduction/plans)

## Deploy with Docker Compose

1. Provision PostgreSQL with a database and login for HueMory. Keep the connection private and use TLS. Create a private S3 or S3-compatible bucket and grant the app permission to put, read, and delete its photo objects. Leave the bucket publicly blocked.
2. Point a DNS name at the Docker host. Allow incoming HTTPS and HTTP for Caddy and its certificate challenge. Copy `.env.example` to `.env`, fill in the database URL, bucket and hostname, and supply storage credentials by environment variables or an AWS role. Set `S3_ENDPOINT_URL` for a compatible provider. URL-encode special characters in the database password.
3. From the repository root, run `docker compose up --build -d`. The API initializes the tables and assigns color groups to existing palettes. Use `docker compose ps` and `docker compose logs -f app caddy` to check startup. Open the HTTPS hostname and create an account.
4. Back up the database and photo bucket together. Keep `.env` out of source control. If exposing the app publicly, set request rate limits for sign-up and login at the hosting edge.

Compose runs FastAPI and Caddy. Caddy serves HTTPS and forwards traffic to FastAPI, which serves the built React app and the API on the same origin. The database and object bucket are external to Compose. The app accesses stored photos only after checking ownership. Secure session cookies are enabled in Compose.

For local troubleshooting, `HUEMORY_DATA_DIR` overrides `.data/`. For hosted deployment outside Compose, set `DATABASE_URL`, `S3_BUCKET`, the storage credentials, and `HUEMORY_SECURE_COOKIES=1`; serve the app behind HTTPS.

## Phase boundary

The collector and personal graph are implemented. Account deletion is available in profile settings. Sharing, aggregate trends, and trend consent are Phase 3.
