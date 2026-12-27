import io

from cryptography.fernet import Fernet
from django.contrib.admin.sites import AdminSite
from django.contrib.auth import get_user_model
from django.core.exceptions import ImproperlyConfigured
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import connection
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework import status
from rest_framework.test import APIRequestFactory, force_authenticate

from ats_app.admin import UserProfileAdmin
from ats_app.authentication import profile_view
from ats_app.models import UserProfile
from ats_app.serializers import UserProfileSerializer
from ats_app.services import encryption

User = get_user_model()

KEY_1 = Fernet.generate_key().decode("utf-8")
KEY_2 = Fernet.generate_key().decode("utf-8")
SAMPLE_KEY = "sk-or-v1-1234567890abcdef1234567890abcdef1234567890abcdef"


@override_settings(DEBUG=False, FIELD_ENCRYPTION_KEYS=[KEY_1])
class EncryptionHelperTests(SimpleTestCase):
    def test_encrypt_decrypt_round_trip_and_prefix(self):
        ciphertext = encryption.encrypt_value(SAMPLE_KEY)
        self.assertTrue(encryption.is_encrypted(ciphertext))
        self.assertTrue(ciphertext.startswith(encryption.ENCRYPTED_PREFIX))
        self.assertNotIn("sk-or-", ciphertext)
        self.assertEqual(encryption.decrypt_value(ciphertext), SAMPLE_KEY)

    def test_randomized_ciphertext_and_idempotency(self):
        c1 = encryption.encrypt_value(SAMPLE_KEY)
        c2 = encryption.encrypt_value(SAMPLE_KEY)
        self.assertNotEqual(c1, c2)
        self.assertEqual(encryption.encrypt_value(c1), c1)

    def test_empty_and_none_values(self):
        self.assertIsNone(encryption.encrypt_value(None))
        self.assertEqual(encryption.encrypt_value(""), "")
        self.assertIsNone(encryption.decrypt_value(None))
        self.assertEqual(encryption.decrypt_value(""), "")

    @override_settings(DEBUG=False, FIELD_ENCRYPTION_KEYS=[])
    def test_missing_key_fails_closed_when_debug_false(self):
        with self.assertRaises(ImproperlyConfigured):
            encryption.encrypt_value(SAMPLE_KEY)

    @override_settings(DEBUG=False, FIELD_ENCRYPTION_KEYS=["not-a-valid-fernet-key"])
    def test_invalid_key_raises_improperly_configured(self):
        with self.assertRaises(ImproperlyConfigured):
            encryption.get_fernet()

    @override_settings(DEBUG=True, FIELD_ENCRYPTION_KEYS=[])
    def test_dev_fallback_only_when_debug_true(self):
        encryption._dev_fallback_warned = False
        ciphertext = encryption.encrypt_value(SAMPLE_KEY)
        self.assertTrue(encryption.is_encrypted(ciphertext))
        self.assertEqual(encryption.decrypt_value(ciphertext), SAMPLE_KEY)

    def test_wrong_key_and_tampered_ciphertext_raise_decryption_error(self):
        ciphertext = encryption.encrypt_value(SAMPLE_KEY)
        tampered = ciphertext[:-2] + ("AA" if ciphertext[-2:] != "AA" else "BB")
        with self.assertRaises(encryption.DecryptionError) as ctx:
            encryption.decrypt_value(tampered)
        self.assertNotIn(SAMPLE_KEY, str(ctx.exception))

        with override_settings(FIELD_ENCRYPTION_KEYS=[KEY_2]):
            with self.assertRaises(encryption.DecryptionError) as ctx2:
                encryption.decrypt_value(ciphertext)
            self.assertNotIn(SAMPLE_KEY, str(ctx2.exception))

    def test_decrypt_and_rotate_reject_unencrypted_values(self):
        with self.assertRaises(encryption.DecryptionError):
            encryption.decrypt_value(SAMPLE_KEY)
        with self.assertRaises(encryption.DecryptionError):
            encryption.rotate_value(SAMPLE_KEY)

    def test_key_rotation_with_multifernet(self):
        encrypted_old = encryption.encrypt_value(SAMPLE_KEY)
        with override_settings(FIELD_ENCRYPTION_KEYS=[KEY_2, KEY_1]):
            self.assertEqual(encryption.decrypt_value(encrypted_old), SAMPLE_KEY)
            rotated = encryption.rotate_value(encrypted_old)
        with override_settings(FIELD_ENCRYPTION_KEYS=[KEY_2]):
            self.assertEqual(encryption.decrypt_value(rotated), SAMPLE_KEY)

    def test_mask_api_key(self):
        self.assertEqual(encryption.mask_api_key(""), "")
        self.assertEqual(encryption.mask_api_key(None), "")
        self.assertEqual(encryption.mask_api_key("sk-or-short"), "****")
        self.assertEqual(encryption.mask_api_key(SAMPLE_KEY), "sk-or-v1-...cdef")


