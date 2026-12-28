# DuoSnap — Free Supabase Cloud Setup (5 Minutes)

DuoSnap works out of the box in **Local Demo Mode** (so you can test everything immediately in your browser). When you're ready to use it on **your phone and your sister's phone** in real time, connect a free Supabase project:

## Step 1: Create a Free Supabase Project
1. Go to [supabase.com](https://supabase.com) and sign in.
2. Click **New project**, name it `duosnap`, pick a region near you, and choose a database password.

## Step 2: Run the Database Schema
1. In your Supabase dashboard, open **SQL Editor** → **New query**.
2. Copy the entire contents of [`supabase/schema.sql`](./supabase/schema.sql) and paste it in.
3. Click **Run**. This creates:
   - Tables for profiles, messages/snaps, stories, memories, and streaks
   - A hard database limit of **strictly 2 user accounts**
   - Row Level Security (RLS) so nobody outside your 2 accounts can access anything
   - A private Storage bucket (`snaps`) for photos, videos, and voice notes
   - Real-time subscriptions for instant chat, snaps, streaks, map pins, and voice/video calls

## Step 3: Add the Two Users Directly in Supabase (No Public Signup!)
The app login screen is **Log In only** (no Create Account option). To set up your two accounts:
1. Go to **Authentication** → **Users** → **Add user** → **Create new user**.
2. Create **Buggu**:
   - Email: `buggu@duosnap.local`
   - Password: *(your chosen password)*
   - Check **"Auto Confirm User"**
3. Create **Mimi**:
   - Email: `mimi@duosnap.local`
   - Password: *(her chosen password)*
   - Check **"Auto Confirm User"**
4. *(Recommended)* Under **Authentication** → **Providers** → **Email**, turn **OFF** public signups so nobody else can register even via the API.

On first login in the app, DuoSnap automatically creates their profile rows (`Buggu` and `Mimi`), and the database trigger permanently blocks any 3rd profile.

## Step 4: Copy Your API Keys
1. Go to **Project Settings** → **API** (or **Data API**).
2. Copy:
   - **Project URL** (looks like `https://xyzcompany.supabase.co`)
   - **anon / public key** (starts with `eyJ...`)
3. Create a `.env` file in the root of this project (copy `.env.example`):
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_ANON_KEY
   ```
   *(Optional)* Set `VITE_INVITE_CODE=your-secret-word` so nobody else can even try creating the 2nd account before your sister signs up!

## Step 5: Restart & Put It On Both Phones
- Locally: `npm run dev` (keep your phone and laptop on the same Wi-Fi, or deploy free!).
- **Recommended free hosting (works anywhere over mobile data + HTTPS camera access):**
  1. Push this repo to GitHub.
  2. Import it into **Vercel** or **Netlify** (free tier).
  3. Add the two env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
  4. Open the URL on **Android (Chrome)** → menu → **Add to Home Screen**.
  5. Open the URL on **iPhone (Safari)** → Share → **Add to Home Screen**.

> **Note:** Cameras, microphones, GPS location, and WebRTC calls require **HTTPS** on mobile browsers (Vercel/Netlify give you HTTPS automatically!). On desktop `localhost`, they work right away.

## Step 6: Enable Email Alerts for Mimi's Activity (Optional)
An Edge Function (`supabase/functions/notify-email/index.ts`) sends email updates whenever Mimi is active, sends a snap, posts a story, changes her PFP, updates her mood/location, or changes her password.

> **Why SMTP doesn't work on Supabase:** Supabase Edge Functions block outbound SMTP ports (`25`, `465`, `587`). So `EMAIL_HOST` / `EMAIL_HOST_PASSWORD` are ignored inside Supabase — `notify-email` sends over **HTTPS (port 443)** instead.

Choose **one** of these free HTTPS options:

### Option A: Your Gmail via Google Apps Script (Free, no domain needed)
1. Sign in to [script.google.com](https://script.google.com) as `orgrnicrosoft@gmail.com`.
2. Create a **New project**, delete the starter code, and paste the full contents of [`supabase/functions/notify-email/google_apps_script.js`](./supabase/functions/notify-email/google_apps_script.js).
3. Click **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
4. Authorize permissions and copy the Web app URL (must end in `/exec`).
5. Verify it works by opening that `/exec` URL in your browser — you should see `{"ok":true,"status":"DuoSnap mail webhook is live"}` (NOT a Google login page).
6. Set the Supabase Secrets:
   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase secrets set \
     GOOGLE_SCRIPT_WEBHOOK_URL="https://script.google.com/macros/s/YOUR_ID/exec" \
     WEBHOOK_SECRET="" \
     NOTIFY_EMAIL_TO="aakashwankhade87@gmail.com"
   ```
   *(If you set `WEBHOOK_SECRET`, put the exact same value in `google_apps_script.js` and deploy a **new version**.)*

### Option B: Resend HTTPS API (Free tier, simplest)
1. Create a free account at [resend.com](https://resend.com) and create an API key.
2. Set the Supabase Secrets:
   ```bash
   npx supabase secrets set \
     RESEND_API_KEY="re_YOUR_KEY" \
     RESEND_FROM="DuoSnap <onboarding@resend.dev>" \
     NOTIFY_EMAIL_TO="aakashwankhade87@gmail.com"
   ```
   *(Note: with `onboarding@resend.dev`, Resend only delivers to the email address registered on your Resend account — verify a domain to send to any address.)*

### Deploy the Edge Function
```bash
npx supabase functions deploy notify-email
```
Once deployed, alerts fire automatically whenever `mimi` logs in or updates anything (`active` emails are rate-limited to once every 10 minutes). Check **Supabase Dashboard → Edge Functions → notify-email → Logs** for exact delivery status.

## Privacy Notes
- Screenshot detection in mobile browsers is **best-effort** (web apps cannot block OS-level screenshots), so DuoSnap triggers an alert banner and chat notice when it detects PrintScreen shortcuts, app switching, or capture events.
- Delete & disappearing rules mark snaps expired and clear media from Storage once viewed and not replayed.
