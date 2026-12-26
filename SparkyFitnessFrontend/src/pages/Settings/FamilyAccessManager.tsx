import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Users, Plus, Edit, Trash2, Info } from 'lucide-react';
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from '@/components/ui/tooltip';
import { formatDateToYYYYMMDD } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { ChildAccountsSection } from '@/components/Account/ChildAccountsSection';
import { useChildAccounts, useConfirmShare } from '@/hooks/Account/useAccount';
import { toast } from '@/hooks/use-toast';
import {
  useCreateFamilyAccessMutation,
  useDeleteFamilyAccessMutation,
  useFamilyAccess,
  useToggleFamilyAccessMutation,
  useUpdateFamilyAccessMutation,
} from '@/hooks/Settings/useFamilyAccess';
import { FamilyAccess } from '@/types/settings';
import { useTranslation } from 'react-i18next';

const FamilyAccessManager = () => {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingAccess, setEditingAccess] = useState<FamilyAccess | null>(null);
  const [formData, setFormData] = useState({
    family_email: '',
    can_manage_diary: false,
    can_view_food_library: false,
    can_view_exercise_library: false,
    can_manage_checkin: false,
    can_view_reports: false,
    can_manage_medications: false,
    can_manage_symptoms: false,
    can_view_social: false,
    share_external_providers: false,
    access_end_date: '',
  });

  const { data: familyAccess = [] } = useFamilyAccess(user?.activeUserId);
  const { mutateAsync: createFamilyAccess } = useCreateFamilyAccessMutation();
  const { mutateAsync: updateFamilyAccess } = useUpdateFamilyAccessMutation();
  const { mutateAsync: deleteFamilyAccess } = useDeleteFamilyAccessMutation();
  const { mutateAsync: toggleFamilyAccessActiveStatus } =
    useToggleFamilyAccessMutation();

  const rulesICreated = familyAccess.filter(
    (access) =>
      user &&
      !access.is_parent_link &&
      access.owner_user_id === user.activeUserId
  );
  const rulesGivenToMe = familyAccess.filter(
    (access) =>
      user &&
      access.family_user_id === user.activeUserId &&
      access.owner_user_id !== user.activeUserId
  );

  const confirmShare = useConfirmShare();
  // Only a parent can add sharing for a child account.
  const isChild = useChildAccounts().data?.isChild === true;

  // Reports only, for three months: what a coach needs, and it ends by itself.
  const applyCoachPreset = () => {
    const end = new Date();
    end.setMonth(end.getMonth() + 3);
    setFormData((prev) => ({
      ...prev,
      can_manage_diary: false,
      can_view_food_library: false,
      can_view_exercise_library: false,
      can_manage_checkin: false,
      can_view_reports: true,
      can_manage_medications: false,
      can_manage_symptoms: false,
      can_view_social: false,
      share_external_providers: false,
      access_end_date: formatDateToYYYYMMDD(end),
    }));
  };

  const resetForm = () => {
    setFormData({
      family_email: '',
      can_manage_diary: false,
      can_view_food_library: false,
      can_view_exercise_library: false,
      can_manage_checkin: false,
      can_view_reports: false,
      can_manage_medications: false,
      can_manage_symptoms: false,
      can_view_social: false,
      share_external_providers: false,
      access_end_date: '',
    });
    setEditingAccess(null);
  };

  const openAddDialog = () => {
    resetForm();
    setIsDialogOpen(true);
  };

  const openEditDialog = (access: FamilyAccess) => {
    setFormData({
      family_email: access.family_email,
      can_manage_diary: access.access_permissions.can_manage_diary,
      can_view_food_library: access.access_permissions.can_view_food_library,
      can_view_exercise_library:
        access.access_permissions.can_view_exercise_library,
      can_manage_checkin: access.access_permissions.can_manage_checkin,
      can_view_reports: access.access_permissions.can_view_reports,
      can_manage_medications:
        access.access_permissions.can_manage_medications || false,
      can_manage_symptoms:
        access.access_permissions.can_manage_symptoms || false,
      can_view_social: access.access_permissions.can_view_social || false,
      share_external_providers:
        access.access_permissions.share_external_providers,
      access_end_date: access.access_end_date
        ? (access.access_end_date.split('T')[0] ?? '')
        : '',
    });
    setEditingAccess(access);
    setIsDialogOpen(true);
  };

  const handleSubmit = async () => {
    if (!user || !formData.family_email) return;

    // Check if at least one permission is selected
    if (
      !formData.can_manage_diary &&
      !formData.can_view_food_library &&
      !formData.can_view_exercise_library &&
      !formData.can_manage_checkin &&
      !formData.can_view_reports &&
      !formData.can_manage_medications &&
      !formData.can_manage_symptoms &&
      !formData.can_view_social &&
      !formData.share_external_providers
    ) {
      toast({
        title: t('common.error', 'Error'),
        description: t(
          'settings.familyAccess.selectPermissionError',
          'Please select at least one permission'
        ),
        variant: 'destructive',
      });
      return;
    }

    // Prevent adding yourself
    if (formData.family_email.toLowerCase() === user.email?.toLowerCase()) {
      toast({
        title: t('common.error', 'Error'),
        description: t(
          'settings.familyAccess.selfAccessError',
          'You cannot grant access to yourself'
        ),
        variant: 'destructive',
      });
      return;
    }

    try {
      if (
        !editingAccess &&
        rulesICreated.some(
          (access) =>
            access.family_email.toLowerCase() ===
            formData.family_email.toLowerCase()
        )
      ) {
        toast({
          title: t('common.error', 'Error'),
          description: t(
            'settings.familyAccess.alreadyGrantedError',
            'Access already granted to this family member'
          ),
          variant: 'destructive',
        });
        return;
      }

      // The server finds the person. It answers the same whether or not the
      // email has an account.
      const accessData = {
        owner_user_id: user.activeUserId,
        family_email: formData.family_email,
        access_permissions: {
          can_manage_diary: formData.can_manage_diary,
          can_view_food_library: formData.can_view_food_library,
          can_view_exercise_library: formData.can_view_exercise_library,
          can_manage_checkin: formData.can_manage_checkin,
          can_view_reports: formData.can_view_reports,
          can_manage_medications: formData.can_manage_medications,
          can_manage_symptoms: formData.can_manage_symptoms,
          can_view_social: formData.can_view_social ?? false,
          share_external_providers: formData.share_external_providers,
        },
        access_end_date: formData.access_end_date || null,
      };

      if (editingAccess) {
        // Update existing access
        await updateFamilyAccess({ id: editingAccess.id, payload: accessData });
      } else {
        // Create new access
        await createFamilyAccess(accessData);
      }
      setIsDialogOpen(false);
      resetForm();
    } catch (error) {
      console.error('Error saving family access:', error);
    }
  };

  const handleToggleActive = async (access: FamilyAccess) => {
    try {
      await toggleFamilyAccessActiveStatus({
        id: access.id,
        isActive: !access.is_active,
      });
    } catch (error) {
      console.error('Error toggling family access:', error);
    }
  };

  const handleDelete = async (accessId: string) => {
    try {
      await deleteFamilyAccess(accessId);
    } catch (error) {
      console.error('Error deleting family access:', error);
    }
  };

  const getStatusBadge = (status: string, isActive: boolean) => {
    // A request nobody has finished accepting is not "switched off".
    if (status === 'accepted') {
      return (
        <span className="bg-yellow-100 text-yellow-800 text-xs px-2 py-1 rounded">
          {t('settings.familyAccess.statusAccepted', 'Waiting for you')}
        </span>
      );
    }
    if (!isActive && status !== 'pending') {
      return (
        <span className="bg-gray-100 text-gray-800 text-xs px-2 py-1 rounded">
          {t('settings.familyAccess.statusInactive', 'Inactive')}
        </span>
      );
    }

    switch (status) {
      case 'active':
        return (
          <span className="bg-green-100 text-green-800 text-xs px-2 py-1 rounded">
            {t('settings.familyAccess.statusActive', 'Active')}
          </span>
        );
      case 'pending':
        return (
          <span className="bg-yellow-100 text-yellow-800 text-xs px-2 py-1 rounded">
            {t('settings.familyAccess.statusPending', 'Pending')}
          </span>
        );
      default:
        return (
          <span className="bg-gray-100 text-gray-800 text-xs px-2 py-1 rounded">
            {t('settings.familyAccess.statusUnknown', 'Unknown')}
          </span>
        );
    }
  };

  const permissionLabels = {
    managesDiary: t('settings.familyAccess.managesDiary', 'Manages Diary'),
    foodLibrary: t('settings.familyAccess.foodLibrary', 'Food Library'),
    exerciseLibrary: t(
      'settings.familyAccess.exerciseLibrary',
      'Exercise Library'
    ),
    managesCheckin: t(
      'settings.familyAccess.managesCheckin',
      'Manages Check-in'
    ),
    managesMedications: t(
      'settings.familyAccess.managesMedications',
      'Manages Medications'
    ),
    managesSymptoms: t(
      'settings.familyAccess.managesSymptoms',
      'Manages Symptoms'
    ),
    viewsReports: t('settings.familyAccess.viewsReports', 'Views Reports'),
    sharesExternalProviders: t(
      'settings.familyAccess.sharesExternalProviders',
      'Shares External Providers'
    ),
  };

  return (
    <div className="space-y-6">
      <ChildAccountsSection />
      <div className="flex justify-between items-center">
        <Dialog open={isDialogOpen && !isChild} onOpenChange={setIsDialogOpen}>
          {!isChild && (
            <DialogTrigger asChild>
              <Button onClick={openAddDialog}>
                <Plus className="h-4 w-4 mr-2" />
                {t(
                  'settings.familyAccess.addFamilyMember',
                  'Add Family Member'
                )}
              </Button>
            </DialogTrigger>
          )}
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {editingAccess
                  ? t(
                      'settings.familyAccess.editDialogTitle',
                      'Edit Family Access'
                    )
                  : t(
                      'settings.familyAccess.addDialogTitle',
                      'Add Family Access'
                    )}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="family_email">
                  {t(
                    'settings.familyAccess.familyMemberEmail',
                    'Family Member Email'
                  )}
                </Label>
                <Input
                  id="family_email"
                  type="email"
                  value={formData.family_email}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      family_email: e.target.value,
                    }))
                  }
                  placeholder={t(
                    'settings.familyAccess.emailPlaceholder',
                    "Enter family member's email"
                  )}
                  disabled={!!editingAccess}
                />
                <p className="text-xs text-muted-foreground mt-1">
                  {t(
                    'settings.familyAccess.acceptHint',
                    'Access starts only after they accept. They see the request when they sign in.'
                  )}
                </p>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={applyCoachPreset}
              >
                {t(
                  'settings.familyAccess.coachPreset',
                  'Coach preset: reports only, 3 months'
                )}
              </Button>

              <Separator />

              <div>
                <Label className="text-base font-medium">
                  {t(
                    'settings.familyAccess.accessPermissions',
                    'Access Permissions'
                  )}
                </Label>
                <div className="space-y-3 mt-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="can_manage_diary"
                        checked={formData.can_manage_diary}
                        onCheckedChange={(checked) =>
                          setFormData((prev) => ({
                            ...prev,
                            can_manage_diary: !!checked,
                          }))
                        }
                      />
                      <Label
                        htmlFor="can_manage_diary"
                        className="cursor-pointer"
                      >
                        {t(
                          'settings.familyAccess.canManageDiary',
                          'Can Manage Diary'
                        )}
                      </Label>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-pointer transition-colors" />
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-[280px]">
                        <p className="text-xs">
                          {t(
                            'settings.familyAccess.canManageDiaryHelp',
                            'Allows delegate to log meals, workouts, water, and goals on your behalf. Wellness logs (sleep, mood, fasting) are blocked. Gives read-only profile access.'
                          )}
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="can_view_food_library"
                        checked={formData.can_view_food_library}
                        onCheckedChange={(checked) =>
                          setFormData((prev) => ({
                            ...prev,
                            can_view_food_library: !!checked,
                          }))
                        }
                      />
                      <Label
                        htmlFor="can_view_food_library"
                        className="cursor-pointer"
                      >
                        {t(
                          'settings.familyAccess.canUseFoodLibrary',
                          'Can Use My Food & Meal Library'
                        )}
                      </Label>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-pointer transition-colors" />
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-[280px]">
                        <p className="text-xs">
                          {t(
                            'settings.familyAccess.canUseFoodLibraryHelp',
                            'Allows delegate to search and select from your custom foods, meals, and recipes when context-switched. Does not grant access to diary logs or profile settings.'
                          )}
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="can_view_exercise_library"
                        checked={formData.can_view_exercise_library}
                        onCheckedChange={(checked) =>
                          setFormData((prev) => ({
                            ...prev,
                            can_view_exercise_library: !!checked,
                          }))
                        }
                      />
                      <Label
                        htmlFor="can_view_exercise_library"
                        className="cursor-pointer"
                      >
                        {t(
                          'settings.familyAccess.canUseExerciseLibrary',
                          'Can Use My Exercise & Workout Library'
                        )}
                      </Label>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-pointer transition-colors" />
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-[280px]">
                        <p className="text-xs">
                          {t(
                            'settings.familyAccess.canUseExerciseLibraryHelp',
                            'Allows delegate to view and use your custom exercises and workout presets when context-switched. Does not grant access to diary logs or profile settings.'
                          )}
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="can_manage_checkin"
                        checked={formData.can_manage_checkin}
                        onCheckedChange={(checked) =>
                          setFormData((prev) => ({
                            ...prev,
                            can_manage_checkin: !!checked,
                          }))
                        }
                      />
                      <Label
                        htmlFor="can_manage_checkin"
                        className="cursor-pointer"
                      >
                        {t(
                          'settings.familyAccess.canManageCheckin',
                          'Can Manage Check-in Data'
                        )}
                      </Label>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-pointer transition-colors" />
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-[280px]">
                        <p className="text-xs">
                          {t(
                            'settings.familyAccess.canManageCheckinHelp',
                            'Allows delegate to log weight, body measurements, progress photos, sleep logs, mood logs, and fasting status on your behalf. Also gives access to your lab results. Diary logs are blocked. Gives read-only profile access.'
                          )}
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="can_manage_medications"
                        checked={formData.can_manage_medications}
                        onCheckedChange={(checked) =>
                          setFormData((prev) => ({
                            ...prev,
                            can_manage_medications: !!checked,
                          }))
                        }
                      />
                      <Label
                        htmlFor="can_manage_medications"
                        className="cursor-pointer"
                      >
                        {t(
                          'settings.familyAccess.canManageMedications',
                          'Can Manage Medications'
                        )}
                      </Label>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-pointer transition-colors" />
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-[280px]">
                        <p className="text-xs">
                          {t(
                            'settings.familyAccess.canManageMedicationsHelp',
                            'Allows delegate to log medications, doses, titration plans, and injection sites on your behalf. Diary logs are blocked. Gives read-only profile access.'
                          )}
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="can_manage_symptoms"
                        checked={formData.can_manage_symptoms}
                        onCheckedChange={(checked) =>
                          setFormData((prev) => ({
                            ...prev,
                            can_manage_symptoms: !!checked,
                          }))
                        }
                      />
                      <Label
                        htmlFor="can_manage_symptoms"
                        className="cursor-pointer"
                      >
                        {t(
                          'settings.familyAccess.canManageSymptoms',
                          'Can Manage Symptoms'
                        )}
                      </Label>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-pointer transition-colors" />
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-[280px]">
                        <p className="text-xs">
                          {t(
                            'settings.familyAccess.canManageSymptomsHelp',
                            'Allows delegate to log and edit symptoms, episodes, triggers, treatments, and photos on your behalf. Menstrual cycle and pregnancy symptoms are never shared. Diary logs are blocked.'
                          )}
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </div>

                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="can_view_social"
                      checked={formData.can_view_social}
                      onCheckedChange={(checked) =>
                        setFormData((prev) => ({
                          ...prev,
                          can_view_social: !!checked,
                        }))
                      }
                    />
                    <Label htmlFor="can_view_social" className="cursor-pointer">
                      {t(
                        'settings.familyAccess.canViewSocial',
                        'Can see my Social posts marked Family'
                      )}
                    </Label>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="can_view_reports"
                        checked={formData.can_view_reports}
                        onCheckedChange={(checked) =>
                          setFormData((prev) => ({
                            ...prev,
                            can_view_reports: !!checked,
                          }))
                        }
                      />
                      <Label
                        htmlFor="can_view_reports"
                        className="cursor-pointer"
                      >
                        {t(
                          'settings.familyAccess.canViewReports',
                          'Can View Reports'
                        )}
                      </Label>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-pointer transition-colors" />
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-[280px]">
                        <p className="text-xs">
                          {t(
                            'settings.familyAccess.canViewReportsHelp',
                            'Allows delegate to view charts, statistics, and historical logs on your dashboard. Also gives read-only access to your lab results. No write privileges are granted. Gives read-only profile access.'
                          )}
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="share_external_providers"
                        checked={formData.share_external_providers}
                        onCheckedChange={(checked) =>
                          setFormData((prev) => ({
                            ...prev,
                            share_external_providers: !!checked,
                          }))
                        }
                      />
                      <Label
                        htmlFor="share_external_providers"
                        className="cursor-pointer"
                      >
                        {t(
                          'settings.familyAccess.shareExternalProviders',
                          'Share External Data Providers'
                        )}
                      </Label>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-pointer transition-colors" />
                      </TooltipTrigger>
                      <TooltipContent side="left" className="max-w-[280px]">
                        <p className="text-xs">
                          {t(
                            'settings.familyAccess.shareExternalProvidersHelp',
                            'Allows delegate to search for foods/exercises using your configured API providers (e.g. FatSecret, USDA). Health integrations (Garmin, Fitbit, etc.) are strictly private and never shared.'
                          )}
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              </div>

              <div>
                <Label htmlFor="access_end_date">
                  {t(
                    'settings.familyAccess.accessEndDate',
                    'Access End Date (Optional)'
                  )}
                </Label>
                <Input
                  id="access_end_date"
                  type="date"
                  value={formData.access_end_date}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      access_end_date: e.target.value,
                    }))
                  }
                />
                <p className="text-xs text-muted-foreground mt-1">
                  {t(
                    'settings.familyAccess.accessEndDateHint',
                    'Leave empty for indefinite access'
                  )}
                </p>
              </div>

              <div className="flex gap-2 pt-4">
                <Button onClick={handleSubmit} className="flex-1">
                  {editingAccess
                    ? t('settings.familyAccess.updateAccess', 'Update Access')
                    : t('settings.familyAccess.grantAccess', 'Grant Access')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setIsDialogOpen(false)}
                >
                  {t('common.cancel', 'Cancel')}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {rulesICreated.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              {t('settings.familyAccess.rulesCreated', 'Rules I Created')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {t('settings.familyAccess.familyMember', 'Family Member')}
                  </TableHead>
                  <TableHead>
                    {t('settings.familyAccess.permissions', 'Permissions')}
                  </TableHead>
                  <TableHead>
                    {t('settings.familyAccess.endDate', 'End Date')}
                  </TableHead>
                  <TableHead>
                    {t('settings.familyAccess.status', 'Status')}
                  </TableHead>
                  <TableHead>{t('common.actions', 'Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rulesICreated.map((access) => (
                  <TableRow key={access.id}>
                    <TableCell>{access.family_email}</TableCell>
                    <TableCell>
                      <div className="flex gap-1 flex-wrap">
                        {access.access_permissions.can_manage_diary && (
                          <span className="bg-blue-100 text-blue-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.managesDiary}
                          </span>
                        )}
                        {access.access_permissions.can_view_food_library && (
                          <span className="bg-green-100 text-green-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.foodLibrary}
                          </span>
                        )}
                        {access.access_permissions
                          .can_view_exercise_library && (
                          <span className="bg-teal-100 text-teal-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.exerciseLibrary}
                          </span>
                        )}
                        {access.access_permissions.can_manage_checkin && (
                          <span className="bg-purple-100 text-purple-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.managesCheckin}
                          </span>
                        )}
                        {access.access_permissions.can_manage_medications && (
                          <span className="bg-indigo-100 text-indigo-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.managesMedications}
                          </span>
                        )}
                        {access.access_permissions.can_manage_symptoms && (
                          <span className="bg-rose-100 text-rose-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.managesSymptoms}
                          </span>
                        )}
                        {access.access_permissions.can_view_reports && (
                          <span className="bg-orange-100 text-orange-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.viewsReports}
                          </span>
                        )}
                        {access.access_permissions.can_view_social && (
                          <span className="bg-sky-100 text-sky-800 text-xs px-2 py-1 rounded">
                            {t(
                              'settings.familyAccess.seesSocial',
                              'Sees family posts'
                            )}
                          </span>
                        )}
                        {access.access_permissions.share_external_providers && (
                          <span className="bg-red-100 text-red-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.sharesExternalProviders}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {access.access_end_date
                        ? new Date(access.access_end_date).toLocaleDateString(
                            i18n.resolvedLanguage || i18n.language
                          )
                        : t('settings.familyAccess.noEndDate', 'No end date')}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={access.is_active}
                          onCheckedChange={() => handleToggleActive(access)}
                          disabled={
                            access.status === 'pending' ||
                            access.status === 'accepted'
                          }
                        />
                        {getStatusBadge(access.status, access.is_active)}
                        {access.status === 'accepted' && (
                          <Button
                            size="sm"
                            onClick={() => confirmShare.mutate(access.id)}
                          >
                            {t(
                              'settings.familyAccess.confirm',
                              'Confirm {{email}}',
                              { email: access.family_email }
                            )}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openEditDialog(access)}
                          aria-label={t(
                            'settings.familyAccess.editRule',
                            'Edit access rule'
                          )}
                        >
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleDelete(access.id)}
                          aria-label={t(
                            'settings.familyAccess.deleteRule',
                            'Delete access rule'
                          )}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {rulesGivenToMe.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              {t('settings.familyAccess.rulesReceived', 'Rules Given to Me')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {t('settings.familyAccess.grantedBy', 'Granted By')}
                  </TableHead>
                  <TableHead>
                    {t('settings.familyAccess.permissions', 'Permissions')}
                  </TableHead>
                  <TableHead>
                    {t('settings.familyAccess.endDate', 'End Date')}
                  </TableHead>
                  <TableHead>
                    {t('settings.familyAccess.status', 'Status')}
                  </TableHead>
                  <TableHead>{t('common.actions', 'Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rulesGivenToMe.map((access) => (
                  <TableRow key={access.id}>
                    <TableCell>
                      {access.owner_email || t('common.notApplicable', 'N/A')}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1 flex-wrap">
                        {access.access_permissions.can_manage_diary && (
                          <span className="bg-blue-100 text-blue-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.managesDiary}
                          </span>
                        )}
                        {access.access_permissions.can_view_food_library && (
                          <span className="bg-green-100 text-green-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.foodLibrary}
                          </span>
                        )}
                        {access.access_permissions
                          .can_view_exercise_library && (
                          <span className="bg-teal-100 text-teal-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.exerciseLibrary}
                          </span>
                        )}
                        {access.access_permissions.can_manage_checkin && (
                          <span className="bg-purple-100 text-purple-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.managesCheckin}
                          </span>
                        )}
                        {access.access_permissions.can_manage_medications && (
                          <span className="bg-indigo-100 text-indigo-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.managesMedications}
                          </span>
                        )}
                        {access.access_permissions.can_manage_symptoms && (
                          <span className="bg-rose-100 text-rose-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.managesSymptoms}
                          </span>
                        )}
                        {access.access_permissions.can_view_reports && (
                          <span className="bg-orange-100 text-orange-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.viewsReports}
                          </span>
                        )}
                        {access.access_permissions.can_view_social && (
                          <span className="bg-sky-100 text-sky-800 text-xs px-2 py-1 rounded">
                            {t(
                              'settings.familyAccess.seesSocial',
                              'Sees family posts'
                            )}
                          </span>
                        )}
                        {access.access_permissions.share_external_providers && (
                          <span className="bg-red-100 text-red-800 text-xs px-2 py-1 rounded">
                            {permissionLabels.sharesExternalProviders}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {access.access_end_date
                        ? new Date(access.access_end_date).toLocaleDateString(
                            i18n.resolvedLanguage || i18n.language
                          )
                        : t('settings.familyAccess.noEndDate', 'No end date')}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={access.is_active}
                          onCheckedChange={() => handleToggleActive(access)}
                          disabled={true}
                        />
                        {getStatusBadge(access.status, access.is_active)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openEditDialog(access)}
                          disabled={true}
                        >
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleDelete(access.id)}
                          disabled={true}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {familyAccess.length === 0 && (
        <div className="text-center py-8 text-muted-foreground">
          <Users className="h-12 w-12 mx-auto mb-4 opacity-50" />
          <p>
            {t(
              'settings.familyAccess.noAccess',
              'No family access granted yet'
            )}
          </p>
          <p className="text-sm">
            {t(
              'settings.familyAccess.noAccessDescription',
              'Add family members to let them help manage your fitness data'
            )}
          </p>
        </div>
      )}
    </div>
  );
};

export default FamilyAccessManager;
