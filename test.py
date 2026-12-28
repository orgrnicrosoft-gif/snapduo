"""Quick Gmail SMTP test script for DuoSnap.

Reads standard SMTP settings from .env:
  EMAIL_HOST, EMAIL_PORT, EMAIL_USE_TLS, EMAIL_USE_SSL,
  EMAIL_HOST_USER, EMAIL_HOST_PASSWORD, DEFAULT_FROM_EMAIL, NOTIFY_EMAIL_TO

Run:
    python3 test.py
"""

from email.message import EmailMessage
from pathlib import Path
import smtplib
import ssl
import sys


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


def parse_bool(value: str, default: bool = False) -> bool:
    if not value:
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


def main() -> int:
    env = load_env(Path(__file__).resolve().parent / ".env")
    host = env.get("EMAIL_HOST", "smtp.gmail.com")
    port = int(env.get("EMAIL_PORT", "587"))
    use_tls = parse_bool(env.get("EMAIL_USE_TLS", "True"), True)
    use_ssl = parse_bool(env.get("EMAIL_USE_SSL", "False"), False)
    user = env.get("EMAIL_HOST_USER", "")
    password = env.get("EMAIL_HOST_PASSWORD", "").replace(" ", "")
    from_email = env.get("DEFAULT_FROM_EMAIL") or f"DuoSnap <{user}>"
    notify_to = env.get("NOTIFY_EMAIL_TO") or user

    if not user or not password:
        print("ERROR: Missing EMAIL_HOST_USER or EMAIL_HOST_PASSWORD in .env")
        return 1

    msg = EmailMessage()
    msg["From"] = from_email
    msg["To"] = notify_to
    msg["Subject"] = "DuoSnap SMTP Test"
    msg.set_content(
        "If you received this email, your Gmail SMTP settings in .env work!"
    )

    mode = "SSL" if use_ssl else ("STARTTLS" if use_tls else "PLAIN")
    print(f"Connecting to {host}:{port} ({mode}) as {user} -> {notify_to} ...")
    try:
        context = ssl.create_default_context()
        if use_ssl:
            with smtplib.SMTP_SSL(host, port, context=context, timeout=15) as server:
                server.login(user, password)
                res = server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=15) as server:
                server.ehlo()
                if use_tls:
                    server.starttls(context=context)
                    server.ehlo()
                server.login(user, password)
                res = server.send_message(msg)
        print(f"SUCCESS: Test email sent to {notify_to} (refused={res})")
        return 0
    except smtplib.SMTPAuthenticationError as err:
        print(f"AUTH ERROR: Gmail rejected EMAIL_HOST_USER/EMAIL_HOST_PASSWORD: {err}")
        return 1
    except Exception as err:
        print(f"ERROR: {type(err).__name__}: {err}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
