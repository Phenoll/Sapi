import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any, Optional

from nacl.exceptions import BadSignatureError
from nacl.signing import VerifyKey

from app.solana_service import b58decode, is_valid_solana_address

_DEFAULT_DEV_SECRET = "sapi-dev-auth-secret-change-in-production"
_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
_NONCE_TTL_SECONDS = 5 * 60

# In-memory nonce store: nonce -> {"wallet": str, "expires_at": float}
_WALLET_NONCES: dict[str, dict[str, Any]] = {}


def _get_auth_secret() -> bytes:
    secret = os.getenv("SAPI_AUTH_SECRET") or _DEFAULT_DEV_SECRET
    return secret.encode("utf-8")


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode((value + padding).encode("ascii"))


def hash_password(password: str) -> str:
    """Hashes a plaintext password with scrypt and a random 16-byte salt."""
    salt = os.urandom(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=16384,
        r=8,
        p=1,
        dklen=32,
    )
    salt_b64 = base64.b64encode(salt).decode("ascii")
    hash_b64 = base64.b64encode(dk).decode("ascii")
    return f"scrypt${salt_b64}${hash_b64}"


def verify_password(password: str, stored_hash: Optional[str]) -> bool:
    """Verifies a plaintext password against a stored scrypt hash in constant time."""
    if not stored_hash or not isinstance(stored_hash, str):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "scrypt":
        return False
    try:
        salt = base64.b64decode(parts[1].encode("ascii"), validate=True)
        expected_dk = base64.b64decode(parts[2].encode("ascii"), validate=True)
        actual_dk = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=16384,
            r=8,
            p=1,
            dklen=len(expected_dk),
        )
        return hmac.compare_digest(actual_dk, expected_dk)
    except Exception:
        return False


def create_session_token(
    user_id: int,
    email: Optional[str],
    wallet_address: Optional[str],
) -> str:
    """Creates an HMAC-SHA256 signed session token valid for 7 days."""
    now = int(time.time())
    payload = {
        "sub": user_id,
        "email": email,
        "wallet_address": wallet_address,
        "iat": now,
        "exp": now + _SESSION_TTL_SECONDS,
    }
    payload_b64 = _b64url_encode(
        json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    sig = hmac.new(
        _get_auth_secret(),
        payload_b64.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{payload_b64}.{_b64url_encode(sig)}"


def verify_session_token(token: Optional[str]) -> Optional[dict[str, Any]]:
    """Verifies an HMAC-SHA256 session token and returns its claims if valid and unexpired."""
    if not token or not isinstance(token, str) or "." not in token:
        return None
    parts = token.strip().split(".")
    if len(parts) != 2:
        return None
    payload_b64, sig_b64 = parts
    try:
        expected_sig = hmac.new(
            _get_auth_secret(),
            payload_b64.encode("ascii"),
            hashlib.sha256,
        ).digest()
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None

        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if not isinstance(claims, dict):
            return None
        if int(claims.get("exp", 0)) <= int(time.time()):
            return None
        if claims.get("sub") is None:
            return None
        return claims
    except Exception:
        return None


def _prune_expired_nonces(now: float) -> None:
    expired = [k for k, v in _WALLET_NONCES.items() if v.get("expires_at", 0) < now]
    for k in expired:
        _WALLET_NONCES.pop(k, None)


def issue_wallet_nonce(wallet_address: str) -> dict[str, str]:
    """Issues a short-lived (5-minute) sign-in challenge for a Solana wallet address."""
    wallet = wallet_address.strip()
    if not is_valid_solana_address(wallet):
        raise ValueError("Invalid Solana wallet address.")

    now = time.time()
    _prune_expired_nonces(now)

    nonce = secrets.token_urlsafe(16)
    _WALLET_NONCES[nonce] = {
        "wallet": wallet,
        "expires_at": now + _NONCE_TTL_SECONDS,
    }
    message = f"Sign in to Sapi\nWallet: {wallet}\nNonce: {nonce}"
    return {"nonce": nonce, "message": message}


def verify_wallet_signature(
    wallet_address: str,
    message: str,
    signature_b64: str,
) -> bool:
    """Verifies a base64 Ed25519 signature and consumes the issued challenge nonce."""
    wallet = (wallet_address or "").strip()
    if not is_valid_solana_address(wallet):
        return False
    if not message or not signature_b64:
        return False

    expected_prefix = f"Sign in to Sapi\nWallet: {wallet}\nNonce: "
    if not message.startswith(expected_prefix):
        return False

    nonce = message[len(expected_prefix) :].strip()
    now = time.time()
    entry = _WALLET_NONCES.get(nonce)
    if not entry:
        return False
    if entry.get("wallet") != wallet:
        return False
    if float(entry.get("expires_at", 0)) < now:
        _WALLET_NONCES.pop(nonce, None)
        return False

    try:
        pubkey_bytes = b58decode(wallet)
        sig_bytes = base64.b64decode(signature_b64.strip().encode("ascii"), validate=True)
        if len(pubkey_bytes) != 32 or len(sig_bytes) != 64:
            return False
        VerifyKey(pubkey_bytes).verify(message.encode("utf-8"), sig_bytes)
    except (ValueError, BadSignatureError, Exception):
        return False

    # Consume nonce only after signature verification succeeds to prevent replay attacks
    _WALLET_NONCES.pop(nonce, None)
    return True
