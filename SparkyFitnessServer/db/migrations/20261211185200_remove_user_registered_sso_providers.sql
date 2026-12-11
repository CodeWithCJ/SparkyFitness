-- Remove any user-registered or SAML SSO providers created before registration
-- was disabled, along with any linked accounts and active sessions.
DELETE FROM session
WHERE user_id IN (
  SELECT a.user_id
  FROM account a
  JOIN sso_provider p ON p.provider_id = a.provider_id
  WHERE (p.user_id IS NOT NULL OR p.saml_config IS NOT NULL)
    AND a.provider_id NOT IN (
      'credential',
      'email-otp',
      'magic-link',
      'phone-number',
      'anonymous',
      'siwe'
    )
);

DELETE FROM account
WHERE provider_id IN (
  SELECT provider_id
  FROM sso_provider
  WHERE user_id IS NOT NULL OR saml_config IS NOT NULL
)
AND provider_id NOT IN (
  'credential',
  'email-otp',
  'magic-link',
  'phone-number',
  'anonymous',
  'siwe'
);

DELETE FROM sso_provider
WHERE user_id IS NOT NULL OR saml_config IS NOT NULL;
