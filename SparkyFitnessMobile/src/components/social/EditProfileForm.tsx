import React, { useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { SocialOwnProfile } from '@workspace/shared';
import Button from '../ui/Button';
import { useSocialMutation } from '../../hooks/useSocial';
import * as socialApi from '../../services/api/socialApi';

const INPUT =
  'mt-1 rounded-lg border border-border-subtle bg-background px-3 py-3 text-base text-text-primary';
const LABEL = 'mt-3 text-sm font-medium text-text-primary';

const Choice: React.FC<{
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}> = ({ label, value, onChange }) => (
  <View className="mt-3 min-h-11 flex-row items-center justify-between gap-3">
    <Text className="flex-1 text-sm text-text-primary">{label}</Text>
    <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
  </View>
);

/** The reader's own name, handle, bio and privacy choices. */
const EditProfileForm: React.FC<{
  profile: SocialOwnProfile;
  onSaved: (saved: SocialOwnProfile) => void;
  onCancel: () => void;
}> = ({ profile, onSaved, onCancel }) => {
  const { t } = useTranslation();
  const [name, setName] = useState(profile.display_name);
  const [handle, setHandle] = useState(profile.handle);
  const [bio, setBio] = useState(profile.bio ?? '');
  const [openFollow, setOpenFollow] = useState(profile.open_follow);
  const [hideNutrition, setHideNutrition] = useState(profile.hide_nutrition);
  const save = useSocialMutation(socialApi.updateSocialProfile, onSaved);
  const ready = name.trim().length > 0 && /^[a-z0-9_]{3,30}$/.test(handle);

  return (
    <View
      className="mb-3 rounded-xl bg-surface p-4"
      // What is being sent is what is kept.
      pointerEvents={save.isPending ? 'none' : 'auto'}
    >
      <Text className="text-base font-semibold text-text-primary">
        {t('social.profile.edit', { defaultValue: 'Edit profile' })}
      </Text>
      <Text className={LABEL}>
        {t('social.profile.name', { defaultValue: 'Display name' })}
      </Text>
      <TextInput
        className={INPUT}
        value={name}
        onChangeText={setName}
        maxLength={60}
        testID="social-profile-name"
        editable={!save.isPending}
        accessibilityLabel={t('social.profile.name', {
          defaultValue: 'Display name',
        })}
      />
      <Text className={LABEL}>
        {t('social.profile.handle', { defaultValue: 'Handle' })}
      </Text>
      <TextInput
        className={INPUT}
        value={handle}
        onChangeText={(next) => setHandle(next.toLowerCase())}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={30}
        testID="social-profile-handle"
        editable={!save.isPending}
        accessibilityLabel={t('social.profile.handle', {
          defaultValue: 'Handle',
        })}
      />
      <Text className="mt-1 text-xs text-text-muted">
        {t('social.profile.handleHint', {
          defaultValue: '3 to 30 letters, numbers or underscores.',
        })}
      </Text>
      <Text className={LABEL}>
        {t('social.profile.bio', { defaultValue: 'Bio' })}
      </Text>
      <TextInput
        className={INPUT}
        value={bio}
        onChangeText={setBio}
        multiline
        maxLength={300}
        testID="social-profile-bio"
        editable={!save.isPending}
        accessibilityLabel={t('social.profile.bio', {
          defaultValue: 'Bio',
        })}
      />
      <Choice
        label={t('social.profile.openFollow', {
          defaultValue: 'Let people follow me without asking first',
        })}
        value={openFollow}
        onChange={setOpenFollow}
      />
      <Choice
        label={t('social.profile.hideNutrition', {
          defaultValue: "Hide calories and macros in other people's posts",
        })}
        value={hideNutrition}
        onChange={setHideNutrition}
      />
      <Button
        className="mt-3"
        disabled={!ready}
        loading={save.isPending}
        onPress={() =>
          save.mutate({
            handle,
            display_name: name.trim(),
            bio: bio.trim() || null,
            open_follow: openFollow,
            hide_nutrition: hideNutrition,
          })
        }
      >
        {t('common.save', { defaultValue: 'Save' })}
      </Button>
      <Button className="mt-2" variant="secondary" onPress={onCancel}>
        {t('common.cancel', { defaultValue: 'Cancel' })}
      </Button>
    </View>
  );
};

export default EditProfileForm;
