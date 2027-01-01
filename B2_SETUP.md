# Backblaze B2 Storage Setup (10 GB Free, No Credit Card)

DuoSnap keeps **Auth, Database & Realtime on Supabase** and stores all new **Snaps, Stories, Voice Notes, GIFs, Videos (< 45 MB), and Memories on Backblaze B2** using short-lived presigned URLs via the `s3-media` Supabase Edge Function.

> **No credit card required** — just keep your B2 bucket **Private** (DuoSnap serves files with private 1-hour signed URLs).
> **No SQL migration required** — new B2 uploads are stored with a `b2:` prefix (`b2:memories/...`), while older Supabase Storage files keep loading normally.

---

## 1. Create a private Backblaze B2 bucket
1. Sign up (email + password, no card needed) at [Backblaze B2](https://www.backblaze.com/cloud-storage).
2. Go to **Buckets** → **Create a Bucket**.
3. Give it a unique name (e.g. `duosnap-media-yourname`).
4. **Files in Bucket are:** keep it **Private**.
5. After creation, copy the bucket's **Endpoint** shown on the bucket card, e.g.:
   `s3.us-west-004.backblazeb2.com`

## 2. Create an Application Key
1. Go to **App Keys** → **Add a New Application Key**.
2. Name: `duosnap-app`
3. Allow access to Bucket(s): select your `duosnap-media-...` bucket.
4. Type of Access: **Read and Write**.
5. Copy **`keyID`** and **`applicationKey`** (the `applicationKey` is shown only once).

## 3. Add CORS rules on the B2 bucket (required for browser & Android APK uploads)
Backblaze B2 needs `s3_put`, `s3_get`, and `s3_head` allowed for direct presigned uploads & video streaming.

Using the Backblaze **B2 CLI** (`pip install b2`):
```bash
b2 account authorize <keyID> <applicationKey>
b2 bucket update --cors-rules '[
  {
    "corsRuleName": "duosnapWebAndAndroid",
    "allowedOrigins": ["*"],
    "allowedOperations": ["s3_put", "s3_get", "s3_head"],
    "allowedHeaders": ["*"],
    "exposeHeaders": ["ETag", "Content-Length", "Content-Range", "Accept-Ranges"],
    "maxAgeSeconds": 3600
  }
]' <YOUR_BUCKET_NAME> allPrivate
```

*(Important: Do **NOT** rely on the B2 web UI preset "Share everything in this bucket with every origin" — it omits `s3_put`, which causes `Failed to fetch` CORS errors on browser/Android uploads. Use the B2 CLI command above so `s3_put`, `s3_get`, and `s3_head` are explicitly allowed. You can restrict `allowedOrigins` to your exact web domain + `https://localhost` / `http://localhost` later.)*

## 4. Set secrets on Supabase
Go to **Supabase Dashboard → Edge Functions → Secrets** and add:

| Secret Name | Value |
| :--- | :--- |
| `B2_ENDPOINT` | e.g. `s3.us-west-004.backblazeb2.com` |
| `B2_KEY_ID` | Your Backblaze `keyID` |
| `B2_APPLICATION_KEY` | Your Backblaze `applicationKey` |
| `B2_BUCKET_NAME` | Your private bucket name |

*(The region is auto-detected from `B2_ENDPOINT`, or you can optionally set `B2_REGION`. Never put these in `.env` or prefix with `VITE_`!)*

## 5. Deploy the `s3-media` Edge Function
```bash
npx supabase functions deploy s3-media
```
*(Or paste `supabase/functions/s3-media/index.ts` in Supabase Dashboard → Edge Functions → New Function named `s3-media`.)*

Verify by opening:
`https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/s3-media`
You should see:
```json
{"ok":true,"service":"duosnap-s3-media","configured":true,"provider":"b2","region":"us-west-004"}
```

## 6. Turn on Backblaze B2 in `.env` (and hosting/GitHub Actions env vars)
Add this line to `.env`:

```env
VITE_STORAGE_PROVIDER=b2
```

Then rebuild the web app / Android APK:
```bash
npm run build
```

All new Snaps, Stories, GIFs, Videos (< 45 MB), and Memories upload straight to your 10 GB free private Backblaze B2 bucket, while older Supabase Storage snaps & memories keep working untouched.