@override_settings(DEBUG=False, FIELD_ENCRYPTION_KEYS=[KEY_1])
class UserProfileEncryptionTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="alice", password="strong-password-123")

    def _raw_db_key(self, profile_id):
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT openrouter_api_key FROM ats_app_userprofile WHERE id = %s",
                [profile_id],
            )
            return cursor.fetchone()[0]

    def _set_raw_db_key(self, profile_id, raw_value):
        with connection.cursor() as cursor:
            cursor.execute(
                "UPDATE ats_app_userprofile SET openrouter_api_key = %s WHERE id = %s",
                [raw_value, profile_id],
            )

    def test_model_encrypts_at_rest_and_decrypts_on_read(self):
        profile = UserProfile.objects.create(user=self.user, openrouter_api_key=SAMPLE_KEY)
        raw = self._raw_db_key(profile.id)
        self.assertTrue(encryption.is_encrypted(raw))
        self.assertNotIn("sk-or-", raw)
        self.assertEqual(UserProfile.objects.get(pk=profile.id).openrouter_api_key, SAMPLE_KEY)

    def test_long_api_key_exceeding_500_char_ciphertext_round_trips(self):
        long_key = "sk-or-v1-" + ("a" * 480)
        profile = UserProfile.objects.create(user=self.user, openrouter_api_key=long_key)
        raw = self._raw_db_key(profile.id)
        self.assertGreater(len(raw), 500)
        self.assertEqual(UserProfile.objects.get(pk=profile.id).openrouter_api_key, long_key)

    def test_empty_and_none_stay_unencrypted(self):
        p1 = UserProfile.objects.create(user=self.user, openrouter_api_key="")
        self.assertEqual(self._raw_db_key(p1.id), "")
        u2 = User.objects.create_user(username="bob", password="strong-password-123")
        p2 = UserProfile.objects.create(user=u2, openrouter_api_key=None)
        self.assertIsNone(self._raw_db_key(p2.id))

    def test_queryset_update_encrypts_at_rest(self):
        profile = UserProfile.objects.create(user=self.user)
        UserProfile.objects.filter(pk=profile.id).update(openrouter_api_key=SAMPLE_KEY)
        raw = self._raw_db_key(profile.id)
        self.assertTrue(encryption.is_encrypted(raw))
        self.assertEqual(UserProfile.objects.get(pk=profile.id).openrouter_api_key, SAMPLE_KEY)

    def test_unencrypted_db_value_fails_closed(self):
        profile = UserProfile.objects.create(user=self.user)
        self._set_raw_db_key(profile.id, SAMPLE_KEY)
        with self.assertRaises(encryption.DecryptionError) as ctx:
            UserProfile.objects.get(pk=profile.id)
        self.assertNotIn(SAMPLE_KEY, str(ctx.exception))

    def test_encrypt_api_keys_clear_legacy_resets_plaintext_to_empty(self):
        p_plain = UserProfile.objects.create(user=self.user)
        self._set_raw_db_key(p_plain.id, SAMPLE_KEY)

        u2 = User.objects.create_user(username="bob", password="strong-password-123")
        p_enc = UserProfile.objects.create(user=u2, openrouter_api_key=SAMPLE_KEY)

        # Dry run reports cleared=1 without mutating DB
        out = io.StringIO()
        call_command("encrypt_api_keys", "--clear-legacy", "--dry-run", stdout=out)
        self.assertEqual(self._raw_db_key(p_plain.id), SAMPLE_KEY)
        self.assertIn("cleared=1", out.getvalue())
        self.assertIn("already_encrypted=1", out.getvalue())

        # Real run clears legacy plaintext while preserving encrypted rows
        out = io.StringIO()
        with override_settings(DEBUG=False, FIELD_ENCRYPTION_KEYS=[]):
            call_command("encrypt_api_keys", "--clear-legacy", stdout=out)
        self.assertEqual(self._raw_db_key(p_plain.id), "")
        self.assertIn("cleared=1", out.getvalue())
        self.assertEqual(UserProfile.objects.get(pk=p_plain.id).openrouter_api_key, "")
        self.assertEqual(UserProfile.objects.get(pk=p_enc.id).openrouter_api_key, SAMPLE_KEY)

    def test_encrypt_api_keys_command_dry_run_backfill_and_rotate(self):
        p_plain = UserProfile.objects.create(user=self.user)
        self._set_raw_db_key(p_plain.id, SAMPLE_KEY)

        u2 = User.objects.create_user(username="bob", password="strong-password-123")
        p_enc = UserProfile.objects.create(user=u2, openrouter_api_key=SAMPLE_KEY)

        u3 = User.objects.create_user(username="carol", password="strong-password-123")
        p_empty = UserProfile.objects.create(user=u3, openrouter_api_key="")

        # Dry run must not mutate the database
        out = io.StringIO()
        call_command("encrypt_api_keys", "--dry-run", stdout=out)
        self.assertEqual(self._raw_db_key(p_plain.id), SAMPLE_KEY)
        self.assertIn("encrypted=1", out.getvalue())
        self.assertIn("already_encrypted=1", out.getvalue())
        self.assertIn("empty=1", out.getvalue())
        self.assertNotIn(SAMPLE_KEY, out.getvalue())

        # Backfill encrypts legacy plaintext
        out = io.StringIO()
        call_command("encrypt_api_keys", stdout=out)
        self.assertTrue(encryption.is_encrypted(self._raw_db_key(p_plain.id)))
        self.assertEqual(self._raw_db_key(p_empty.id), "")
        self.assertEqual(UserProfile.objects.get(pk=p_plain.id).openrouter_api_key, SAMPLE_KEY)

        # Rotate with new primary key
        with override_settings(FIELD_ENCRYPTION_KEYS=[KEY_2, KEY_1]):
            out = io.StringIO()
            call_command("encrypt_api_keys", "--rotate", stdout=out)
            self.assertIn("rotated=2", out.getvalue())

        with override_settings(FIELD_ENCRYPTION_KEYS=[KEY_2]):
            self.assertEqual(UserProfile.objects.get(pk=p_plain.id).openrouter_api_key, SAMPLE_KEY)
            self.assertEqual(UserProfile.objects.get(pk=p_enc.id).openrouter_api_key, SAMPLE_KEY)

    def test_encrypt_api_keys_rotate_fails_cleanly_on_undecryptable_row(self):
        profile = UserProfile.objects.create(user=self.user, openrouter_api_key=SAMPLE_KEY)
        with override_settings(FIELD_ENCRYPTION_KEYS=[KEY_2]):
            with self.assertRaises(CommandError):
                call_command("encrypt_api_keys", "--rotate", stdout=io.StringIO())
        # Original row remains decryptable with KEY_1
        self.assertEqual(UserProfile.objects.get(pk=profile.id).openrouter_api_key, SAMPLE_KEY)


