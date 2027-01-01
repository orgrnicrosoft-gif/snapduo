// Supabase Edge Function: s3-media
// Issues short-lived presigned URLs (PUT / GET) and handles DELETEs for
// Backblaze B2 (10 GB free, no credit card!) or any S3-compatible bucket
// using pure Web Crypto AWS SigV4 (zero external dependencies).
//
// Recommended Backblaze B2 secrets (Supabase Dashboard -> Edge Functions -> Secrets):
//   B2_ENDPOINT        = e.g. s3.us-west-004.backblazeb2.com (from your Bucket details)
//   B2_KEY_ID          = Your Backblaze Application Key ID (keyID)
//   B2_APPLICATION_KEY = Your Backblaze Application Key (applicationKey)
//   B2_BUCKET_NAME     = Your private B2 bucket name
//   B2_REGION          = (optional) auto-detected from B2_ENDPOINT if omitted
//
// Also supports generic S3_* or Cloudflare R2_* secrets as fallback.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const ALLOWED_FOLDERS = new Set(['snap_photo', 'snap_video', 'voice', 'stories', 'memories']);
const ALLOWED_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'webm', 'mp4', 'mov', 'm4a', 'ogg']);
const SERVICE = 's3';
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const EXTERNAL_PREFIX_RE = /^(b2|r2|s3):/i;

const encoder = new TextEncoder();

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return toHex(digest);
}

async function hmacSha256(key: ArrayBuffer | Uint8Array, msg: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(msg));
}

