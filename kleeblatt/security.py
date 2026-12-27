"""Passwort-Hashing ohne externe Abhängigkeiten."""

import hashlib
import hmac
import secrets

from .config import MIN_PASSWORD_LENGTH

PBKDF2_ITERATIONS = 240000
ALGORITHM = "pbkdf2_sha256"


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS
    )
    return "{}${}${}${}".format(
        ALGORITHM, PBKDF2_ITERATIONS, salt.hex(), digest.hex()
    )


def verify_password(password, stored):
    try:
        algorithm, iterations, salt_hex, digest_hex = stored.split("$")
        if algorithm != ALGORITHM:
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
        actual = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt, int(iterations)
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError, AttributeError):
        return False


def validate_new_password(password):
    """Gibt eine Fehlermeldung zurück oder None, wenn das Passwort gültig ist."""
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        return "Das Passwort muss mindestens {} Zeichen lang sein.".format(
            MIN_PASSWORD_LENGTH
        )
    if len(password) > 200:
        return "Das Passwort ist zu lang (höchstens 200 Zeichen)."
    return None
