import AuthenticationSettings from './AuthenticationSettings';
import BackupSettings from './BackupSettings';
import OidcSettings from './OidcSettings';
import UserManagement from './UserManagement';
import GlobalAISettings from './GlobalAISettings';
import GlobalProviderSettings from './GlobalProviderSettings';
import { CustomFoodSourceSettings } from '@/components/Admin/CustomFoodSourceSettings';
import { ChallengesSettings } from './ChallengesSettings';
import { AchievementsSettings } from './AchievementsSettings';
import { SocialSettings } from './SocialSettings';
import { LiveSharingSettings } from './LiveSharingSettings';
import { ChildAccountsSettings } from './ChildAccountsSettings';

const AdminPage = () => {
  return (
    <div className="flex flex-col space-y-4">
      <AuthenticationSettings />
      <OidcSettings />
      <GlobalAISettings />
      <GlobalProviderSettings />
      <CustomFoodSourceSettings />
      <ChallengesSettings />
      <AchievementsSettings />
      <SocialSettings />
      <LiveSharingSettings />
      <ChildAccountsSettings />
      <BackupSettings />
      <UserManagement />
    </div>
  );
};

export default AdminPage;
