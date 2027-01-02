#!/usr/bin/env python3
"""DuoSnap local SQLite backend with media storage, SSE realtime, and Gmail SMTP alerts.

Zero external dependencies (Python 3.10+ stdlib only).
Reads SMTP settings from ../.env and stores data in ../data/.

Run:
    python3 server/app.py
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import hashlib
import hmac
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import queue
import re
import secrets
import signal
import smtplib
import sqlite3
import ssl
import sys
import threading
import time
from urllib.parse import parse_qs, unquote, urlparse
import uuid

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
DB_PATH = DATA_DIR / "duosnap.db"
UPLOAD_DIR = DATA_DIR / "uploads"
ENV_PATH = ROOT_DIR / ".env"

ACTIVE_WINDOW_SECONDS = 30
ACTIVE_NOTIFY_COOLDOWN_SECONDS = 10 * 60
MAX_JSON_BYTES = 5 * 1024 * 1024
MAX_MEDIA_BYTES = 45 * 1024 * 1024
ALLOWED_FOLDERS = {"snap_photo", "snap_video", "voice", "stories", "memories"}
ALLOWED_EXTS = {"jpg", "jpeg", "png", "webp", "gif", "webm", "mp4", "mov", "m4a", "ogg"}

EVENT_TITLES = {
    "active": "🟢 Mimi is active on DuoSnap",
    "offline": "🔴 Mimi went offline on DuoSnap",
    "snap_photo": "📸 Mimi sent you a Photo Snap",
    "snap_video": "🎥 Mimi sent you a Video Snap",
    "snap_seen": "👀 Mimi saw your Snap",
    "story": "✨ Mimi posted a new Story",
    "profile_pfp": "🖼️ Mimi changed her profile picture",
    "profile_update": "✏️ Mimi updated her profile",
    "mood": "💭 Mimi updated her mood",
    "location": "📍 Mimi updated her Snap Map pin",
    "password": "🔐 Mimi changed her password",
}

db_lock = threading.Lock()
sse_lock = threading.Lock()
sse_clients: list[tuple[str, queue.Queue[dict]]] = []
last_active_mail_ts = 0.0
last_location_mail_ts = 0.0
mail_lock = threading.Lock()


# ============================================================
# ENV & TIME HELPERS
# ============================================================
def load_env(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        env[key.strip()] = val.strip().strip('"').strip("'")
    return env


ENV = load_env(ENV_PATH)


def get_env(key: str, default: str = "") -> str:
    return os.environ.get(key, ENV.get(key, default)).strip()


def parse_bool(value: str, default: bool = False) -> bool:
    if not value:
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def now_iso() -> str:
    return now_utc().isoformat().replace("+00:00", "Z")


def parse_iso(iso: str | None) -> datetime | None:
    if not iso:
        return None
    try:
        return datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return None


def current_month() -> str:
    return now_utc().strftime("%Y-%m")


def clean_username(value: str) -> str:
    return re.sub(r"[^a-z0-9._-]", "", value.strip().lower())


def hash_password(password: str, salt: bytes | None = None) -> str:
    raw_salt = salt or secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=raw_salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt${raw_salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, salt_hex, dk_hex = stored.split("$", 2)
        if algo != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(dk_hex)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


# ============================================================
# SMTP EMAIL ALERTS (BACKGROUND THREAD)
# ============================================================
def send_smtp_email_sync(event_key: str, detail: str = "") -> tuple[bool, str]:
    host = get_env("EMAIL_HOST", "smtp.gmail.com")
    port = int(get_env("EMAIL_PORT", "587") or "587")
    use_tls = parse_bool(get_env("EMAIL_USE_TLS", "True"), True)
    use_ssl = parse_bool(get_env("EMAIL_USE_SSL", "False"), False)
    user = get_env("EMAIL_HOST_USER")
    password = get_env("EMAIL_HOST_PASSWORD").replace(" ", "")
    from_email = get_env("DEFAULT_FROM_EMAIL") or f"DuoSnap <{user}>"
    notify_to = get_env("NOTIFY_EMAIL_TO") or user

    if not user or not password or not notify_to:
        return False, "Missing EMAIL_HOST_USER, EMAIL_HOST_PASSWORD, or NOTIFY_EMAIL_TO in .env"

    subject = EVENT_TITLES.get(event_key, f"🔔 DuoSnap update from Mimi ({event_key})")
    ist_tz = timezone(timedelta(hours=5, minutes=30))
    timestamp = now_utc().astimezone(ist_tz).strftime("%d %b %Y, %I:%M %p IST")
    body = f"{subject}"
    if detail:
        body += f"\n\n{detail[:300]}"
    body += f"\n\nTime: {timestamp}\nSource: DuoSnap (SQLite Local Server)"

    msg = EmailMessage()
    msg["From"] = from_email
    msg["To"] = notify_to
    msg["Subject"] = subject
    msg.set_content(body)

    try:
        context = ssl.create_default_context()
        if use_ssl:
            with smtplib.SMTP_SSL(host, port, context=context, timeout=15) as server:
                server.login(user, password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=15) as server:
                server.ehlo()
                if use_tls:
                    server.starttls(context=context)
                    server.ehlo()
                server.login(user, password)
                server.send_message(msg)
        return True, f"Sent {event_key} -> {notify_to}"
    except Exception as err:
        return False, f"{type(err).__name__}: {err}"


def notify_mimi_async(username: str, event_key: str, detail: str = "") -> None:
    if clean_username(username) != "mimi":
        return

    global last_active_mail_ts, last_location_mail_ts
    if event_key in ("active", "location"):
        with mail_lock:
            now_ts = time.time()
            last_ts = last_active_mail_ts if event_key == "active" else last_location_mail_ts
            if now_ts - last_ts < ACTIVE_NOTIFY_COOLDOWN_SECONDS:
                print(f"[MAIL] Skipping '{event_key}' email (10-min cooldown)")
                return
            if event_key == "active":
                last_active_mail_ts = now_ts
            else:
                last_location_mail_ts = now_ts

    def _worker() -> None:
        ok, info = send_smtp_email_sync(event_key, detail)
        if ok:
            print(f"[MAIL] {info}", flush=True)
        else:
            print(f"[MAIL ERROR] {event_key}: {info}", flush=True)

    threading.Thread(target=_worker, daemon=True).start()


# ============================================================
# SSE REALTIME BROADCAST
# ============================================================
def broadcast_event(payload: dict) -> None:
    with sse_lock:
        for _, q in list(sse_clients):
            try:
                q.put_nowait(payload)
            except queue.Full:
                pass


def broadcast_refresh() -> None:
    broadcast_event({"type": "refresh", "from": "server"})


# ============================================================
# SQLITE DATABASE
# ============================================================
def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    with db_lock:
        conn = get_conn()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS profiles (
                    id TEXT PRIMARY KEY,
                    username TEXT UNIQUE NOT NULL,
                    display_name TEXT NOT NULL,
                    avatar_emoji TEXT DEFAULT '😊',
                    avatar_color TEXT DEFAULT '#FFFC00',
                    avatar_url TEXT,
                    bio TEXT DEFAULT '',
                    mood_emoji TEXT DEFAULT '✨',
                    mood_label TEXT DEFAULT 'Chilling',
                    ghost_mode INTEGER DEFAULT 0,
                    lat REAL,
                    lng REAL,
                    location_updated_at TEXT,
                    retention_mode TEXT DEFAULT 'keep' CHECK (retention_mode IN ('view_once', '24h', 'keep')),
                    my_eyes_only_pin_hash TEXT,
                    sound_enabled INTEGER DEFAULT 1,
                    active_session_id TEXT,
                    last_seen_at TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TRIGGER IF NOT EXISTS trg_enforce_two_users
                BEFORE INSERT ON profiles
                BEGIN
                    SELECT RAISE(ABORT, 'DuoSnap is private and limited to 2 accounts only.')
                    WHERE (SELECT COUNT(*) FROM profiles) >= 2;
                END;

                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
                    username TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY,
                    sender_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    receiver_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    kind TEXT NOT NULL CHECK (kind IN ('text', 'snap_photo', 'snap_video', 'voice', 'story_reply', 'call', 'system')),
                    text_content TEXT,
                    media_path TEXT,
                    media_mime TEXT,
                    media_duration INTEGER,
                    snap_timer INTEGER DEFAULT 5,
                    caption TEXT,
                    reply_to_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
                    reaction TEXT,
                    saved INTEGER DEFAULT 0,
                    opened_at TEXT,
                    replayed_at TEXT,
                    replay_used INTEGER DEFAULT 0,
                    screenshot_alerted INTEGER DEFAULT 0,
                    expires_at TEXT,
                    deleted_for_all INTEGER DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages (created_at ASC);

                CREATE TABLE IF NOT EXISTS stories (
                    id TEXT PRIMARY KEY,
                    author_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
                    media_path TEXT NOT NULL,
                    caption TEXT,
                    duration INTEGER DEFAULT 5,
                    viewed_by_partner_at TEXT,
                    reaction TEXT,
                    expires_at TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_stories_expires_at ON stories (expires_at DESC);

                CREATE TABLE IF NOT EXISTS memories (
                    id TEXT PRIMARY KEY,
                    owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                    media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
                    media_path TEXT NOT NULL,
                    caption TEXT,
                    favorite INTEGER DEFAULT 0,
                    my_eyes_only INTEGER DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_memories_owner ON memories (owner_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS streaks (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    current_streak INTEGER NOT NULL DEFAULT 0,
                    longest_streak INTEGER NOT NULL DEFAULT 0,
                    total_snaps INTEGER NOT NULL DEFAULT 0,
                    last_streak_date TEXT,
                    last_snap_by TEXT NOT NULL DEFAULT '{}',
                    deadline_at TEXT,
                    restores_left INTEGER NOT NULL DEFAULT 1,
                    restore_month TEXT,
                    updated_at TEXT NOT NULL
                );
                """
            )

            ts = now_iso()
            conn.execute(
                """
                INSERT OR IGNORE INTO streaks
                    (id, current_streak, longest_streak, total_snaps, last_snap_by, restores_left, restore_month, updated_at)
                VALUES (1, 0, 0, 0, '{}', 1, ?, ?)
                """,
                (current_month(), ts),
            )

            count = conn.execute("SELECT COUNT(*) FROM profiles").fetchone()[0]
            if count == 0:
                default_pw = get_env("SQLITE_DEFAULT_PASSWORD", "290967")
                buggu_id = str(uuid.uuid4())
                mimi_id = str(uuid.uuid4())
                stale_ts = (now_utc() - timedelta(minutes=5)).isoformat().replace("+00:00", "Z")
                conn.execute(
                    """
                    INSERT INTO profiles
                        (id, username, display_name, avatar_emoji, avatar_color, bio, mood_emoji, mood_label,
                         ghost_mode, retention_mode, sound_enabled, last_seen_at, created_at)
                    VALUES (?, 'buggu', 'Buggu', '😎', '#FFFC00', 'Always down for coffee & memes', '✨', 'Chilling',
                            0, 'keep', 1, ?, ?)
                    """,
                    (buggu_id, stale_ts, ts),
                )
                conn.execute(
                    """
                    INSERT INTO profiles
                        (id, username, display_name, avatar_emoji, avatar_color, bio, mood_emoji, mood_label,
                         ghost_mode, retention_mode, sound_enabled, last_seen_at, created_at)
                    VALUES (?, 'mimi', 'Mimi', '🦋', '#FF7AA2', 'Borrowing your hoodie forever', '☕', 'Coffee time',
                            0, 'keep', 1, ?, ?)
                    """,
                    (mimi_id, stale_ts, ts),
                )
                conn.execute(
                    "INSERT INTO users (id, username, password_hash, created_at) VALUES (?, 'buggu', ?, ?)",
                    (buggu_id, hash_password(default_pw), ts),
                )
                conn.execute(
                    "INSERT INTO users (id, username, password_hash, created_at) VALUES (?, 'mimi', ?, ?)",
                    (mimi_id, hash_password(default_pw), ts),
                )
                print(
                    f"[DB] Seeded default accounts 'buggu' and 'mimi' (initial password: {default_pw}). "
                    "Change passwords anytime inside Profile -> Change Password.",
                    flush=True,
                )

            conn.commit()
        finally:
            conn.close()


