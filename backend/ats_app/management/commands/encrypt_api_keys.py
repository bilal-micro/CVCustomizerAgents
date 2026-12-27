"""Management command to encrypt legacy plaintext OpenRouter API keys and rotate ciphertext."""

from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from ats_app.models import UserProfile
from ats_app.services.encryption import (
    DecryptionError,
    encrypt_value,
    get_fernet,
    is_encrypted,
    rotate_value,
)


class Command(BaseCommand):
    help = (
        "Manage UserProfile.openrouter_api_key encryption at rest: encrypt legacy plaintext rows, "
        "clear all legacy plaintext rows (--clear-legacy), or rotate existing ciphertexts (--rotate)."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Report what would be changed without modifying the database.",
        )
        parser.add_argument(
            "--rotate",
            action="store_true",
            help="Also re-encrypt already-encrypted values using the primary key.",
        )
        parser.add_argument(
            "--clear-legacy",
            action="store_true",
            help="Reset all unencrypted legacy openrouter_api_key values to empty string ('').",
        )

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        rotate = options["rotate"]
        clear_legacy = options["clear_legacy"]

        if rotate or not clear_legacy:
            # Fail fast if FIELD_ENCRYPTION_KEYS is invalid or missing in production.
            get_fernet()

        table = connection.ops.quote_name(UserProfile._meta.db_table)
        pk_col = connection.ops.quote_name(UserProfile._meta.pk.column)
        key_col = connection.ops.quote_name(
            UserProfile._meta.get_field("openrouter_api_key").column
        )

        with connection.cursor() as cursor:
            cursor.execute(f"SELECT {pk_col}, {key_col} FROM {table}")
            rows = cursor.fetchall()

        empty_count = 0
        encrypted_count = 0
        cleared_count = 0
        rotated_count = 0
        already_encrypted_count = 0
        failed_pks = []
        updates = []

        for pk, raw_value in rows:
            if raw_value is None or raw_value == "":
                empty_count += 1
                continue

            if not is_encrypted(raw_value):
                if clear_legacy:
                    updates.append(("", pk))
                    cleared_count += 1
                else:
                    updates.append((encrypt_value(raw_value), pk))
                    encrypted_count += 1
            elif rotate:
                try:
                    updates.append((rotate_value(raw_value), pk))
                    rotated_count += 1
                except DecryptionError:
                    failed_pks.append(pk)
            else:
                already_encrypted_count += 1

        if failed_pks:
            raise CommandError(
                f"Failed to decrypt/rotate {len(failed_pks)} UserProfile row(s): pks={failed_pks}. "
                "No database changes were committed."
            )

        if not dry_run and updates:
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.executemany(
                        f"UPDATE {table} SET {key_col} = %s WHERE {pk_col} = %s",
                        updates,
                    )

        mode = "DRY RUN — " if dry_run else ""
        self.stdout.write(
            self.style.SUCCESS(
                f"{mode}Processed {len(rows)} profile(s): "
                f"encrypted={encrypted_count}, cleared={cleared_count}, rotated={rotated_count}, "
                f"already_encrypted={already_encrypted_count}, empty={empty_count}."
            )
        )
