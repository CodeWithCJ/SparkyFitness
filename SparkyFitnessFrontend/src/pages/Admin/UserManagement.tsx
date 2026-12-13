import type React from 'react';
import { useState, useMemo, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, Edit, Trash2, UserCog, KeyRound, Lock } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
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
import { useDebounce } from '@/hooks/useDebounce';
import { parseSearchTerms } from '@workspace/shared';

import {
  useUpdateUserFullName,
  useDeleteUser,
  useResetUserPassword,
  useUpdateUserStatus,
  useUpdateUserRole,
  useResetUserMfa,
} from '@/hooks/Admin/useUsers';

const UserManagement: React.FC = () => {
  const { t } = useTranslation();

  // Local State
  const [searchTerm, setSearchTerm] = useState('');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editedUser, setEditedUser] = useState<User | null>(null);
  const [sortBy, setSortBy] = useState<keyof User>('created_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [accordionOpen, setAccordionOpen] = useState<string[]>([]);

  // Queries & Mutations
  const debouncedSearchTerm = useDebounce(searchTerm, 500);
  const {
    data: users,
    isLoading,
    isError,
  } = useUsers(debouncedSearchTerm, sortBy, sortOrder);

  const { mutate: updateFullName } = useUpdateUserFullName();
  const { mutate: deleteUser } = useDeleteUser();
  const { mutate: resetPassword } = useResetUserPassword();
  const { mutate: updateStatus } = useUpdateUserStatus();
  const { mutate: updateRole } = useUpdateUserRole();
  const { mutate: resetMfa } = useResetUserMfa();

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

  const handleDeleteUser = (userId: string) => {
    if (
      !window.confirm(
        t(
          'admin.userManagement.deleteUserConfirm',
          'Are you sure you want to delete this user?'
        )
      )
    )
      return;

    deleteUser(userId);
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

  const handleToggleUserRole = (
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

    updateRole({ userId, role: newRole });
  };

  const handleResetMfa = (userId: string, userName: string) => {
    if (
      !window.confirm(
        t('admin.userManagement.resetMfaConfirm', {
          userName,
          defaultValue: 'Reset MFA for {{userName}}?',
        })
      )
    )
      return;

    resetMfa({ userId, userName });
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

      const result = compare(aValue, bValue);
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
          <Card className="w-full mx-auto">
            <CardContent>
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

              {!processedUsers || processedUsers.length === 0 ? (
                <div>
                  {t('admin.userManagement.noUsersFound', 'No users found.')}
                </div>
              ) : (
                <div onClick={(e) => e.stopPropagation()}>
                  <Table>
                    <TableHeader>
                      <TableRow>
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
                          <TableCell>{user.email}</TableCell>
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
