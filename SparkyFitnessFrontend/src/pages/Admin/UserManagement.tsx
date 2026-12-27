import type React from 'react';
import { useState, useMemo, ReactNode } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useTranslation } from 'react-i18next';
import {
  Search,
  Edit,
  Trash2,
  UserCog,
  KeyRound,
  Lock,
  DatabaseZap,
  Eraser,
  UserX,
  UserCheck,
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent } from '@/components/ui/card';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '@/components/ui/accordion';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { type User } from '../../api/Admin/userManagementService';
import { useUsers } from '@/hooks/Admin/useUsers';
import { useAuthSettings } from '@/hooks/Auth/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { usePasswordConfirm } from '@/components/Account/PasswordConfirmDialog';
import { AccountInvites } from '@/pages/Admin/AccountInvites';
import { parseSearchTerms } from '@workspace/shared';

import {
  useUpdateUserFullName,
  useDeleteUser,
  useResetUserPassword,
  useUpdateUserStatus,
  useUpdateUserRole,
  useResetUserMfa,
  useSeedSampleData,
  useRemoveSampleData,
} from '@/hooks/Admin/useUsers';

const UserManagement: React.FC = () => {
  const { t } = useTranslation();
  const { user: currentUser } = useAuth();

  // Local State
  const [searchTerm, setSearchTerm] = useState('');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editedUser, setEditedUser] = useState<User | null>(null);
  const [sortBy, setSortBy] = useState<keyof User>('created_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [accordionOpen, setAccordionOpen] = useState<string[]>([]);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [bulkRunning, setBulkRunning] = useState(false);

  const { askPassword, passwordDialog } = usePasswordConfirm();

  // Queries & Mutations
  const debouncedSearchTerm = useDebounce(searchTerm, 500);
  const {
    data: users,
    isLoading,
    isError,
  } = useUsers(debouncedSearchTerm, sortBy, sortOrder);

  const { mutate: updateFullName } = useUpdateUserFullName();
  const { mutate: deleteUser, mutateAsync: deleteUserAsync } = useDeleteUser();
  const { mutate: resetPassword, mutateAsync: resetPasswordAsync } =
    useResetUserPassword();
  const { mutate: updateStatus, mutateAsync: updateStatusAsync } =
    useUpdateUserStatus();
  const { mutate: updateRole } = useUpdateUserRole();
  const { mutate: resetMfa, mutateAsync: resetMfaAsync } = useResetUserMfa();
  const { mutate: seedSampleData, mutateAsync: seedSampleDataAsync } =
    useSeedSampleData();
  const { mutate: removeSampleData, mutateAsync: removeSampleDataAsync } =
    useRemoveSampleData();

  // The sample-data buttons rewrite a whole account, so the server offers them
  // in demo mode only and refuses the routes otherwise.
  const { data: authSettings } = useAuthSettings();
  const sampleDataTools = authSettings?.demo_mode === true;

  // --- Handlers ---

  const handleSaveFullName = (
    userId: string,
    newFullNameInput: string, // Raw input from the field
    currentFullName: string
  ) => {
    const trimmedNewFullName = newFullNameInput.trim(); // Trim whitespace from the input

    // Check if the trimmed name is empty or unchanged
    if (!trimmedNewFullName || trimmedNewFullName === currentFullName) {
      setEditingUserId(null);
      return;
    }

    // Use the trimmed name for the confirmation prompt
    if (
      !window.confirm(
        t('admin.userManagement.confirmChangeFullName', {
          currentFullName: currentFullName, // Use camelCase key
          newFullName: trimmedNewFullName, // Use camelCase key with trimmed name
          defaultValue:
            "Are you sure you want to change {{currentFullName}}'s full name to {{newFullName}}?", // Use camelCase placeholders
        })
      )
    ) {
      setEditingUserId(null);
      return;
    }

    // Call the mutation with the trimmed name
    updateFullName(
      { userId, fullName: trimmedNewFullName },
      {
        onSuccess: () => {
          setEditingUserId(null);
          setEditedUser(null);
        },
      }
    );
  };

  const handleDeleteUser = async (userId: string) => {
    if (
      !window.confirm(
        t(
          'admin.userManagement.deleteUserConfirm',
          'Are you sure you want to delete this user?'
        )
      )
    )
      return;

    const currentPassword = await askPassword();
    if (currentPassword === null) return;
    deleteUser({ userId, currentPassword });
  };

  const handleResetPassword = (userId: string, userName: string) => {
    if (
      !window.confirm(
        t('admin.userManagement.resetPasswordConfirm', {
          userName,
          defaultValue: `Are you sure you want to reset the password for ${userName}?`,
        })
      )
    )
      return;

    resetPassword({ userId, userName });
  };

  const handleToggleUserStatus = (
    userId: string,
    userName: string | null,
    newCheckedState: boolean
  ) => {
    const action = newCheckedState ? 'activate' : 'deactivate';
    const displayName = userName || 'User';
    if (
      !window.confirm(
        t('admin.userManagement.toggleUserStatusConfirm', {
          action,
          userName: displayName,
          defaultValue: `Are you sure you want to ${action} user ${displayName}?`,
        })
      )
    )
      return;

    updateStatus({ userId, isActive: newCheckedState, userName: displayName });
  };

  const handleToggleUserRole = async (
    userId: string,
    userName: string,
    currentRole: string
  ) => {
    const newRole = currentRole === 'admin' ? 'user' : 'admin';
    if (
      !window.confirm(
        t('admin.userManagement.toggleUserRoleConfirm', {
          userName,
          newRole,
          defaultValue: `Are you sure you want to change user ${userName}'s role to ${newRole}?`,
        })
      )
    )
      return;

    const currentPassword = await askPassword();
    if (currentPassword === null) return;
    updateRole({ userId, role: newRole, currentPassword });
  };

  const handleSeedSampleData = (userId: string, userName: string) => {
    if (
      !window.confirm(
        t('admin.userManagement.seedSampleDataConfirm', {
          userName,
          defaultValue: `Reset the sample data of ${userName}'s account? It deletes the account's food, water, workout, sleep, weight, medication, cycle, fasting, lab, immunization, symptom, mood, oral care, journal and chat records, then writes a fresh 120-day set. The account and its login stay. Cycle setup, goal settings and display choices go back to their defaults.`,
        })
      )
    )
      return;

    seedSampleData({ userId, userName });
  };

  const handleRemoveSampleData = (userId: string, userName: string) => {
    if (
      !window.confirm(
        t('admin.userManagement.removeSampleDataConfirm', {
          userName,
          defaultValue: `Delete every food, water, workout, sleep, weight, medication, cycle, fasting, lab, immunization, symptom, mood, oral care, journal and chat record in ${userName}'s account? This cannot be undone. The account and its login stay. Cycle setup, goal settings and display choices go back to their defaults.`,
        })
      )
    )
      return;

    removeSampleData({ userId, userName });
  };

  const toggleUserSelection = (userId: string, selected: boolean) => {
    setSelectedUserIds((prev) =>
      selected ? [...prev, userId] : prev.filter((id) => id !== userId)
    );
  };

  // A search can hide an account that is still ticked, so the count and the
  // bulk run both come from the ticked accounts the table currently shows.
  const selectedTargets = useMemo(
    () => (users ?? []).filter((u) => selectedUserIds.includes(u.id)),
    [users, selectedUserIds]
  );

  // One request per user, one after another: the server never gets a burst, and
  // a failure on one account does not stop the rest.
  const runBulk = async (
    confirmKey: string,
    confirmDefault: string,
    action: (user: User, currentPassword: string) => Promise<unknown>,
    excludeId?: string,
    needsPassword = false
  ) => {
    if (bulkRunning) return;
    const targets = excludeId
      ? selectedTargets.filter((u) => u.id !== excludeId)
      : selectedTargets;
    if (targets.length === 0) return;
    if (
      !window.confirm(
        t(confirmKey, { count: targets.length, defaultValue: confirmDefault })
      )
    )
      return;

    // Asked once for the whole run.
    let currentPassword = '';
    if (needsPassword) {
      const typed = await askPassword();
      if (typed === null) return;
      currentPassword = typed;
    }

    setBulkRunning(true);
    const processed: string[] = [];
    try {
      for (const user of targets) {
        try {
          await action(user, currentPassword);
          processed.push(user.id);
        } catch {
          // The hook shows the error toast; keep the loop going for the rest.
        }
      }
    } finally {
      setBulkRunning(false);
      // Keep anything ticked while the run was in flight, so nothing is dropped
      // that the admin chose after the confirmation.
      setSelectedUserIds((prev) =>
        prev.filter((id) => !processed.includes(id))
      );
    }
  };

  const handleBulkSampleData = (action: 'seed' | 'remove') =>
    runBulk(
      action === 'seed'
        ? 'admin.userManagement.bulkSeedConfirm'
        : 'admin.userManagement.bulkRemoveConfirm',
      action === 'seed'
        ? 'Reset the sample data of {{count}} accounts? It deletes their food, water, workout, sleep, weight, medication, cycle, fasting, lab, immunization, symptom, mood, oral care, journal and chat records, then writes a fresh 120-day set. The accounts and their logins stay. Cycle setup, goal settings and display choices go back to their defaults.'
        : 'Delete every diary and health record in {{count}} accounts? This cannot be undone. Their accounts and logins stay. Cycle setup, goal settings and display choices go back to their defaults.',
      (user) =>
        action === 'seed'
          ? seedSampleDataAsync({
              userId: user.id,
              userName: user.full_name,
            })
          : removeSampleDataAsync({
              userId: user.id,
              userName: user.full_name,
            })
    );

  const handleBulkResetPassword = () =>
    runBulk(
      'admin.userManagement.bulkResetPasswordConfirm',
      'Send a password reset email to {{count}} users?',
      (user) =>
        resetPasswordAsync({ userId: user.id, userName: user.full_name })
    );

  const handleBulkResetMfa = () =>
    runBulk(
      'admin.userManagement.bulkResetMfaConfirm',
      'Reset MFA for {{count}} users? Each one signs in with a password only next time.',
      (user, currentPassword) =>
        resetMfaAsync({
          userId: user.id,
          userName: user.full_name,
          currentPassword,
        }),
      undefined,
      true
    );

  const handleBulkSetActive = (isActive: boolean) =>
    runBulk(
      isActive
        ? 'admin.userManagement.bulkEnableConfirm'
        : 'admin.userManagement.bulkDisableConfirm',
      isActive
        ? 'Enable {{count}} users?'
        : 'Disable {{count}} users? They cannot sign in while disabled.',
      (user) =>
        updateStatusAsync({
          userId: user.id,
          isActive,
          userName: user.full_name,
        })
    );

  const handleBulkDelete = () =>
    runBulk(
      'admin.userManagement.bulkDeleteConfirm',
      'Delete {{count}} users and all their data? This cannot be undone. This leaves out your own account.',
      (user, currentPassword) =>
        deleteUserAsync({ userId: user.id, currentPassword }),
      // Deleting your own account ends the session, and the rest of the run
      // would fail with a 401. A single account can still be deleted alone.
      currentUser?.id,
      true
    );

  const handleResetMfa = async (userId: string, userName: string) => {
    if (
      !window.confirm(
        t('admin.userManagement.resetMfaConfirm', {
          userName,
          defaultValue: 'Reset MFA for {{userName}}?',
        })
      )
    )
      return;

    const currentPassword = await askPassword();
    if (currentPassword === null) return;
    resetMfa({ userId, userName, currentPassword });
  };

  const handleSortChange = (column: keyof User) => {
    if (sortBy === column) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortOrder('asc');
    }
  };

  const handleEditedUserChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (editedUser) {
      setEditedUser({ ...editedUser, [e.target.id]: e.target.value });
    }
  };

  const processedUsers = useMemo(() => {
    if (!users) return [];

    const sorted = [...users].sort((a, b) => {
      const aValue = a[sortBy];
      const bValue = b[sortBy];

      const compare = (valA: string | boolean, valB: string | boolean) => {
        if (sortBy.includes('_at'))
          return (
            new Date(valA as string).getTime() -
            new Date(valB as string).getTime()
          );
        if (typeof valA === 'string' && typeof valB === 'string')
          return valA.localeCompare(valB);
        if (typeof valA === 'boolean' && typeof valB === 'boolean')
          return valA === valB ? 0 : valA ? -1 : 1;
        return String(valA).localeCompare(String(valB));
      };

      const result = compare(aValue ?? false, bValue ?? false);
      return sortOrder === 'asc' ? result : -result;
    });

    const terms = parseSearchTerms(searchTerm);
    if (terms.length === 0) return sorted;

    return sorted.filter((user) => {
      const searchStr =
        `${user.full_name ?? ''} ${user.email ?? ''}`.toLowerCase();
      return terms.every((term) => searchStr.includes(term));
    });
  }, [users, sortBy, sortOrder, searchTerm]);

  if (isLoading)
    return <div>{t('admin.userManagement.loadingUsers', 'Loading...')}</div>;
  if (isError)
    return (
      <div className="text-red-500">
        {t('admin.userManagement.error', 'Error loading users')}
      </div>
    );

  return (
    <Accordion
      type="multiple"
      className="w-full"
      value={accordionOpen}
      onValueChange={setAccordionOpen}
    >
      <AccordionItem value="user-management" className="border rounded-lg mb-4">
        <AccordionTrigger className="flex items-center gap-2 p-4 hover:no-underline">
          <UserCog className="h-5 w-5" />
          {t('admin.userManagement.title', 'User Management')}
        </AccordionTrigger>
        <AccordionContent className="p-4 pt-0 space-y-6">
          {passwordDialog}
          <Card className="w-full mx-auto">
            <CardContent>
              <div className="mt-3">
                <AccountInvites askPassword={askPassword} />
              </div>
              <div className="mt-3 relative mb-4">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder={t(
                    'admin.userManagement.searchUsers',
                    'Search users...'
                  )}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-8 "
                />
              </div>

              {selectedTargets.length > 0 && (
                <fieldset
                  disabled={bulkRunning}
                  aria-busy={bulkRunning}
                  className="mb-3 flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2"
                >
                  <span className="text-sm font-medium">
                    {t('admin.userManagement.selectedCount', {
                      count: selectedTargets.length,
                      defaultValue: '{{count}} selected',
                    })}
                  </span>
                  {sampleDataTools && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleBulkSampleData('seed')}
                      >
                        <DatabaseZap className="mr-2 h-4 w-4" />
                        {t(
                          'admin.userManagement.seedSampleData',
                          'Reset sample data'
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleBulkSampleData('remove')}
                      >
                        <Eraser className="mr-2 h-4 w-4" />
                        {t(
                          'admin.userManagement.removeSampleData',
                          'Remove sample data'
                        )}
                      </Button>
                    </>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleBulkResetPassword}
                  >
                    <KeyRound className="mr-2 h-4 w-4" />
                    {t('admin.userManagement.resetPassword', 'Reset Password')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleBulkResetMfa}
                  >
                    <Lock className="mr-2 h-4 w-4" />
                    {t('admin.userManagement.resetMfa', 'Reset MFA')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleBulkSetActive(false)}
                  >
                    <UserX className="mr-2 h-4 w-4" />
                    {t('admin.userManagement.disable', 'Disable')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleBulkSetActive(true)}
                  >
                    <UserCheck className="mr-2 h-4 w-4" />
                    {t('admin.userManagement.enable', 'Enable')}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={handleBulkDelete}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    {t('admin.userManagement.deleteUser', 'Delete')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    onClick={() => setSelectedUserIds([])}
                  >
                    {t('admin.userManagement.clearSelection', 'Clear')}
                  </Button>
                </fieldset>
              )}

              {!processedUsers || processedUsers.length === 0 ? (
                <div>
                  {t('admin.userManagement.noUsersFound', 'No users found.')}
                </div>
              ) : (
                <div onClick={(e) => e.stopPropagation()}>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">
                          <Checkbox
                            checked={
                              processedUsers.length > 0 &&
                              processedUsers.every((u) =>
                                selectedUserIds.includes(u.id)
                              )
                            }
                            onCheckedChange={(checked) =>
                              setSelectedUserIds(
                                checked === true
                                  ? processedUsers.map((u) => u.id)
                                  : []
                              )
                            }
                            aria-label={t(
                              'admin.userManagement.selectAll',
                              'Select all'
                            )}
                          />
                        </TableHead>
                        <SortableHead
                          label={t('admin.userManagement.fullName', 'Name')}
                          col="full_name"
                          currentSort={sortBy}
                          sortOrder={sortOrder}
                          onSort={handleSortChange}
                        />
                        <SortableHead
                          label={t('admin.userManagement.email', 'Email')}
                          col="email"
                          currentSort={sortBy}
                          sortOrder={sortOrder}
                          onSort={handleSortChange}
                        />
                        <SortableHead
                          label={t('admin.userManagement.admin', 'Admin')}
                          col="role"
                          currentSort={sortBy}
                          sortOrder={sortOrder}
                          onSort={handleSortChange}
                        />
                        <SortableHead
                          label={t('admin.userManagement.active', 'Active')}
                          col="is_active"
                          currentSort={sortBy}
                          sortOrder={sortOrder}
                          onSort={handleSortChange}
                        />
                        <SortableHead
                          label={t('admin.userManagement.createdAt', 'Created')}
                          col="created_at"
                          currentSort={sortBy}
                          sortOrder={sortOrder}
                          onSort={handleSortChange}
                        />
                        <SortableHead
                          label={t(
                            'admin.userManagement.lastLogin',
                            'Last Login'
                          )}
                          col="last_login_at"
                          currentSort={sortBy}
                          sortOrder={sortOrder}
                          onSort={handleSortChange}
                        />
                        <SortableHead
                          label="TOTP"
                          col="mfa_totp_enabled"
                          currentSort={sortBy}
                          sortOrder={sortOrder}
                          onSort={handleSortChange}
                        />
                        <SortableHead
                          label={t(
                            'admin.userManagement.emailMFA',
                            'Email MFA'
                          )}
                          col="mfa_email_enabled"
                          currentSort={sortBy}
                          sortOrder={sortOrder}
                          onSort={handleSortChange}
                        />
                        <TableHead className="text-right">
                          {t('admin.userManagement.actions', 'Actions')}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {processedUsers.map((user) => (
                        <TableRow key={user.id}>
                          <TableCell>
                            <Checkbox
                              checked={selectedUserIds.includes(user.id)}
                              onCheckedChange={(checked) =>
                                toggleUserSelection(user.id, checked === true)
                              }
                              aria-label={t(
                                'admin.userManagement.selectUser',
                                'Select user'
                              )}
                            />
                          </TableCell>
                          <TableCell
                            className="font-medium"
                            onClick={() => {
                              setEditingUserId(user.id);
                              setEditedUser({ ...user });
                            }}
                          >
                            {editingUserId === user.id ? (
                              <Input
                                id="full_name"
                                value={editedUser?.full_name || ''}
                                onChange={handleEditedUserChange}
                                onBlur={(e) =>
                                  handleSaveFullName(
                                    user.id,
                                    e.target.value,
                                    user.full_name
                                  )
                                }
                                autoFocus
                              />
                            ) : (
                              <>
                                {user.full_name}{' '}
                                <Edit className="h-3 w-3 inline opacity-50 ml-1" />
                              </>
                            )}
                          </TableCell>
                          <TableCell>
                            {user.email}
                            {user.is_child && (
                              <span className="ml-2 rounded bg-muted px-2 py-1 text-xs">
                                {t(
                                  'admin.userManagement.childAccount',
                                  'Child account'
                                )}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Switch
                              checked={user.role === 'admin'}
                              onCheckedChange={() =>
                                handleToggleUserRole(
                                  user.id,
                                  user.full_name,
                                  user.role
                                )
                              }
                            />
                          </TableCell>
                          <TableCell>
                            <Switch
                              checked={user.is_active}
                              onCheckedChange={(c) =>
                                handleToggleUserStatus(
                                  user.id,
                                  user.full_name,
                                  c
                                )
                              }
                            />
                          </TableCell>
                          <TableCell>
                            {user.created_at
                              ? new Date(user.created_at).toLocaleString()
                              : 'N/A'}
                          </TableCell>
                          <TableCell>
                            {user.last_login_at
                              ? new Date(user.last_login_at).toLocaleString()
                              : 'N/A'}
                          </TableCell>
                          <TableCell>
                            <Switch checked={user.mfa_totp_enabled} disabled />
                          </TableCell>
                          <TableCell>
                            <Switch checked={user.mfa_email_enabled} disabled />
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end space-x-2">
                              <ActionButton
                                icon={<KeyRound className="h-4 w-4" />}
                                onClick={() =>
                                  handleResetPassword(user.id, user.full_name)
                                }
                                tooltip={t(
                                  'admin.userManagement.resetPassword',
                                  'Reset Password'
                                )}
                              />
                              <ActionButton
                                icon={<Lock className="h-4 w-4" />}
                                onClick={() =>
                                  handleResetMfa(user.id, user.full_name)
                                }
                                tooltip={t(
                                  'admin.userManagement.resetMfa',
                                  'Reset MFA'
                                )}
                              />
                              {sampleDataTools && (
                                <>
                                  <ActionButton
                                    icon={<DatabaseZap className="h-4 w-4" />}
                                    onClick={() =>
                                      handleSeedSampleData(
                                        user.id,
                                        user.full_name
                                      )
                                    }
                                    tooltip={t(
                                      'admin.userManagement.seedSampleData',
                                      'Reset sample data'
                                    )}
                                  />
                                  <ActionButton
                                    icon={<Eraser className="h-4 w-4" />}
                                    onClick={() =>
                                      handleRemoveSampleData(
                                        user.id,
                                        user.full_name
                                      )
                                    }
                                    tooltip={t(
                                      'admin.userManagement.removeSampleData',
                                      'Remove sample data'
                                    )}
                                  />
                                </>
                              )}
                              <ActionButton
                                icon={<Trash2 className="h-4 w-4" />}
                                onClick={() => handleDeleteUser(user.id)}
                                tooltip={t(
                                  'admin.userManagement.deleteUser',
                                  'Delete'
                                )}
                                variant="destructive"
                              />
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};

interface SortableHeadProps {
  label: string;
  col: keyof User;
  currentSort: string;
  sortOrder: 'asc' | 'desc';
  onSort: (col: keyof User) => void;
}

const SortableHead = ({
  label,
  col,
  currentSort,
  sortOrder,
  onSort,
}: SortableHeadProps) => (
  <TableHead
    className="cursor-pointer select-none"
    onClick={(e) => {
      e.stopPropagation();
      onSort(col);
    }}
  >
    {label}{' '}
    {currentSort === col && <span>{sortOrder === 'asc' ? '▲' : '▼'}</span>}
  </TableHead>
);

interface ActionButtonProps {
  icon: ReactNode;
  onClick: () => void;
  tooltip: string;
  variant?:
    'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link';
}

const ActionButton = ({
  icon,
  onClick,
  tooltip,
  variant = 'outline',
}: ActionButtonProps) => (
  <TooltipProvider>
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant={variant} size="sm" onClick={onClick}>
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>{tooltip}</p>
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
);

export default UserManagement;
