"""Fernet/MultiFernet encryption helpers for sensitive database fields."""

import base64
import hashlib
import logging
from typing import Iterable, Optional

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

logger = logging.getLogger(__name__)

ENCRYPTED_PREFIX = "enc:v1:"
_dev_fallback_warned = False


class EncryptionError(Exception):
    """Raised when encrypting a value fails."""


class DecryptionError(EncryptionError):
    """Raised when decrypting a stored ciphertext fails."""


def is_encrypted(value: Optional[str]) -> bool:
    """Return True if value carries the versioned ciphertext prefix."""
    return isinstance(value, str) and value.startswith(ENCRYPTED_PREFIX)


def _normalize_keys(raw_keys) -> list[str]:
    if raw_keys is None:
        return []
    if isinstance(raw_keys, str):
        return [k.strip() for k in raw_keys.split(",") if k.strip()]
    if isinstance(raw_keys, Iterable):
        return [str(k).strip() for k in raw_keys if str(k).strip()]
    raise ImproperlyConfigured("FIELD_ENCRYPTION_KEYS must be a list of Fernet keys or a comma-separated string.")


def _derive_dev_key() -> bytes:
    """Derive a deterministic dev-only Fernet key from SECRET_KEY when DEBUG=True."""
    global _dev_fallback_warned
    if not _dev_fallback_warned:
        logger.warning(
            "FIELD_ENCRYPTION_KEYS is not set; using a development-only key derived from SECRET_KEY. "
            "Set FIELD_ENCRYPTION_KEYS before deploying to multi-tenant or production environments."
        )
        _dev_fallback_warned = True
    digest = hashlib.sha256(f"field-encryption:{settings.SECRET_KEY}".encode("utf-8")).digest()
    return base64.urlsafe_b64encode(digest)


def get_fernet() -> MultiFernet:
    """Build a MultiFernet instance from settings.FIELD_ENCRYPTION_KEYS.

    The first key is used for new encryptions; all keys are tried on decryption
    to support zero-downtime key rotation. Fails closed when DEBUG=False.
    """
    keys = _normalize_keys(getattr(settings, "FIELD_ENCRYPTION_KEYS", None))
    if not keys:
        if getattr(settings, "DEBUG", False):
            return MultiFernet([Fernet(_derive_dev_key())])
        raise ImproperlyConfigured(
            "FIELD_ENCRYPTION_KEYS must be configured when DEBUG is False."
        )

    fernets = []
    for idx, key in enumerate(keys):
        try:
            fernets.append(Fernet(key.encode("utf-8")))
        except (ValueError, TypeError) as exc:
            raise ImproperlyConfigured(
                f"Invalid Fernet key at index {idx} in FIELD_ENCRYPTION_KEYS."
            ) from exc
    return MultiFernet(fernets)


def encrypt_value(value: Optional[str]) -> Optional[str]:
    """Encrypt a non-empty string with the primary Fernet key (idempotent)."""
    if value is None or value == "":
        return value
    if not isinstance(value, str):
        value = str(value)
    if is_encrypted(value):
        return value
    token = get_fernet().encrypt(value.encode("utf-8")).decode("utf-8")
    return f"{ENCRYPTED_PREFIX}{token}"


def decrypt_value(value: Optional[str], *, allow_legacy_plaintext: bool = False) -> Optional[str]:
    """Decrypt a versioned ciphertext value.

    Raises DecryptionError on tampered ciphertext, wrong key, or unexpected
    plaintext (unless allow_legacy_plaintext=True).
    """
    if value is None or value == "":
        return value
    if not is_encrypted(value):
        if allow_legacy_plaintext:
            return value
        raise DecryptionError("Stored value is not encrypted with a recognized prefix.")

    token = value[len(ENCRYPTED_PREFIX):].encode("utf-8")
    try:
        return get_fernet().decrypt(token).decode("utf-8")
    except InvalidToken as exc:
        raise DecryptionError(
            "Failed to decrypt stored OpenRouter API key. Verify FIELD_ENCRYPTION_KEYS configuration."
        ) from exc


def rotate_value(value: Optional[str]) -> Optional[str]:
    """Re-encrypt an existing ciphertext or legacy plaintext with the primary key."""
    if value is None or value == "":
        return value
    if not is_encrypted(value):
        return encrypt_value(value)

    token = value[len(ENCRYPTED_PREFIX):].encode("utf-8")
    try:
        rotated = get_fernet().rotate(token).decode("utf-8")
    except InvalidToken as exc:
        raise DecryptionError(
            "Failed to rotate stored OpenRouter API key. Verify FIELD_ENCRYPTION_KEYS includes the old key."
        ) from exc
    return f"{ENCRYPTED_PREFIX}{rotated}"


def mask_api_key(value: Optional[str]) -> str:
    """Return a non-sensitive masked preview of an API key."""
    if not value:
        return ""
    cleaned = value.strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 16:
        return "****"
    return f"{cleaned[:9]}...{cleaned[-4:]}"
