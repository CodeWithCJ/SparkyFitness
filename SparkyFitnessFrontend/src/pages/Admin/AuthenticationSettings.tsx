import type React from 'react';
import { useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Info, Clipboard } from 'lucide-react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { toast } from '@/hooks/use-toast';
import { MFA_REQUIRED_FOR_ADMIN_CODE } from '@workspace/shared';
import { getErrorMessage } from '@/utils/api';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { useSettings, useUpdateSettings } from '@/hooks/Admin/useSettings';
import { GlobalSettings } from '@/types/admin';

const CopyableEnvVar: React.FC<{ value: string }> = ({ value }) => {
  const { t } = useTranslation();
  return (
    <code className="font-mono bg-gray-200 dark:bg-gray-700 p-1 rounded flex items-center">
      {value}
      <Button
        variant="ghost"
        size="icon"
        className="ml-2 h-5 w-5"
        onClick={() => {
          navigator.clipboard.writeText(value);
          toast({
            title: t('copied', 'Copied!'),
            description: t(
              'admin.authenticationSettings.loginManagement.envVarCopied',
              'Environment variable copied to clipboard.'
            ),
          });
        }}
      >
        <Clipboard className="h-4 w-4" />
      </Button>
    </code>
  );
};

const AuthenticationSettings: React.FC = () => {
  const { t } = useTranslation();
  const { data: settings, isLoading: loading } = useSettings();

  const { mutate: updateSettings } = useUpdateSettings();
  const mcpRedirectUrisRef = useRef<HTMLTextAreaElement>(null);

  const handleSwitchChange = (id: keyof GlobalSettings, checked: boolean) => {
    if (!settings) return;

    const newSettings = { ...settings, [id]: checked };
    const isVersionCheck = id === 'enable_version_check';

    updateSettings(newSettings, {
      onSuccess: () => {
        toast({
          title: t(
            'admin.authenticationSettings.settingsSaved',
            'Settings Saved'
          ),
          description: isVersionCheck
            ? t(
                'admin.authenticationSettings.versionCheckUpdated',
                'Release check setting updated successfully.'
              )
            : t(
                'admin.authenticationSettings.loginSettingUpdated',
                'Login setting updated successfully.'
              ),
        });
      },
      onError: (error) => {
        // The server says why it will not turn "Enforce MFA" on yet (the admin
        // has no second factor of their own), which a generic line would hide.
        const reason =
          (error as { code?: unknown } | null)?.code ===
          MFA_REQUIRED_FOR_ADMIN_CODE
            ? getErrorMessage(error)
            : null;
        toast({
          title: t('admin.authenticationSettings.error', 'Error'),
          description:
            reason ??
            (isVersionCheck
              ? t(
                  'admin.authenticationSettings.failedToSaveVersionCheck',
                  'Failed to save the release check setting.'
                )
              : t(
                  'admin.authenticationSettings.failedToSaveLoginSettings',
                  'Failed to save login settings.'
                )),
          variant: 'destructive',
        });
      },
    });
  };

  const saveMcpRedirectUris = () => {
    if (!settings) return;
    const redirectUris = (mcpRedirectUrisRef.current?.value ?? '')
      .split(/\r?\n/)
      .map((uri) => uri.trim())
      .filter(Boolean);
    updateSettings(
      { ...settings, mcp_oauth_allowed_redirect_uris: redirectUris },
      {
        onSuccess: () => {
          toast({
            title: t(
              'admin.authenticationSettings.settingsSaved',
              'Settings Saved'
            ),
            description: t(
              'admin.authenticationSettings.mcpOAuthRedirectsUpdated',
              'OAuth redirect allowlist updated successfully.'
            ),
          });
        },
        onError: () => {
          toast({
            title: t('admin.authenticationSettings.error', 'Error'),
            description: t(
              'admin.authenticationSettings.mcpOAuthRedirectsFailed',
              'Failed to save the OAuth redirect allowlist.'
            ),
            variant: 'destructive',
          });
        },
      }
    );
  };

  if (loading) {
    return (
      <div>
        {t(
          'admin.authenticationSettings.loadingSettings',
          'Loading settings...'
        )}
      </div>
    );
  }

  return (
    <Accordion
      type="multiple"
      defaultValue={[]}
      className="w-full mx-auto space-y-6"
    >
      <AccordionItem value="login-management" className="border rounded-lg">
        <AccordionTrigger
          className="flex items-center gap-2 p-4 hover:no-underline"
          description={t(
            'admin.authenticationSettings.loginManagement.description',
            'Enable or disable different methods for users to log in.'
          )}
        >
          <Info className="h-5 w-5" />
          {t(
            'admin.authenticationSettings.loginManagement.title',
            'Login Management'
          )}
        </AccordionTrigger>
        <AccordionContent className="p-4 pt-0 space-y-4">
          {settings && (
            <>
              <div className="flex items-center justify-between p-4 border rounded-md">
                <div className="flex flex-col">
                  <Label
                    htmlFor="enable_email_password_login"
                    className="font-medium"
                  >
                    {t(
                      'admin.authenticationSettings.loginManagement.enableEmailPasswordLogin',
                      'Enable Email & Password Login'
                    )}
                  </Label>
                  {settings.is_email_login_env_configured && (
                    <Badge
                      variant="outline"
                      className="mt-1 w-fit bg-blue-50 text-blue-700 border-blue-200"
                    >
                      {t('admin.oidcSettings.envConfigured', 'Managed by Env')}
                    </Badge>
                  )}
                </div>
                <Switch
                  id="enable_email_password_login"
                  checked={settings.enable_email_password_login}
                  onCheckedChange={(checked) =>
                    handleSwitchChange('enable_email_password_login', checked)
                  }
                  disabled={settings.is_email_login_env_configured}
                />
              </div>
              <div className="flex items-center justify-between p-4 border rounded-md">
                <div className="flex flex-col">
                  <Label htmlFor="enable_passkey_login" className="font-medium">
                    {t(
                      'admin.authenticationSettings.loginManagement.enablePasskeyLogin',
                      'Enable Passkey Login'
                    )}
                  </Label>
                  {settings.is_passkey_login_env_configured && (
                    <Badge
                      variant="outline"
                      className="mt-1 w-fit bg-blue-50 text-blue-700 border-blue-200"
                    >
                      {t('admin.oidcSettings.envConfigured', 'Managed by Env')}
                    </Badge>
                  )}
                </div>
                <Switch
                  id="enable_passkey_login"
                  checked={settings.enable_passkey_login ?? true}
                  onCheckedChange={(checked) =>
                    handleSwitchChange('enable_passkey_login', checked)
                  }
                  disabled={settings.is_passkey_login_env_configured}
                />
              </div>
              <div className="flex items-center justify-between p-4 border rounded-md">
                <div className="flex flex-col">
                  <Label
                    htmlFor="enable_magic_link_login"
                    className="font-medium"
                  >
                    {t(
                      'admin.authenticationSettings.loginManagement.enableMagicLinkLogin',
                      'Enable Magic Link Login'
                    )}
                  </Label>
                  {settings.is_magic_link_login_env_configured && (
                    <Badge
                      variant="outline"
                      className="mt-1 w-fit bg-blue-50 text-blue-700 border-blue-200"
                    >
                      {t('admin.oidcSettings.envConfigured', 'Managed by Env')}
                    </Badge>
                  )}
                </div>
                <Switch
                  id="enable_magic_link_login"
                  checked={settings.enable_magic_link_login ?? true}
                  onCheckedChange={(checked) =>
                    handleSwitchChange('enable_magic_link_login', checked)
                  }
                  disabled={settings.is_magic_link_login_env_configured}
                />
              </div>
              <div className="flex items-center justify-between p-4 border rounded-md">
                <div className="flex flex-col">
                  <Label htmlFor="is_oidc_active" className="font-medium">
                    {t(
                      'admin.authenticationSettings.loginManagement.enableOidcLoginGlobal',
                      'Enable OIDC Login (Global)'
                    )}
                  </Label>
                  {settings.is_oidc_active_env_configured && (
                    <Badge
                      variant="outline"
                      className="mt-1 w-fit bg-blue-50 text-blue-700 border-blue-200"
                    >
                      {t('admin.oidcSettings.envConfigured', 'Managed by Env')}
                    </Badge>
                  )}
                </div>
                <Switch
                  id="is_oidc_active"
                  checked={settings.is_oidc_active}
                  onCheckedChange={(checked) =>
                    handleSwitchChange('is_oidc_active', checked)
                  }
                  disabled={settings.is_oidc_active_env_configured}
                />
              </div>
              <div className="flex items-center justify-between p-4 border rounded-md">
                <Label htmlFor="is_mfa_mandatory" className="font-medium">
                  {t(
                    'admin.authenticationSettings.loginManagement.enforceMfaForAllUsers',
                    'Enforce MFA for all users'
                  )}
                </Label>
                <Switch
                  id="is_mfa_mandatory"
                  checked={settings.is_mfa_mandatory}
                  onCheckedChange={(checked) =>
                    handleSwitchChange('is_mfa_mandatory', checked)
                  }
                />
              </div>
              <div className="flex items-center justify-between p-4 border rounded-md">
                <div className="flex flex-col">
                  <Label htmlFor="public_api_docs" className="font-medium">
                    {t(
                      'admin.authenticationSettings.publicApiDocs',
                      'Public API Documentation'
                    )}
                  </Label>
                  <span className="text-sm text-muted-foreground mt-1">
                    {t(
                      'admin.authenticationSettings.publicApiDocsDescription',
                      'Allow Swagger API docs (/api/api-docs) to be accessed without requiring user authentication.'
                    )}
                  </span>
                </div>
                <Switch
                  id="public_api_docs"
                  checked={settings.public_api_docs === true}
                  onCheckedChange={(checked) =>
                    handleSwitchChange('public_api_docs', checked)
                  }
                />
              </div>
              <div className="p-4 border rounded-md space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex flex-col">
                    <Label htmlFor="mcp_oauth_enabled" className="font-medium">
                      {t(
                        'admin.authenticationSettings.mcpOAuth',
                        'Remote MCP OAuth'
                      )}
                    </Label>
                    <span className="text-sm text-muted-foreground mt-1">
                      {t(
                        'admin.authenticationSettings.mcpOAuthDescription',
                        'Allow remote MCP clients such as Claude to connect through OAuth 2.1. Existing API keys continue to work.'
                      )}
                    </span>
                    <span className="text-sm text-amber-700 dark:text-amber-400 mt-2">
                      {t(
                        'admin.authenticationSettings.mcpOAuthAccessWarning',
                        'Approving an application gives it full MCP access, including tools that can write or delete data. Only approve applications you trust.'
                      )}
                    </span>
                    {settings.mcp_oauth_available === false && (
                      <span className="text-sm text-destructive mt-2">
                        {settings.mcp_oauth_unavailable_reason ||
                          t(
                            'admin.authenticationSettings.mcpOAuthHttpsRequired',
                            'Remote MCP OAuth requires public HTTPS. Plain HTTP is supported only for loopback development.'
                          )}
                      </span>
                    )}
                  </div>
                  <Switch
                    id="mcp_oauth_enabled"
                    checked={settings.mcp_oauth_enabled === true}
                    onCheckedChange={(checked) =>
                      handleSwitchChange('mcp_oauth_enabled', checked)
                    }
                    disabled={settings.mcp_oauth_available === false}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mcp_oauth_allowed_redirect_uris">
                    {t(
                      'admin.authenticationSettings.mcpOAuthRedirectAllowlist',
                      'Allowed OAuth redirect URIs'
                    )}
                  </Label>
                  <Textarea
                    id="mcp_oauth_allowed_redirect_uris"
                    ref={mcpRedirectUrisRef}
                    defaultValue={settings.mcp_oauth_allowed_redirect_uris?.join(
                      '\n'
                    )}
                    rows={6}
                    placeholder="https://claude.ai/api/mcp/auth_callback"
                  />
                  <p className="text-sm text-muted-foreground">
                    {t(
                      'admin.authenticationSettings.mcpOAuthRedirectAllowlistDescription',
                      'Enter one exact URI or pattern per line. Use http://localhost:*, http://127.0.0.1:*, or http://[::1]:* to allow desktop clients on any local callback port. An HTTPS URI ending in /* allows any path below it on that host, as Gemini needs (https://oauth-redirect.googleusercontent.com/r/*).'
                    )}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={saveMcpRedirectUris}
                  >
                    {t(
                      'admin.authenticationSettings.saveMcpOAuthRedirects',
                      'Save OAuth redirect allowlist'
                    )}
                  </Button>
                </div>
              </div>
              <div className="flex items-center justify-between p-4 border rounded-md">
                <div className="flex flex-col">
                  <Label htmlFor="dev_tools_enabled" className="font-medium">
                    {t(
                      'admin.authenticationSettings.devTools',
                      'Developer Diagnostic Tools'
                    )}
                  </Label>
                  <span className="text-sm text-muted-foreground mt-1">
                    {t(
                      'admin.authenticationSettings.devToolsDescription',
                      'Enable MCP and diagnostic database inspection tools for admins.'
                    )}
                  </span>
                </div>
                <Switch
                  id="dev_tools_enabled"
                  checked={settings.dev_tools_enabled === true}
                  onCheckedChange={(checked) =>
                    handleSwitchChange('dev_tools_enabled', checked)
                  }
                />
              </div>
              <div className="flex items-center justify-between p-4 border rounded-md">
                <div className="flex flex-col">
                  <Label htmlFor="enable_version_check" className="font-medium">
                    {t(
                      'admin.authenticationSettings.versionCheck',
                      'Check for New Releases'
                    )}
                  </Label>
                  <span className="text-sm text-muted-foreground mt-1">
                    {t(
                      'admin.authenticationSettings.versionCheckDescription',
                      'Ask GitHub (api.github.com) for the latest release and tell users when a newer version is available. Turn this off if updates are managed outside the app or the server should not contact GitHub.'
                    )}
                  </span>
                </div>
                <Switch
                  id="enable_version_check"
                  checked={settings.enable_version_check ?? true}
                  onCheckedChange={(checked) =>
                    handleSwitchChange('enable_version_check', checked)
                  }
                />
              </div>
            </>
          )}
          <div className="flex items-start p-4 mt-2 text-sm text-muted-foreground bg-secondary/20 border border-secondary/40 rounded-lg">
            <Info className="h-5 w-5 mr-3 mt-1 flex-shrink-0" />
            <div>
              <Trans
                i18nKey="admin.authenticationSettings.loginManagement.emergencyFailSafeIfYou"
                defaults={
                  '<strong>Emergency Fail-Safe:</strong> If you are ever locked out of your account, you can force email/password login to be enabled by setting the following environment variable on your server and restarting it:'
                }
                components={{ strong: <strong /> }}
              />
              <CopyableEnvVar value="SPARKY_FITNESS_FORCE_EMAIL_LOGIN=true" />
              <p className="mt-2">
                {t(
                  'admin.authenticationSettings.loginManagement.emergencyFailSafePasskeyDescription',
                  'If passkey login was turned off and you can no longer sign in, force it back on with:'
                )}
              </p>
              <CopyableEnvVar value="SPARKY_FITNESS_FORCE_PASSKEY_LOGIN=true" />
              <p className="mt-2">
                {t(
                  'admin.authenticationSettings.loginManagement.emergencyFailSafeMagicLinkDescription',
                  'If magic link login was turned off and you can no longer sign in, force it back on with:'
                )}
              </p>
              <CopyableEnvVar value="SPARKY_FITNESS_FORCE_MAGIC_LINK_LOGIN=true" />
            </div>
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};

export default AuthenticationSettings;