async function getSigningKey(secretKey: string, dateStamp: string, region: string): Promise<ArrayBuffer> {
  const kDate = await hmacSha256(encoder.encode(`AWS4${secretKey}`), dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, SERVICE);
  return hmacSha256(kService, 'aws4_request');
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeCanonicalPath(path: string): string {
  return path
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
}

function stripPrefix(raw: string): string {
  return raw.replace(EXTERNAL_PREFIX_RE, '').replace(/^\/+/, '').trim();
}

function validateObjectPath(raw: string): string | null {
  const clean = stripPrefix(raw);
  if (!clean || clean.length > 220) return null;
  if (clean.includes('..') || clean.includes('\\')) return null;
  if (!/^[a-zA-Z0-9._/-]+$/.test(clean)) return null;

  const parts = clean.split('/');
  if (parts.length !== 2) return null;
  const [folder, filename] = parts;
  if (!ALLOWED_FOLDERS.has(folder)) return null;
  const extMatch = filename.match(/\.([a-z0-9]+)$/i);
  if (!extMatch || !ALLOWED_EXTS.has(extMatch[1].toLowerCase())) return null;
  return clean;
}

function sanitizeSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function ownsMemoryPath(path: string, userId: string): boolean {
  if (!path.startsWith('memories/')) return true;
  const filename = path.split('/').pop() || '';
  const ownerMatch = filename.match(/^u-([a-z0-9]+)_/i);
  if (!ownerMatch) return true; // legacy UUID path
  const userSlug = sanitizeSlug(userId).slice(0, 32);
  return ownerMatch[1].toLowerCase() === userSlug;
}

interface S3Config {
  provider: 'b2' | 'r2' | 's3';
  host: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

function cleanHost(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

function inferB2Region(host: string): string {
  // e.g. s3.us-west-004.backblazeb2.com -> us-west-004
  const m = host.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i);
  return m ? m[1] : 'us-west-004';
}

function readS3Config(): S3Config | null {
  // 1. Backblaze B2 (preferred, no credit card required)
  const b2Endpoint = cleanHost(Deno.env.get('B2_ENDPOINT') || '');
  const b2KeyId = (Deno.env.get('B2_KEY_ID') || '').trim();
  const b2AppKey = (Deno.env.get('B2_APPLICATION_KEY') || '').trim();
  const b2Bucket = (Deno.env.get('B2_BUCKET_NAME') || '').trim();
  if (b2Endpoint && b2KeyId && b2AppKey && b2Bucket) {
    const b2Region = (Deno.env.get('B2_REGION') || '').trim() || inferB2Region(b2Endpoint);
    return {
      provider: 'b2',
      host: b2Endpoint,
      region: b2Region,
      accessKeyId: b2KeyId,
      secretAccessKey: b2AppKey,
      bucket: b2Bucket,
    };
  }

  // 2. Generic S3-compatible fallback
  const s3Endpoint = cleanHost(Deno.env.get('S3_ENDPOINT') || '');
  const s3Access = (Deno.env.get('S3_ACCESS_KEY_ID') || '').trim();
  const s3Secret = (Deno.env.get('S3_SECRET_ACCESS_KEY') || '').trim();
  const s3Bucket = (Deno.env.get('S3_BUCKET_NAME') || '').trim();
  if (s3Endpoint && s3Access && s3Secret && s3Bucket) {
    const s3Region = (Deno.env.get('S3_REGION') || 'us-east-1').trim();
    return {
      provider: 's3',
      host: s3Endpoint,
      region: s3Region,
      accessKeyId: s3Access,
      secretAccessKey: s3Secret,
      bucket: s3Bucket,
    };
  }

  // 3. Cloudflare R2 fallback
  const r2Account = (Deno.env.get('R2_ACCOUNT_ID') || '').trim();
  const r2Access = (Deno.env.get('R2_ACCESS_KEY_ID') || '').trim();
  const r2Secret = (Deno.env.get('R2_SECRET_ACCESS_KEY') || '').trim();
  const r2Bucket = (Deno.env.get('R2_BUCKET_NAME') || '').trim();
  if (r2Account && r2Access && r2Secret && r2Bucket) {
    return {
      provider: 'r2',
      host: `${r2Account}.r2.cloudflarestorage.com`,
      region: 'auto',
      accessKeyId: r2Access,
      secretAccessKey: r2Secret,
      bucket: r2Bucket,
    };
  }

  return null;
}

async function presignS3Url(
  cfg: S3Config,
  method: 'GET' | 'PUT',
  objectPath: string,
  expiresInSec: number
): Promise<string> {
  const { amzDate, dateStamp } = formatAmzDate(new Date());
  const credentialScope = `${dateStamp}/${cfg.region}/${SERVICE}/aws4_request`;
  const canonicalUri = `/${encodeRfc3986(cfg.bucket)}/${encodeCanonicalPath(objectPath)}`;

  const queryParams: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${cfg.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresInSec)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  queryParams.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const canonicalHeaders = `host:${cfg.host}\n`;
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await getSigningKey(cfg.secretAccessKey, dateStamp, cfg.region);
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return `https://${cfg.host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function deleteFromS3(cfg: S3Config, objectPath: string): Promise<boolean> {
  const { amzDate, dateStamp } = formatAmzDate(new Date());
  const credentialScope = `${dateStamp}/${cfg.region}/${SERVICE}/aws4_request`;
  const canonicalUri = `/${encodeRfc3986(cfg.bucket)}/${encodeCanonicalPath(objectPath)}`;

  const canonicalHeaders =
    `host:${cfg.host}\n` +
    `x-amz-content-sha256:${EMPTY_SHA256}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'DELETE',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    EMPTY_SHA256,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await getSigningKey(cfg.secretAccessKey, dateStamp, cfg.region);
  const signature = toHex(await hmacSha256(signingKey, stringToSign));
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${cfg.host}${canonicalUri}`, {
    method: 'DELETE',
    headers: {
      Host: cfg.host,
      'x-amz-content-sha256': EMPTY_SHA256,
      'x-amz-date': amzDate,
      Authorization: authorization,
    },
  });
  return res.ok || res.status === 404 || res.status === 204;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method === 'GET') {
    const cfg = readS3Config();
    return jsonResponse(200, {
      ok: true,
      service: 'duosnap-s3-media',
      configured: Boolean(cfg),
      provider: cfg?.provider || null,
      region: cfg?.region || null,
    });
  }

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';

    if (!authHeader || !supabaseUrl || !supabaseAnonKey) {
      return jsonResponse(401, { ok: false, error: 'Unauthorized' });
    }

    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: supabaseAnonKey,
        Authorization: authHeader,
      },
    });
    if (!userRes.ok) {
      return jsonResponse(401, { ok: false, error: 'Invalid session' });
    }
    const user = (await userRes.json()) as { id?: string };
    const userId = user.id || '';
    if (!userId) {
      return jsonResponse(401, { ok: false, error: 'Missing user id' });
    }

    const cfg = readS3Config();
    if (!cfg) {
      return jsonResponse(500, {
        ok: false,
        error: 'Backblaze B2 / S3 secrets are not configured on s3-media Edge Function.',
      });
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      path?: string;
      paths?: string[];
    };
    const action = String(body.action || '');

    if (action === 'upload-url') {
      const cleanPath = validateObjectPath(String(body.path || ''));
      if (!cleanPath) {
        return jsonResponse(400, { ok: false, error: 'Invalid upload path' });
      }
      if (!ownsMemoryPath(cleanPath, userId)) {
        return jsonResponse(403, { ok: false, error: 'Forbidden memory path' });
      }
      const expiresIn = 300;
      const url = await presignS3Url(cfg, 'PUT', cleanPath, expiresIn);
      return jsonResponse(200, {
        ok: true,
        url,
        key: `${cfg.provider}:${cleanPath}`,
        provider: cfg.provider,
        expiresIn,
      });
    }

    if (action === 'read-url') {
      const rawList = Array.isArray(body.paths)
        ? body.paths
        : body.path
        ? [body.path]
        : [];
      const uniqueInputs = Array.from(new Set(rawList.map((p) => String(p || '')).filter(Boolean))).slice(0, 100);
      const expiresIn = 3600;
      const urls: Record<string, string> = {};

      await Promise.all(
        uniqueInputs.map(async (input) => {
          const cleanPath = validateObjectPath(input);
          if (!cleanPath) return;
          const signed = await presignS3Url(cfg, 'GET', cleanPath, expiresIn);
          urls[input] = signed;
          urls[`${cfg.provider}:${cleanPath}`] = signed;
        })
      );

      return jsonResponse(200, { ok: true, urls, expiresIn });
    }

    if (action === 'delete') {
      const rawList = Array.isArray(body.paths)
        ? body.paths
        : body.path
        ? [body.path]
        : [];
      const uniqueInputs = Array.from(new Set(rawList.map((p) => String(p || '')).filter(Boolean))).slice(0, 50);
      const deleted: string[] = [];

      await Promise.all(
        uniqueInputs.map(async (input) => {
          const cleanPath = validateObjectPath(input);
          if (!cleanPath) return;
          if (!ownsMemoryPath(cleanPath, userId)) return;
          const ok = await deleteFromS3(cfg, cleanPath);
          if (ok) deleted.push(input);
        })
      );

      return jsonResponse(200, { ok: true, deleted });
    }

    return jsonResponse(400, { ok: false, error: `Unknown action: ${action}` });
  } catch (err) {
    console.error('[s3-media] error:', err);
    return jsonResponse(500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Internal error',
    });
  }
});