# ============================================================
# ROW SERIALIZERS
# ============================================================
def row_to_profile(row: sqlite3.Row) -> dict:
    d = dict(row)
    d["ghost_mode"] = bool(d.get("ghost_mode"))
    d["sound_enabled"] = bool(d.get("sound_enabled"))
    return d


def row_to_message(row: sqlite3.Row) -> dict:
    d = dict(row)
    d["saved"] = bool(d.get("saved"))
    d["replay_used"] = bool(d.get("replay_used"))
    d["screenshot_alerted"] = bool(d.get("screenshot_alerted"))
    d["deleted_for_all"] = bool(d.get("deleted_for_all"))
    return d


def row_to_memory(row: sqlite3.Row) -> dict:
    d = dict(row)
    d["favorite"] = bool(d.get("favorite"))
    d["my_eyes_only"] = bool(d.get("my_eyes_only"))
    return d


def row_to_streak(row: sqlite3.Row) -> dict:
    d = dict(row)
    raw = d.get("last_snap_by")
    if isinstance(raw, str):
        try:
            d["last_snap_by"] = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            d["last_snap_by"] = {}
    return d


def compute_next_streak(prev: dict, sender_id: str, partner_id: str | None) -> dict:
    now = now_utc()
    ist_tz = timezone(timedelta(hours=5, minutes=30))
    today = now.astimezone(ist_tz).strftime("%Y-%m-%d")
    month = current_month()
    restores_left = prev["restores_left"] if prev.get("restore_month") == month else 1

    base_streak = int(prev.get("current_streak") or 0)
    deadline_dt = parse_iso(prev.get("deadline_at"))
    if deadline_dt and deadline_dt < now:
        base_streak = 0

    last_snap_by = dict(prev.get("last_snap_by") or {})
    last_snap_by[sender_id] = now.isoformat().replace("+00:00", "Z")

    new_streak = base_streak
    new_last_date = prev.get("last_streak_date")
    new_deadline = prev.get("deadline_at")

    partner_last = parse_iso(last_snap_by.get(partner_id)) if partner_id else None
    if partner_last:
        if (now - partner_last).total_seconds() <= 24 * 3600:
            if prev.get("last_streak_date") != today:
                new_streak = 1 if base_streak == 0 else base_streak + 1
                new_last_date = today
            new_deadline = (now + timedelta(hours=24)).isoformat().replace("+00:00", "Z")
    elif not new_deadline:
        new_deadline = (now + timedelta(hours=24)).isoformat().replace("+00:00", "Z")

    return {
        "id": 1,
        "current_streak": new_streak,
        "longest_streak": max(int(prev.get("longest_streak") or 0), new_streak),
        "total_snaps": int(prev.get("total_snaps") or 0) + 1,
        "last_streak_date": new_last_date,
        "last_snap_by": last_snap_by,
        "deadline_at": new_deadline,
        "restores_left": restores_left,
        "restore_month": month,
        "updated_at": now.isoformat().replace("+00:00", "Z"),
    }


