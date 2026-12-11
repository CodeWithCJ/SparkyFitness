-- Remove any user-registered or SAML SSO providers created before registration
-- was disabled, along with any linked accounts referencing them.
DELETE FROM account
WHERE provider_id IN (
  SELECT provider_id
  FROM sso_provider
  WHERE user_id IS NOT NULL OR saml_config IS NOT NULL
);

DELETE FROM sso_provider
WHERE user_id IS NOT NULL OR saml_config IS NOT NULL;
