import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { getProfile, updateProfile, type UserProfileResponse } from '../api';

type ProfileState = Omit<UserProfileResponse, 'id'>;

const DEFAULT_MODEL = 'openai/gpt-4o-mini';

const OPENROUTER_MODELS = [
  'openai/gpt-4o',
  'openai/gpt-4o-mini',
  'openai/gpt-4-turbo',
  'anthropic/claude-3-opus',
  'anthropic/claude-3-sonnet',
  'anthropic/claude-3-haiku',
  'google/gemini-pro-1.5',
  'meta-llama/llama-3.1-70b-instruct',
  'meta-llama/llama-3.1-405b-instruct',
];

const extractApiError = (error: unknown, fallback: string): string => {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as Record<string, unknown> | undefined;
    if (data) {
      const keyErr = data.openrouter_api_key;
      if (Array.isArray(keyErr) && typeof keyErr[0] === 'string') return keyErr[0];
      if (typeof keyErr === 'string') return keyErr;
      const modelErr = data.preferred_model;
      if (Array.isArray(modelErr) && typeof modelErr[0] === 'string') return modelErr[0];
      if (typeof data.error === 'string') return data.error;
      if (typeof data.detail === 'string') return data.detail;
    }
  }
  return fallback;
};

const ProfilePage: React.FC = () => {
  const navigate = useNavigate();
  const { user, isAuthenticated, loading: authLoading } = useAuth();
  const [profileData, setProfileData] = useState<ProfileState>({
    has_api_key: false,
    api_key_masked: '',
    preferred_model: DEFAULT_MODEL,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [newApiKey, setNewApiKey] = useState('');
  const [showNewApiKey, setShowNewApiKey] = useState(false);
  const [savingApiKey, setSavingApiKey] = useState(false);
  const [apiKeyMessage, setApiKeyMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [showRemoveKeyModal, setShowRemoveKeyModal] = useState(false);
  const [removingApiKey, setRemovingApiKey] = useState(false);
  const [removeKeyError, setRemoveKeyError] = useState<string | null>(null);

  const applyProfile = useCallback((profile: UserProfileResponse) => {
    setProfileData({
      has_api_key: Boolean(profile.has_api_key),
      api_key_masked: profile.api_key_masked || '',
      preferred_model: profile.preferred_model || DEFAULT_MODEL,
    });
  }, []);

  const fetchProfile = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getProfile();
      applyProfile(data);
    } catch (error) {
      setLoadError(extractApiError(error, 'Failed to load profile data. Please try again.'));
    } finally {
      setLoading(false);
    }
  }, [applyProfile]);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      navigate('/login');
    }
  }, [isAuthenticated, authLoading, navigate]);

  useEffect(() => {
    if (isAuthenticated) {
      void fetchProfile();
    }
  }, [isAuthenticated, fetchProfile]);

  const handleCloseApiKeyModal = useCallback(() => {
    if (savingApiKey) return;
    setShowApiKeyModal(false);
    setNewApiKey('');
    setShowNewApiKey(false);
    setApiKeyMessage(null);
  }, [savingApiKey]);

  const handleCloseRemoveKeyModal = useCallback(() => {
    if (removingApiKey) return;
    setShowRemoveKeyModal(false);
    setRemoveKeyError(null);
  }, [removingApiKey]);

  useEffect(() => {
    if (!showApiKeyModal && !showRemoveKeyModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (showApiKeyModal) handleCloseApiKeyModal();
      if (showRemoveKeyModal) handleCloseRemoveKeyModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showApiKeyModal, showRemoveKeyModal, handleCloseApiKeyModal, handleCloseRemoveKeyModal]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setMessage(null);

    try {
      const response = await updateProfile({ preferred_model: profileData.preferred_model });
      applyProfile(response.profile);
      setMessage({ type: 'success', text: 'Profile updated successfully!' });
    } catch (error) {
      setMessage({ type: 'error', text: extractApiError(error, 'Failed to update profile') });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingApiKey) return;

    const trimmedKey = newApiKey.trim();
    if (!trimmedKey) {
      setApiKeyMessage({ type: 'error', text: 'API key cannot be empty.' });
      return;
    }
    if (!trimmedKey.startsWith('sk-or-')) {
      setApiKeyMessage({
        type: 'error',
        text: "Invalid OpenRouter API key format. API keys should start with 'sk-or-'.",
      });
      return;
    }
    if (trimmedKey.length > 500) {
      setApiKeyMessage({ type: 'error', text: 'API key must be at most 500 characters.' });
      return;
    }

    setSavingApiKey(true);
    setApiKeyMessage(null);

    try {
      const response = await updateProfile({ openrouter_api_key: trimmedKey });
      applyProfile(response.profile);
      setNewApiKey('');
      setShowNewApiKey(false);
      setShowApiKeyModal(false);
      setMessage({ type: 'success', text: 'API key updated successfully!' });
    } catch (error) {
      setApiKeyMessage({ type: 'error', text: extractApiError(error, 'Failed to update API key') });
    } finally {
      setSavingApiKey(false);
    }
  };

  const handleOpenApiKeyModal = () => {
    setNewApiKey('');
    setShowNewApiKey(false);
    setApiKeyMessage(null);
    setShowApiKeyModal(true);
  };

  const handleOpenRemoveKeyModal = () => {
    setRemoveKeyError(null);
    setShowRemoveKeyModal(true);
  };

  const handleRemoveApiKey = async () => {
    if (removingApiKey) return;
    setRemovingApiKey(true);
    setRemoveKeyError(null);

    try {
      const response = await updateProfile({ openrouter_api_key: '' });
      applyProfile(response.profile);
      setShowRemoveKeyModal(false);
      setMessage({ type: 'success', text: 'API key removed successfully.' });
    } catch (error) {
      setRemoveKeyError(extractApiError(error, 'Failed to remove API key'));
    } finally {
      setRemovingApiKey(false);
    }
  };

  if (loading) {
    return (
      <div className="loading-container animate-fade-in">
        <div className="loading-spinner"></div>
        <div className="loading-text">Loading profile...</div>
      </div>
    );
  }

  return (
    <div className="main-content animate-fade-in">
      <div className="process-header">
        <h2>👤 User Profile</h2>
        <div className="job-meta">
          Manage your account settings and API preferences
        </div>
      </div>

      {loadError ? (
        <div className="profile-form profile-load-error" role="alert">
          <div className="error">{loadError}</div>
          <button type="button" onClick={() => void fetchProfile()} className="btn-primary">
            Retry
          </button>
        </div>
      ) : (
        <>
          {message && (
            <div className={message.type} role={message.type === 'error' ? 'alert' : 'status'}>
              {message.text}
            </div>
          )}

          <form onSubmit={handleSubmit} className="profile-form">
            <div className="form-group">
              <label htmlFor="username">Username</label>
              <div className="input-wrapper input-wrapper-disabled">
                <span className="input-icon" aria-hidden="true">👤</span>
                <input
                  id="username"
                  type="text"
                  value={user?.username || ''}
                  disabled
                  className="form-input disabled-field"
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="email">Email</label>
              <div className="input-wrapper input-wrapper-disabled">
                <span className="input-icon" aria-hidden="true">📧</span>
                <input
                  id="email"
                  type="email"
                  value={user?.email || ''}
                  disabled
                  className="form-input disabled-field"
                />
              </div>
            </div>

            <div className="form-group">
              <div className="api-key-label-row">
                <label htmlFor="api_key_preview">
                  OpenRouter API Key
                  <span className="label-hint">(Encrypted &amp; write-only)</span>
                </label>
                <span
                  className={`api-key-status-badge ${
                    profileData.has_api_key ? 'api-key-status-set' : 'api-key-status-missing'
                  }`}
                >
                  {profileData.has_api_key ? '✓ Configured' : 'Not configured'}
                </span>
              </div>

              <div className="input-wrapper input-wrapper-readonly">
                <span className="input-icon" aria-hidden="true">🔑</span>
                <input
                  id="api_key_preview"
                  type="text"
                  dir="ltr"
                  value={profileData.has_api_key ? profileData.api_key_masked || 'Configured (masked)' : ''}
                  placeholder="No API key configured"
                  readOnly
                  aria-readonly="true"
                  aria-describedby="api-key-help"
                  className="form-input disabled-field api-key-masked-input"
                />
              </div>

              <div id="api-key-help" className="field-help">
                Keys are encrypted at rest and never shown in full. Get your API key from{' '}
                <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">
                  OpenRouter
                </a>
                {!profileData.has_api_key && (
                  <span className="field-warning" role="alert">
                    ⚠️ API Key is required to use the system
                  </span>
                )}
              </div>

              <div className="api-key-actions">
                <button
                  type="button"
                  onClick={handleOpenApiKeyModal}
                  className="btn-secondary"
                >
                  🔑 {profileData.has_api_key ? 'Update API Key' : 'Add API Key'}
                </button>
                {profileData.has_api_key && (
                  <button
                    type="button"
                    onClick={handleOpenRemoveKeyModal}
                    className="btn-danger-outline"
                  >
                    Remove API Key
                  </button>
                )}
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="preferred_model">
                Preferred Model
                <span className="label-hint">(For OpenRouter API)</span>
              </label>
              <input
                id="preferred_model"
                type="text"
                dir="ltr"
                list="model-suggestions"
                value={profileData.preferred_model}
                onChange={(e) => setProfileData({ ...profileData, preferred_model: e.target.value })}
                placeholder="e.g., openai/gpt-4o-mini"
              />
              <datalist id="model-suggestions">
                {OPENROUTER_MODELS.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </datalist>
              <div className="field-help">
                Type a model name or select from suggestions. Supports any OpenRouter-compatible model.
              </div>
            </div>

            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </form>
        </>
      )}

      {showApiKeyModal && (
        <div
          className="modal-overlay profile-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCloseApiKeyModal();
          }}
        >
          <div
            className="modal-content profile-modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="update-api-key-title"
          >
            <div className="modal-header">
              <h3 id="update-api-key-title">
                🔑 {profileData.has_api_key ? 'Update OpenRouter API Key' : 'Add OpenRouter API Key'}
              </h3>
              <button
                type="button"
                className="modal-close"
                onClick={handleCloseApiKeyModal}
                disabled={savingApiKey}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleUpdateApiKey}>
              <div className="modal-body">
                {apiKeyMessage && (
                  <div
                    className={apiKeyMessage.type}
                    role={apiKeyMessage.type === 'error' ? 'alert' : 'status'}
                  >
                    {apiKeyMessage.text}
                  </div>
                )}
                <div className="form-group">
                  <label htmlFor="new_api_key">
                    New API Key <span className="required-marker">*</span>
                  </label>
                  <div className="password-input-wrapper">
                    <span className="input-icon" aria-hidden="true">🔑</span>
                    <input
                      id="new_api_key"
                      type={showNewApiKey ? 'text' : 'password'}
                      dir="ltr"
                      value={newApiKey}
                      onChange={(e) => setNewApiKey(e.target.value)}
                      placeholder="sk-or-v1-..."
                      className="form-input"
                      autoComplete="off"
                      spellCheck={false}
                      autoFocus
                      required
                    />
                    <button
                      type="button"
                      className="password-toggle"
                      onClick={() => setShowNewApiKey((prev) => !prev)}
                      aria-label={showNewApiKey ? 'Hide API key' : 'Show API key'}
                      aria-pressed={showNewApiKey}
                    >
                      {showNewApiKey ? '🙈' : '👁️'}
                    </button>
                  </div>
                  <div className="field-help">
                    Must start with <span dir="ltr" className="inline-code">sk-or-</span> (max 500 characters).
                    Get your key from{' '}
                    <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">
                      OpenRouter
                    </a>
                    .
                  </div>
                </div>
              </div>
              <div className="modal-footer profile-modal-footer">
                <button
                  type="button"
                  onClick={handleCloseApiKeyModal}
                  className="btn-secondary"
                  disabled={savingApiKey}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={savingApiKey || !newApiKey.trim()}
                >
                  {savingApiKey ? 'Saving...' : 'Save API Key'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showRemoveKeyModal && (
        <div
          className="modal-overlay profile-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCloseRemoveKeyModal();
          }}
        >
          <div
            className="modal-content profile-modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-api-key-title"
          >
            <div className="modal-header">
              <h3 id="remove-api-key-title">Remove OpenRouter API Key</h3>
              <button
                type="button"
                className="modal-close"
                onClick={handleCloseRemoveKeyModal}
                disabled={removingApiKey}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>
            <div className="modal-body">
              {removeKeyError && (
                <div className="error" role="alert">
                  {removeKeyError}
                </div>
              )}
              <p className="confirm-modal-copy">
                Are you sure you want to remove your stored OpenRouter API key? New CV customization runs
                will not work until you save another key.
              </p>
            </div>
            <div className="modal-footer profile-modal-footer">
              <button
                type="button"
                onClick={handleCloseRemoveKeyModal}
                className="btn-secondary"
                disabled={removingApiKey}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRemoveApiKey()}
                className="btn-danger"
                disabled={removingApiKey}
              >
                {removingApiKey ? 'Removing...' : 'Remove Key'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProfilePage;