def extract_memory_tokens(media_path: str) -> tuple[str | None, str | None]:
    name = media_path.rsplit("/", 1)[-1]
    base = name.rsplit(".", 1)[0]
    msg_m = re.search(r"(?:^|_)msg-([a-z0-9]+)", base, re.IGNORECASE)
    hash_m = re.search(r"(?:^|_)h-([a-z0-9]+)", base, re.IGNORECASE)
    return (
        msg_m.group(1).lower() if msg_m else None,
        hash_m.group(1).lower() if hash_m else None,
    )


def safe_media_file(rel_path: str) -> Path | None:
    rel = unquote(rel_path).lstrip("/")
    if not rel or ".." in rel.split("/"):
        return None
    base = UPLOAD_DIR.resolve()
    target = (base / rel).resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    return target


# ============================================================
# HTTP HANDLER
# ============================================================
class DuoSnapHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        msg = format % args
        if "/api/session/heartbeat" in msg or "/api/events" in msg:
            return
        print(f"[HTTP] {msg}", flush=True)

    # ---------- Response helpers ----------
    def _cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")

    def send_json(self, status: int, data: object) -> None:
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        if length > MAX_JSON_BYTES:
            raise ValueError("Request body too large")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def extract_token(self, query: dict[str, list[str]]) -> str | None:
        auth = self.headers.get("Authorization", "")
        if auth.lower().startswith("bearer "):
            token = auth[7:].strip()
            if token:
                return token
        q_tokens = query.get("token")
        if q_tokens and q_tokens[0]:
            return q_tokens[0].strip()
        return None

    def get_auth_user(self, query: dict[str, list[str]]) -> dict | None:
        token = self.extract_token(query)
        if not token:
            return None
        with db_lock:
            conn = get_conn()
            try:
                row = conn.execute(
                    """
                    SELECT p.* FROM sessions s
                    JOIN profiles p ON p.id = s.user_id
                    WHERE s.token = ?
                    """,
                    (token,),
                ).fetchone()
                return row_to_profile(row) if row else None
            finally:
                conn.close()

    def require_auth(self, query: dict[str, list[str]]) -> dict | None:
        user = self.get_auth_user(query)
        if not user:
            self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Unauthorized"})
            return None
        return user

    # ---------- HTTP verbs ----------
    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(HTTPStatus.NO_CONTENT)
        self._cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path == "/api/health":
            smtp_ready = bool(get_env("EMAIL_HOST_USER") and get_env("EMAIL_HOST_PASSWORD"))
            return self.send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "mode": "sqlite",
                    "db": str(DB_PATH.relative_to(ROOT_DIR)) if DB_PATH.is_relative_to(ROOT_DIR) else str(DB_PATH),
                    "smtpConfigured": smtp_ready,
                    "notifyTo": get_env("NOTIFY_EMAIL_TO"),
                },
            )

        if path == "/api/events":
            user = self.get_auth_user(query)
            if not user:
                return self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Unauthorized"})
            return self._handle_sse(user["id"])

        if path.startswith("/api/media/"):
            rel = path[len("/api/media/") :]
            return self._handle_media_get(rel)

        user = self.require_auth(query)
        if not user:
            return

        if path == "/api/auth/me":
            return self.send_json(HTTPStatus.OK, {"profile": user})

        if path == "/api/profiles":
            with db_lock:
                conn = get_conn()
                try:
                    rows = conn.execute("SELECT * FROM profiles ORDER BY created_at ASC").fetchall()
                    return self.send_json(HTTPStatus.OK, {"profiles": [row_to_profile(r) for r in rows]})
                finally:
                    conn.close()

        if path == "/api/messages":
            ts = now_iso()
            with db_lock:
                conn = get_conn()
                try:
                    rows = conn.execute(
                        """
                        SELECT * FROM messages
                        WHERE (sender_id = ? OR receiver_id = ?)
                          AND (expires_at IS NULL OR expires_at > ?)
                        ORDER BY created_at DESC
                        LIMIT 200
                        """,
                        (user["id"], user["id"], ts),
                    ).fetchall()
                    return self.send_json(HTTPStatus.OK, {"messages": [row_to_message(r) for r in reversed(rows)]})
                finally:
                    conn.close()

        if path == "/api/streak":
            with db_lock:
                conn = get_conn()
                try:
                    row = conn.execute("SELECT * FROM streaks WHERE id = 1").fetchone()
                    return self.send_json(HTTPStatus.OK, {"streak": row_to_streak(row)})
                finally:
                    conn.close()

        if path == "/api/stories":
            ts = now_iso()
            with db_lock:
                conn = get_conn()
                try:
                    rows = conn.execute(
                        "SELECT * FROM stories WHERE expires_at > ? ORDER BY created_at ASC",
                        (ts,),
                    ).fetchall()
                    return self.send_json(HTTPStatus.OK, {"stories": [dict(r) for r in rows]})
                finally:
                    conn.close()

        if path == "/api/memories":
            with db_lock:
                conn = get_conn()
                try:
                    rows = conn.execute(
                        "SELECT * FROM memories WHERE owner_id = ? ORDER BY created_at DESC",
                        (user["id"],),
                    ).fetchall()
                    return self.send_json(HTTPStatus.OK, {"memories": [row_to_memory(r) for r in rows]})
                finally:
                    conn.close()

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path == "/api/auth/login":
            return self._handle_login()

        if path == "/api/session/release":
            return self._handle_session_release(query)

        if path == "/api/media/upload":
            user = self.require_auth(query)
            if not user:
                return
            return self._handle_media_upload(query)

        user = self.require_auth(query)
        if not user:
            return

        try:
            body = self.read_json()
        except Exception as err:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        if path == "/api/auth/logout":
            token = self.extract_token(query)
            if token:
                with db_lock:
                    conn = get_conn()
                    try:
                        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
                        conn.commit()
                    finally:
                        conn.close()
            return self.send_json(HTTPStatus.OK, {"ok": True})

        if path == "/api/auth/password":
            return self._handle_change_password(user, body)

        if path == "/api/session/claim":
            return self._handle_session_claim(user, body)

        if path == "/api/session/heartbeat":
            return self._handle_heartbeat(user, body)

        if path == "/api/messages":
            return self._handle_send_message(user, body)

        if path == "/api/messages/clear-ephemeral":
            with db_lock:
                conn = get_conn()
                try:
                    conn.execute(
                        """
                        DELETE FROM messages
                        WHERE saved = 0
                          AND kind IN ('text', 'story_reply')
                          AND opened_at IS NOT NULL
                          AND receiver_id = ?
                        """,
                        (user["id"],),
                    )
                    conn.commit()
                finally:
                    conn.close()
            broadcast_refresh()
            return self.send_json(HTTPStatus.OK, {"ok": True})

        if path == "/api/streak/record":
            partner_id = body.get("partner_id")
            with db_lock:
                conn = get_conn()
                try:
                    prev = row_to_streak(conn.execute("SELECT * FROM streaks WHERE id = 1").fetchone())
                    nxt = compute_next_streak(prev, user["id"], partner_id)
                    conn.execute(
                        """
                        UPDATE streaks SET
                            current_streak = ?, longest_streak = ?, total_snaps = ?,
                            last_streak_date = ?, last_snap_by = ?, deadline_at = ?,
                            restores_left = ?, restore_month = ?, updated_at = ?
                        WHERE id = 1
                        """,
                        (
                            nxt["current_streak"],
                            nxt["longest_streak"],
                            nxt["total_snaps"],
                            nxt["last_streak_date"],
                            json.dumps(nxt["last_snap_by"]),
                            nxt["deadline_at"],
                            nxt["restores_left"],
                            nxt["restore_month"],
                            nxt["updated_at"],
                        ),
                    )
                    conn.commit()
                finally:
                    conn.close()
            broadcast_refresh()
            return self.send_json(HTTPStatus.OK, {"streak": nxt})

        if path == "/api/streak/restore":
            with db_lock:
                conn = get_conn()
                try:
                    prev = row_to_streak(conn.execute("SELECT * FROM streaks WHERE id = 1").fetchone())
                    month = current_month()
                    restores_left = prev["restores_left"] if prev.get("restore_month") == month else 1
                    if restores_left <= 0:
                        return self.send_json(HTTPStatus.BAD_REQUEST, {"error": "No restores left this month."})
                    cur = int(prev.get("current_streak") or 0)
                    longest = int(prev.get("longest_streak") or 0)
                    nxt = {
                        **prev,
                        "current_streak": max(cur, min(longest, cur + 1 if cur else 1)),
                        "deadline_at": (now_utc() + timedelta(hours=24)).isoformat().replace("+00:00", "Z"),
                        "restores_left": restores_left - 1,
                        "restore_month": month,
                        "updated_at": now_iso(),
                    }
                    conn.execute(
                        """
                        UPDATE streaks SET
                            current_streak = ?, deadline_at = ?, restores_left = ?,
                            restore_month = ?, updated_at = ?
                        WHERE id = 1
                        """,
                        (
                            nxt["current_streak"],
                            nxt["deadline_at"],
                            nxt["restores_left"],
                            nxt["restore_month"],
                            nxt["updated_at"],
                        ),
                    )
                    conn.commit()
                finally:
                    conn.close()
            broadcast_refresh()
            return self.send_json(HTTPStatus.OK, {"streak": nxt})

        if path == "/api/stories":
            return self._handle_post_story(user, body)

        if path == "/api/memories":
            return self._handle_post_memory(user, body)

        if path == "/api/signal":
            if isinstance(body, dict):
                broadcast_event(body)
            return self.send_json(HTTPStatus.OK, {"ok": True})

        if path == "/api/notify/test":
            ok, info = send_smtp_email_sync("active", "Manual SMTP test from SQLite backend.")
            status = HTTPStatus.OK if ok else HTTPStatus.INTERNAL_SERVER_ERROR
            return self.send_json(status, {"ok": ok, "detail": info})

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

    def do_PATCH(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        user = self.require_auth(query)
        if not user:
            return

        try:
            body = self.read_json()
        except Exception as err:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        if path == "/api/profiles/me":
            return self._handle_update_profile(user, body)

        if path.startswith("/api/messages/"):
            msg_id = path[len("/api/messages/") :]
            return self._handle_update_message(user, msg_id, body)

        if path.startswith("/api/stories/"):
            story_id = path[len("/api/stories/") :]
            return self._handle_update_story(story_id, body)

        if path.startswith("/api/memories/"):
            mem_id = path[len("/api/memories/") :]
            return self._handle_update_memory(user, mem_id, body)

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

    def do_DELETE(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        user = self.require_auth(query)
        if not user:
            return

        if path == "/api/media":
            try:
                body = self.read_json()
            except Exception:
                body = {}
            rel = body.get("path") or (query.get("path") or [""])[0]
            target = safe_media_file(rel) if rel else None
            if target and target.is_file():
                target.unlink(missing_ok=True)
            return self.send_json(HTTPStatus.OK, {"ok": True})

        if path.startswith("/api/stories/"):
            story_id = path[len("/api/stories/") :]
            with db_lock:
                conn = get_conn()
                try:
                    row = conn.execute(
                        "SELECT media_path FROM stories WHERE id = ? AND author_id = ?",
                        (story_id, user["id"]),
                    ).fetchone()
                    if row and row["media_path"]:
                        f = safe_media_file(row["media_path"])
                        if f and f.is_file():
                            f.unlink(missing_ok=True)
                    conn.execute("DELETE FROM stories WHERE id = ? AND author_id = ?", (story_id, user["id"]))
                    conn.commit()
                finally:
                    conn.close()
            broadcast_refresh()
            return self.send_json(HTTPStatus.OK, {"ok": True})

        if path.startswith("/api/memories/"):
            mem_id = path[len("/api/memories/") :]
            with db_lock:
                conn = get_conn()
                try:
                    row = conn.execute(
                        "SELECT media_path FROM memories WHERE id = ? AND owner_id = ?",
                        (mem_id, user["id"]),
                    ).fetchone()
                    if row and row["media_path"]:
                        f = safe_media_file(row["media_path"])
                        if f and f.is_file():
                            f.unlink(missing_ok=True)
                    conn.execute("DELETE FROM memories WHERE id = ? AND owner_id = ?", (mem_id, user["id"]))
                    conn.commit()
                finally:
                    conn.close()
            return self.send_json(HTTPStatus.OK, {"ok": True})

        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

    # ---------- Endpoint implementations ----------
    def _handle_login(self) -> None:
        try:
            body = self.read_json()
        except Exception as err:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})

        username = clean_username(str(body.get("username") or ""))
        password = str(body.get("password") or "")
        if not username or not password:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Username and password are required."})

        with db_lock:
            conn = get_conn()
            try:
                user_row = conn.execute(
                    "SELECT * FROM users WHERE username = ?", (username,)
                ).fetchone()
                if not user_row or not verify_password(password, user_row["password_hash"]):
                    return self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Invalid username or password."})

                token = secrets.token_urlsafe(32)
                conn.execute(
                    "INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
                    (token, user_row["id"], now_iso()),
                )
                profile_row = conn.execute(
                    "SELECT * FROM profiles WHERE id = ?", (user_row["id"],)
                ).fetchone()
                conn.commit()
                return self.send_json(
                    HTTPStatus.OK,
                    {"token": token, "profile": row_to_profile(profile_row)},
                )
            finally:
                conn.close()

    def _handle_change_password(self, user: dict, body: dict) -> None:
        current_pw = str(body.get("current_password") or "")
        new_pw = str(body.get("new_password") or "")
        if not current_pw:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Enter your current password."})
        if len(new_pw) < 4:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": "New password must be at least 4 characters."})

        with db_lock:
            conn = get_conn()
            try:
                row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
                if not row or not verify_password(current_pw, row["password_hash"]):
                    return self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "Current password is incorrect."})
                conn.execute(
                    "UPDATE users SET password_hash = ? WHERE id = ?",
                    (hash_password(new_pw), user["id"]),
                )
                conn.commit()
            finally:
                conn.close()

        notify_mimi_async(user["username"], "password", "Mimi updated her account password.")
        return self.send_json(HTTPStatus.OK, {"ok": True})

    def _handle_session_claim(self, user: dict, body: dict) -> None:
        session_id = str(body.get("session_id") or "").strip()
        if not session_id:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Missing session_id"})

        with db_lock:
            conn = get_conn()
            try:
                row = conn.execute("SELECT * FROM profiles WHERE id = ?", (user["id"],)).fetchone()
                existing_sid = row["active_session_id"]
                last_seen = parse_iso(row["last_seen_at"])
                if existing_sid and existing_sid != session_id and last_seen:
                    age = (now_utc() - last_seen).total_seconds()
                    if age < ACTIVE_WINDOW_SECONDS:
                        return self.send_json(
                            HTTPStatus.CONFLICT,
                            {"error": "This account is already logged in on another tab or device. Log out there or wait 30 seconds."},
                        )

                ts = now_iso()
                conn.execute(
                    "UPDATE profiles SET active_session_id = ?, last_seen_at = ? WHERE id = ?",
                    (session_id, ts, user["id"]),
                )
                updated = row_to_profile(conn.execute("SELECT * FROM profiles WHERE id = ?", (user["id"],)).fetchone())
                conn.commit()
            finally:
                conn.close()

        broadcast_refresh()
        notify_mimi_async(user["username"], "active", "Mimi just opened DuoSnap.")
        return self.send_json(HTTPStatus.OK, {"profile": updated})

    def _handle_heartbeat(self, user: dict, body: dict) -> None:
        session_id = str(body.get("session_id") or "").strip()
        with db_lock:
            conn = get_conn()
            try:
                cur = conn.execute(
                    "UPDATE profiles SET last_seen_at = ? WHERE id = ? AND active_session_id = ?",
                    (now_iso(), user["id"], session_id),
                )
                conn.commit()
                still_owner = cur.rowcount > 0
            finally:
                conn.close()
        return self.send_json(HTTPStatus.OK, {"still_owner": still_owner})

    def _handle_session_release(self, query: dict[str, list[str]]) -> None:
        try:
            body = self.read_json()
        except Exception:
            body = {}
        token = self.extract_token(query) or str(body.get("token") or "").strip() or None
        session_id = str(body.get("session_id") or "").strip()
        if not token or not session_id:
            return self.send_json(HTTPStatus.OK, {"ok": True})

        released_username: str | None = None
        with db_lock:
            conn = get_conn()
            try:
                srow = conn.execute("SELECT user_id FROM sessions WHERE token = ?", (token,)).fetchone()
                if srow:
                    cur = conn.execute(
                        "UPDATE profiles SET active_session_id = NULL WHERE id = ? AND active_session_id = ?",
                        (srow["user_id"], session_id),
                    )
                    if cur.rowcount > 0:
                        prow = conn.execute("SELECT username FROM profiles WHERE id = ?", (srow["user_id"],)).fetchone()
                        if prow:
                            released_username = prow["username"]
                    conn.commit()
            finally:
                conn.close()
        broadcast_refresh()
        if released_username:
            notify_mimi_async(released_username, "offline", "Mimi went offline on DuoSnap.")
        return self.send_json(HTTPStatus.OK, {"ok": True})

    def _handle_update_profile(self, user: dict, body: dict) -> None:
        allowed = {
            "display_name", "avatar_emoji", "avatar_color", "avatar_url",
            "bio", "mood_emoji", "mood_label", "ghost_mode",
            "lat", "lng", "location_updated_at", "retention_mode",
            "my_eyes_only_pin_hash", "sound_enabled",
        }
        updates: list[str] = []
        values: list[object] = []
        for key, val in body.items():
            if key not in allowed:
                continue
            if key in ("ghost_mode", "sound_enabled"):
                val = 1 if val else 0
            updates.append(f"{key} = ?")
            values.append(val)

        updates.append("last_seen_at = ?")
        values.append(now_iso())
        values.append(user["id"])

        with db_lock:
            conn = get_conn()
            try:
                conn.execute(f"UPDATE profiles SET {', '.join(updates)} WHERE id = ?", values)
                updated = row_to_profile(conn.execute("SELECT * FROM profiles WHERE id = ?", (user["id"],)).fetchone())
                conn.commit()
            finally:
                conn.close()

        broadcast_refresh()

        if "avatar_url" in body:
            detail = "Mimi uploaded a new profile picture." if body.get("avatar_url") else "Mimi removed her profile picture."
            notify_mimi_async(user["username"], "profile_pfp", detail)
        elif "lat" in body and "lng" in body:
            notify_mimi_async(user["username"], "location", "Mimi updated her pin on Snap Map.")
        elif "mood_label" in body or "mood_emoji" in body:
            notify_mimi_async(user["username"], "mood", f"{updated['mood_emoji']} {updated['mood_label']}")
        elif "display_name" in body or "bio" in body:
            bio_part = f" · Bio: {updated['bio']}" if updated.get("bio") else ""
            notify_mimi_async(user["username"], "profile_update", f"Display name: {updated['display_name']}{bio_part}")

        return self.send_json(HTTPStatus.OK, {"profile": updated})

    def _handle_media_upload(self, query: dict[str, list[str]]) -> None:
        folder = re.sub(r"[^a-z0-9_]", "", (query.get("folder") or ["snap_photo"])[0].lower())
        ext = re.sub(r"[^a-z0-9]", "", (query.get("ext") or ["jpg"])[0].lower())
        if folder not in ALLOWED_FOLDERS:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid upload folder"})
        if ext not in ALLOWED_EXTS:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid file extension"})

        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length >= MAX_MEDIA_BYTES:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": "File must be less than 45 MB"})

        raw = self.rfile.read(length)
        raw_key = (query.get("key") or [""])[0]
        safe_key = re.sub(r"[^a-zA-Z0-9_-]", "", raw_key)[:120]
        rel_path = f"{folder}/{safe_key or uuid.uuid4()}.{ext}"
        target = UPLOAD_DIR / rel_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
        return self.send_json(HTTPStatus.OK, {"path": rel_path})

    def _handle_media_get(self, rel_path: str) -> None:
        target = safe_media_file(rel_path)
        if not target or not target.is_file():
            return self.send_json(HTTPStatus.NOT_FOUND, {"error": "Media not found"})

        size = target.stat().st_size
        mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        range_hdr = self.headers.get("Range")

        if range_hdr and range_hdr.startswith("bytes="):
            m = re.match(r"bytes=(\d*)-(\d*)", range_hdr)
            if m:
                start = int(m.group(1)) if m.group(1) else 0
                end = int(m.group(2)) if m.group(2) else size - 1
                end = min(end, size - 1)
                if 0 <= start <= end:
                    chunk_len = end - start + 1
                    with target.open("rb") as f:
                        f.seek(start)
                        data = f.read(chunk_len)
                    self.send_response(HTTPStatus.PARTIAL_CONTENT)
                    self._cors_headers()
                    self.send_header("Content-Type", mime)
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                    self.send_header("Content-Length", str(chunk_len))
                    self.send_header("Cache-Control", "private, max-age=3600")
                    self.end_headers()
                    self.wfile.write(data)
                    return

        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self._cors_headers()
        self.send_header("Content-Type", mime)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=3600")
        self.end_headers()
        self.wfile.write(data)

    def _handle_send_message(self, user: dict, body: dict) -> None:
        msg_id = str(uuid.uuid4())
        kind = str(body.get("kind") or "text")
        receiver_id = str(body.get("receiver_id") or "")
        if not receiver_id:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": "receiver_id required"})

        ts = now_iso()
        with db_lock:
            conn = get_conn()
            try:
                conn.execute(
                    """
                    INSERT INTO messages (
                        id, sender_id, receiver_id, kind, text_content, media_path,
                        media_mime, media_duration, snap_timer, caption, reply_to_id,
                        reaction, saved, opened_at, replayed_at, replay_used,
                        screenshot_alerted, expires_at, deleted_for_all, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, 0, 0, ?, 0, ?)
                    """,
                    (
                        msg_id,
                        user["id"],
                        receiver_id,
                        kind,
                        body.get("text_content"),
                        body.get("media_path"),
                        body.get("media_mime"),
                        body.get("media_duration"),
                        body.get("snap_timer", 5),
                        body.get("caption"),
                        body.get("reply_to_id"),
                        1 if body.get("saved") else 0,
                        body.get("expires_at"),
                        ts,
                    ),
                )
                if kind in ("snap_photo", "snap_video"):
                    prev = row_to_streak(conn.execute("SELECT * FROM streaks WHERE id = 1").fetchone())
                    nxt = compute_next_streak(prev, user["id"], receiver_id)
                    conn.execute(
                        """
                        UPDATE streaks SET
                            current_streak = ?, longest_streak = ?, total_snaps = ?,
                            last_streak_date = ?, last_snap_by = ?, deadline_at = ?,
                            restores_left = ?, restore_month = ?, updated_at = ?
                        WHERE id = 1
                        """,
                        (
                            nxt["current_streak"],
                            nxt["longest_streak"],
                            nxt["total_snaps"],
                            nxt["last_streak_date"],
                            json.dumps(nxt["last_snap_by"]),
                            nxt["deadline_at"],
                            nxt["restores_left"],
                            nxt["restore_month"],
                            nxt["updated_at"],
                        ),
                    )
                created = row_to_message(conn.execute("SELECT * FROM messages WHERE id = ?", (msg_id,)).fetchone())
                conn.commit()
            except sqlite3.IntegrityError as err:
                return self.send_json(HTTPStatus.BAD_REQUEST, {"error": f"Invalid message payload: {err}"})
            finally:
                conn.close()

        broadcast_refresh()

        if kind in ("snap_photo", "snap_video"):
            caption = body.get("caption")
            detail = f'Caption: "{caption}"' if caption else "Sent a new snap to Buggu."
            notify_mimi_async(user["username"], kind, detail)

        return self.send_json(HTTPStatus.CREATED, {"message": created})

    def _handle_update_message(self, user: dict, msg_id: str, body: dict) -> None:
        allowed = {
            "text_content", "reaction", "saved", "opened_at",
            "replayed_at", "replay_used", "screenshot_alerted",
            "expires_at", "deleted_for_all",
        }
        updates: list[str] = []
        values: list[object] = []
        for k, v in body.items():
            if k not in allowed:
                continue
            if k in ("saved", "replay_used", "screenshot_alerted", "deleted_for_all"):
                v = 1 if v else 0
            updates.append(f"{k} = ?")
            values.append(v)
        if not updates:
            return self.send_json(HTTPStatus.OK, {"ok": True})
        values.extend([msg_id, user["id"], user["id"]])
        seen_snap_detail: str | None = None
        check_seen = bool(body.get("opened_at"))
        with db_lock:
            conn = get_conn()
            try:
                if check_seen:
                    existing = conn.execute(
                        "SELECT kind, caption, opened_at, receiver_id FROM messages WHERE id = ? AND (sender_id = ? OR receiver_id = ?)",
                        (msg_id, user["id"], user["id"]),
                    ).fetchone()
                    if (
                        existing
                        and existing["opened_at"] is None
                        and existing["receiver_id"] == user["id"]
                        and existing["kind"] in ("snap_photo", "snap_video")
                    ):
                        label = "video snap" if existing["kind"] == "snap_video" else "photo snap"
                        caption = existing["caption"]
                        seen_snap_detail = f'Opened your {label}: "{caption}"' if caption else f"Opened your {label}."
                conn.execute(
                    f"UPDATE messages SET {', '.join(updates)} WHERE id = ? AND (sender_id = ? OR receiver_id = ?)",
                    values,
                )
                conn.commit()
            finally:
                conn.close()
        broadcast_refresh()
        if seen_snap_detail:
            notify_mimi_async(user["username"], "snap_seen", seen_snap_detail)
        return self.send_json(HTTPStatus.OK, {"ok": True})

    def _handle_post_story(self, user: dict, body: dict) -> None:
        story_id = str(uuid.uuid4())
        media_type = str(body.get("media_type") or "photo")
        media_path = str(body.get("media_path") or "")
        caption = body.get("caption")
        duration = int(body.get("duration") or 5)
        ts = now_iso()
        expires_at = (now_utc() + timedelta(hours=24)).isoformat().replace("+00:00", "Z")
        with db_lock:
            conn = get_conn()
            try:
                conn.execute(
                    """
                    INSERT INTO stories (id, author_id, media_type, media_path, caption, duration, expires_at, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (story_id, user["id"], media_type, media_path, caption, duration, expires_at, ts),
                )
                created = dict(conn.execute("SELECT * FROM stories WHERE id = ?", (story_id,)).fetchone())
                conn.commit()
            finally:
                conn.close()
        broadcast_refresh()
        detail = f'Caption: "{caption}"' if caption else f"Posted a new {media_type} story."
        notify_mimi_async(user["username"], "story", detail)
        return self.send_json(HTTPStatus.CREATED, {"story": created})

    def _handle_update_story(self, story_id: str, body: dict) -> None:
        allowed = {"viewed_by_partner_at", "reaction", "caption"}
        updates = [f"{k} = ?" for k in body if k in allowed]
        values = [body[k] for k in body if k in allowed]
        if not updates:
            return self.send_json(HTTPStatus.OK, {"ok": True})
        values.append(story_id)
        with db_lock:
            conn = get_conn()
            try:
                conn.execute(f"UPDATE stories SET {', '.join(updates)} WHERE id = ?", values)
                conn.commit()
            finally:
                conn.close()
        broadcast_refresh()
        return self.send_json(HTTPStatus.OK, {"ok": True})

    def _handle_post_memory(self, user: dict, body: dict) -> None:
        mem_id = str(uuid.uuid4())
        media_type = str(body.get("media_type") or "photo")
        media_path = str(body.get("media_path") or "")
        caption = body.get("caption")
        my_eyes_only = 1 if body.get("my_eyes_only") else 0
        ts = now_iso()
        new_msg_tok, new_hash_tok = extract_memory_tokens(media_path)
        with db_lock:
            conn = get_conn()
            try:
                existing_rows = conn.execute(
                    "SELECT * FROM memories WHERE owner_id = ?",
                    (user["id"],),
                ).fetchall()
                for row in existing_rows:
                    row_path = str(row["media_path"] or "")
                    if media_path and row_path == media_path:
                        return self.send_json(HTTPStatus.OK, {"memory": row_to_memory(row), "duplicate": True})
                    ex_msg_tok, ex_hash_tok = extract_memory_tokens(row_path)
                    if new_msg_tok and ex_msg_tok and new_msg_tok == ex_msg_tok:
                        return self.send_json(HTTPStatus.OK, {"memory": row_to_memory(row), "duplicate": True})
                    if new_hash_tok and ex_hash_tok and new_hash_tok == ex_hash_tok:
                        return self.send_json(HTTPStatus.OK, {"memory": row_to_memory(row), "duplicate": True})

                conn.execute(
                    """
                    INSERT INTO memories (id, owner_id, media_type, media_path, caption, favorite, my_eyes_only, created_at)
                    VALUES (?, ?, ?, ?, ?, 0, ?, ?)
                    """,
                    (mem_id, user["id"], media_type, media_path, caption, my_eyes_only, ts),
                )
                created = row_to_memory(conn.execute("SELECT * FROM memories WHERE id = ?", (mem_id,)).fetchone())
                conn.commit()
            finally:
                conn.close()
        return self.send_json(HTTPStatus.CREATED, {"memory": created, "duplicate": False})

    def _handle_update_memory(self, user: dict, mem_id: str, body: dict) -> None:
        allowed = {"caption", "favorite", "my_eyes_only"}
        updates: list[str] = []
        values: list[object] = []
        for k, v in body.items():
            if k not in allowed:
                continue
            if k in ("favorite", "my_eyes_only"):
                v = 1 if v else 0
            updates.append(f"{k} = ?")
            values.append(v)
        if not updates:
            return self.send_json(HTTPStatus.OK, {"ok": True})
        values.extend([mem_id, user["id"]])
        with db_lock:
            conn = get_conn()
            try:
                conn.execute(
                    f"UPDATE memories SET {', '.join(updates)} WHERE id = ? AND owner_id = ?",
                    values,
                )
                conn.commit()
            finally:
                conn.close()
        return self.send_json(HTTPStatus.OK, {"ok": True})

    def _handle_sse(self, user_id: str) -> None:
        client_q: queue.Queue[dict] = queue.Queue(maxsize=64)
        with sse_lock:
            sse_clients.append((user_id, client_q))

        self.send_response(HTTPStatus.OK)
        self._cors_headers()
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        try:
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            while True:
                try:
                    msg = client_q.get(timeout=20)
                    data = f"data: {json.dumps(msg)}\n\n".encode("utf-8")
                    self.wfile.write(data)
                    self.wfile.flush()
                except queue.Empty:
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with sse_lock:
                sse_clients[:] = [c for c in sse_clients if c[1] is not client_q]


def main() -> int:
    if "--test-mail" in sys.argv:
        ok, info = send_smtp_email_sync("active", "CLI test from server/app.py --test-mail")
        print(f"{'SUCCESS' if ok else 'ERROR'}: {info}")
        return 0 if ok else 1

    init_db()
    port = int(get_env("SQLITE_PORT", "8787") or "8787")
    host = get_env("SQLITE_HOST", "127.0.0.1")
    server = ThreadingHTTPServer((host, port), DuoSnapHandler)
    server.daemon_threads = True

    def _shutdown(signum, frame):
        print("\n[SERVER] Shutting down...", flush=True)
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, _shutdown)
    signal.signal(signal.SIGTERM, _shutdown)

    smtp_user = get_env("EMAIL_HOST_USER")
    notify_to = get_env("NOTIFY_EMAIL_TO") or smtp_user
    smtp_status = f"ENABLED ({smtp_user} -> {notify_to})" if smtp_user and get_env("EMAIL_HOST_PASSWORD") else "DISABLED"

    print("============================================================", flush=True)
    print(f"DuoSnap SQLite Server running on http://{host}:{port}", flush=True)
    print(f"Database : {DB_PATH}", flush=True)
    print(f"Uploads  : {UPLOAD_DIR}", flush=True)
    print(f"SMTP     : {smtp_status}", flush=True)
    print("============================================================", flush=True)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