@override_settings(DEBUG=False, FIELD_ENCRYPTION_KEYS=[KEY_1])
class UserProfileSerializerAndApiTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="alice", password="strong-password-123")
        self.profile = UserProfile.objects.create(
            user=self.user,
            openrouter_api_key=SAMPLE_KEY,
            preferred_model="openai/gpt-4o-mini",
        )
        self.factory = APIRequestFactory()

    def test_serializer_hides_raw_key_and_exposes_metadata(self):
        data = UserProfileSerializer(self.profile).data
        self.assertNotIn("openrouter_api_key", data)
        self.assertTrue(data["has_api_key"])
        self.assertEqual(data["api_key_masked"], "sk-or-v1-...cdef")
        self.assertEqual(data["preferred_model"], "openai/gpt-4o-mini")

    def test_serializer_validates_format_and_length(self):
        s_bad = UserProfileSerializer(self.profile, data={"openrouter_api_key": "invalid-key"}, partial=True)
        self.assertFalse(s_bad.is_valid())
        self.assertIn("openrouter_api_key", s_bad.errors)

        s_long = UserProfileSerializer(
            self.profile,
            data={"openrouter_api_key": "sk-or-" + ("x" * 500)},
            partial=True,
        )
        self.assertFalse(s_long.is_valid())
        self.assertIn("openrouter_api_key", s_long.errors)

    def test_profile_view_get_put_preserves_and_clears_key(self):
        # GET never returns raw key
        req = self.factory.get("/auth/profile/")
        force_authenticate(req, user=self.user)
        resp = profile_view(req)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertNotIn("openrouter_api_key", resp.data)
        self.assertTrue(resp.data["has_api_key"])
        self.assertEqual(resp.data["api_key_masked"], "sk-or-v1-...cdef")

        # PUT model only preserves existing encrypted key
        req = self.factory.put("/auth/profile/", {"preferred_model": "openai/gpt-4o"}, format="json")
        force_authenticate(req, user=self.user)
        resp = profile_view(req)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertNotIn("openrouter_api_key", resp.data["profile"])
        self.assertTrue(resp.data["profile"]["has_api_key"])
        self.profile.refresh_from_db()
        self.assertEqual(self.profile.openrouter_api_key, SAMPLE_KEY)
        self.assertEqual(self.profile.preferred_model, "openai/gpt-4o")

        # PUT new key rotates encrypted value without echoing raw key
        new_key = "sk-or-v1-fedcba0987654321fedcba0987654321"
        req = self.factory.put("/auth/profile/", {"openrouter_api_key": new_key}, format="json")
        force_authenticate(req, user=self.user)
        resp = profile_view(req)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertNotIn("openrouter_api_key", resp.data["profile"])
        self.assertNotIn(new_key, str(resp.data))
        self.assertEqual(resp.data["profile"]["api_key_masked"], "sk-or-v1-...4321")

        # PUT empty string clears key
        req = self.factory.put("/auth/profile/", {"openrouter_api_key": ""}, format="json")
        force_authenticate(req, user=self.user)
        resp = profile_view(req)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertFalse(resp.data["profile"]["has_api_key"])
        self.assertEqual(resp.data["profile"]["api_key_masked"], "")
        self.profile.refresh_from_db()
        self.assertEqual(self.profile.openrouter_api_key, "")

    def test_admin_excludes_raw_api_key(self):
        model_admin = UserProfileAdmin(UserProfile, AdminSite())
        self.assertIn("openrouter_api_key", model_admin.exclude)
        self.assertIn("has_api_key", model_admin.readonly_fields)
        self.assertTrue(model_admin.has_api_key(self.profile))
