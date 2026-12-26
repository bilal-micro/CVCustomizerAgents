"""Custom encrypted Django model fields."""

import logging

from django.db import models

from ats_app.services.encryption import decrypt_value, encrypt_value, is_encrypted

logger = logging.getLogger(__name__)


class EncryptedTextField(models.TextField):
    """TextField that encrypts non-empty values at rest with Fernet/MultiFernet.

    Because Fernet uses a random IV per write, exact-match ORM filters on this
    field will not match stored rows. Empty strings and NULL values are stored
    as-is so boolean presence checks stay accurate.
    """

    description = "Fernet-encrypted text value"

    def from_db_value(self, value, expression, connection):
        if value is None or value == "":
            return value
        if not is_encrypted(value):
            logger.warning(
                "Read unencrypted legacy value from field '%s'; run 'python manage.py encrypt_api_keys'.",
                self.name,
            )
            return value
        return decrypt_value(value)

    def to_python(self, value):
        if value is None:
            return value
        return str(value)

    def get_prep_value(self, value):
        value = super().get_prep_value(value)
        if value is None or value == "":
            return value
        return encrypt_value(value)
