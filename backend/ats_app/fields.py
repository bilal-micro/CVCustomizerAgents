"""Custom encrypted Django model fields."""

from django.db import models

from ats_app.services.encryption import decrypt_value, encrypt_value


class EncryptedTextField(models.TextField):
    """TextField that encrypts non-empty values at rest with Fernet/MultiFernet.

    Strictly fails closed on read: any non-empty stored value must carry the
    versioned ciphertext prefix or DecryptionError is raised. Because Fernet
    uses a random IV per write, exact-match ORM filters will not match rows.
    Empty strings and NULL values are stored as-is so presence checks stay true.
    """

    description = "Fernet-encrypted text value"

    def from_db_value(self, value, expression, connection):
        if value is None or value == "":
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
