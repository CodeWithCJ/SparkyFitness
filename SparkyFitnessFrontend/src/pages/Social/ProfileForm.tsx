import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SOCIAL_HANDLE_PATTERN,
  type SocialOwnProfile,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useSocialMutation } from '@/hooks/Social/useSocial';
import { socialActions } from '@/hooks/Social/useSocialData';

/** Joining Social, and later editing the same details. */
export const ProfileForm = ({
  profile,
  defaultName = '',
  defaultHandle,
  reportContact,
  onSaved,
}: {
  profile?: SocialOwnProfile;
  defaultName?: string;
  /** The one already used on the Achievements leaderboard. */
  defaultHandle?: string;
  reportContact?: string;
  onSaved?: (saved: SocialOwnProfile) => void;
}) => {
  const { t } = useTranslation();
  const [name, setName] = useState(profile?.display_name ?? defaultName);
  // Follows the reserved handle, which can arrive late, until one is typed.
  const [typedHandle, setHandle] = useState<string | null>(
    profile?.handle ?? null
  );
  const handle =
    typedHandle ??
    defaultHandle ??
    defaultName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 30);
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [openFollow, setOpenFollow] = useState(profile?.open_follow ?? false);
  const [hideNutrition, setHideNutrition] = useState(
    profile?.hide_nutrition ?? false
  );
  const [accepted, setAccepted] = useState(Boolean(profile));
  const save = useSocialMutation<void, SocialOwnProfile>(
    () => {
      const input = {
        handle,
        display_name: name.trim(),
        bio: bio.trim() || null,
        open_follow: openFollow,
        hide_nutrition: hideNutrition,
      };
      return profile
        ? socialActions.updateProfile(input)
        : socialActions.join(input);
    },
    (saved) => onSaved?.(saved)
  );
  const handleValid = SOCIAL_HANDLE_PATTERN.test(handle);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="social-name">
          {t('social.profile.name', 'Display name')}
        </Label>
        <Input
          id="social-name"
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="social-handle">
          {t('social.profile.handle', 'Handle')}
        </Label>
        <Input
          id="social-handle"
          value={handle}
          maxLength={30}
          autoCapitalize="none"
          onChange={(event) => setHandle(event.target.value.toLowerCase())}
        />
        <p className="text-xs text-muted-foreground">
          {t(
            'social.profile.handleHint',
            '3 to 30 letters, numbers or underscores.'
          )}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="social-bio">{t('social.profile.bio', 'Bio')}</Label>
        <Textarea
          id="social-bio"
          value={bio}
          maxLength={300}
          onChange={(event) => setBio(event.target.value)}
        />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={openFollow}
          onCheckedChange={(checked) => setOpenFollow(checked === true)}
        />
        {t(
          'social.profile.openFollow',
          'Let people follow me without asking first'
        )}
      </label>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={hideNutrition}
          onCheckedChange={(checked) => setHideNutrition(checked === true)}
        />
        {t(
          'social.profile.hideNutrition',
          "Hide calories and macros in other people's posts"
        )}
      </label>
      {!profile && (
        <div className="space-y-2 rounded-xl border bg-muted/30 p-4 text-sm">
          <p className="font-medium">
            {t('social.rules.title', 'Community rules')}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>
              {t('social.rules.respect', 'Be kind. No harassment or hate.')}
            </li>
            <li>
              {t(
                'social.rules.content',
                'No sexual, violent or illegal content, and no spam.'
              )}
            </li>
            <li>
              {t(
                'social.rules.health',
                'Do not promote unsafe dieting or self-harm.'
              )}
            </li>
            <li>
              {t(
                'social.rules.privacy',
                'Only post pictures of people who agreed to it.'
              )}
            </li>
          </ul>
          {reportContact && (
            <p className="text-muted-foreground">
              {t('social.rules.contact', 'Contact for reports: {{contact}}', {
                contact: reportContact,
              })}
            </p>
          )}
          <label className="flex items-start gap-2 font-medium">
            <Checkbox
              checked={accepted}
              onCheckedChange={(checked) => setAccepted(checked === true)}
              aria-label={t('social.rules.accept', 'I accept these rules')}
            />
            {t('social.rules.accept', 'I accept these rules')}
          </label>
        </div>
      )}
      <Button
        type="submit"
        disabled={!accepted || !name.trim() || !handleValid || save.isPending}
      >
        {profile
          ? t('common.save', 'Save')
          : t('social.join.button', 'Join Social')}
      </Button>
    </form>
  );
};
