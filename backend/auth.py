"""Authentication: registration, login, JWT tokens, and user resolution.

Password hashing uses PBKDF2-HMAC-SHA256 from the standard library (no new
dependencies). Tokens are HS256 JWTs signed with AUTH_SECRET.

Local dev mode: set DEV_USER_ID to an existing user id in .env and unauthenticated
requests resolve to that user, so the app stays fully usable for testing without
logging in. Leave it unset (or -1) in production; then every data endpoint requires
a valid token.
"""
import os
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

from typing import Optional

from sqlalchemy.orm import Session

from models import User

PBKDF2_ROUNDS = 600_000
TOKEN_TTL_DAYS = 7

SECRET_KEY = os.getenv("AUTH_SECRET", "")
if not SECRET_KEY:
    # Local-only fallback; production must set AUTH_SECRET in .env.
    SECRET_KEY = "dev-only-insecure-key-change-me"
DEV_USER_ID = int(os.getenv("DEV_USER_ID", "-1"))


def hash_password(password: str) -> str:
    salt = secrets.token_hex(32)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), salt.encode(), PBKDF2_ROUNDS
    ).hex()
    return f"pbkdf2${PBKDF2_ROUNDS}${salt}${digest}"


def verify_password(password: str, stored: Optional) -> bool:
    if not stored or "$" not in stored:
        return False
    try:
        _, rounds, salt, digest = stored.split("$", 3)
    except ValueError:
        return False
    candidate = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), salt.encode(), int(rounds)
    ).hex()
    return hmac.compare_digest(candidate, digest)


def _sign(payload: str) -> str:
    return hmac.new(SECRET_KEY.encode(), payload.encode(), hashlib.sha256).hexdigest()[:32]


def create_token(user_id: int) -> str:
    exp = datetime.now(timezone.utc) + timedelta(days=TOKEN_TTL_DAYS)
    payload = f"{user_id}.{int(exp.timestamp())}"
    return f"{payload}.{_sign(payload)}"


def user_id_from_token(token: str):
    """Return user_id if the token signature and expiry are valid, else None."""
    parts = token.rsplit(".", 2)
    if len(parts) != 3:
        return None
    payload, sig = parts[0] + "." + parts[1], parts[2]
    if not hmac.compare_digest(_sign(payload), sig):
        return None
    try:
        user_id_str, exp_str = payload.split(".", 1)
        user_id = int(user_id_str)
    except ValueError:
        return None
    now = int(datetime.now(timezone.utc).timestamp())
    if now > int(exp_str):
        return None
    return user_id


def resolve_user(db: Session, auth_header):
    """Find the acting user from an Authorization header, or the dev user."""
    if auth_header:
        scheme, _, token = auth_header.partition(" ")
        if scheme.lower() == "bearer":
            uid = user_id_from_token(token)
            if uid is not None:
                user = db.get(User, uid)
                if user is not None:
                    return user
    if DEV_USER_ID != -1:
        dev_user = db.get(User, DEV_USER_ID)
        if dev_user is not None:
            return dev_user
    return None
