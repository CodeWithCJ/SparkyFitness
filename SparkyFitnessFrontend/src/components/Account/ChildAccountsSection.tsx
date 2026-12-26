import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChildAccount } from '@workspace/shared';
import {
  ACCOUNT_PASSWORD_MAX_LENGTH,
  ACCOUNT_PASSWORD_MIN_LENGTH,
} from '@workspace/shared';
import { usePasswordConfirm } from '@/components/Account/PasswordConfirmDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useAddParent,
  useCancelParentRequest,
  useChildAccounts,
  useConfirmParent,
  useConfirmShare,
  useCreateChild,
  useLeaveChild,
  useRemoveChildShare,
  useRequestParent,
  useSetChildPassword,
  useShareChildReports,
  useUpdateChildDateOfBirth,
} from '@/hooks/Account/useAccount';

const emptyForm = {
  name: '',
  email: '',
  password: '',
  date_of_birth: '',
  enable_fasting: false,
  enable_ai_coaches: false,
};

function AddChildDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState(emptyForm);
  const create = useCreateChild();

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    create.mutate(
      { ...form, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      {
        onSuccess: (result) => {
          if (result.verificationRequired) {
            window.alert(
              t(
                'account.child.verifyNotice',
                'A verification email was sent. You get access once it is confirmed.'
              )
            );
          }
          setForm(emptyForm);
          onClose();
        },
      }
    );
  };

  const field = (
    id: 'name' | 'email' | 'password' | 'date_of_birth',
    label: string,
    type: string
  ) => (
    <div className="space-y-1">
      <Label htmlFor={`child-${id}`}>{label}</Label>
      <Input
        id={`child-${id}`}
        type={type}
        required
        autoComplete={type === 'password' ? 'new-password' : 'off'}
        minLength={
          type === 'password' ? ACCOUNT_PASSWORD_MIN_LENGTH : undefined
        }
        maxLength={
          type === 'password' ? ACCOUNT_PASSWORD_MAX_LENGTH : undefined
        }
        value={form[id]}
        onChange={(event) => setForm({ ...form, [id]: event.target.value })}
      />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('account.child.addTitle', 'Add a child account')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'account.child.addHelp',
              'For someone under 18. You see and manage their data until their 18th birthday; they can use your food and exercise libraries. Calorie targets are built for adults, so ask a doctor about targets for a child.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {field('name', t('account.child.name', 'Name'), 'text')}
          {field('email', t('account.child.email', 'Email'), 'email')}
          {field(
            'password',
            t('account.child.password', 'Password'),
            'password'
          )}
          {field(
            'date_of_birth',
            t('account.child.dob', 'Date of birth'),
            'date'
          )}
          <div className="flex items-center gap-2">
            <Checkbox
              id="child-fasting"
              checked={form.enable_fasting}
              onCheckedChange={(checked) =>
                setForm({ ...form, enable_fasting: checked === true })
              }
            />
            <Label htmlFor="child-fasting">
              {t('account.child.fasting', 'Turn on fasting')}
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="child-coaches"
              checked={form.enable_ai_coaches}
              onCheckedChange={(checked) =>
                setForm({ ...form, enable_ai_coaches: checked === true })
              }
            />
            <Label htmlFor="child-coaches">
              {t('account.child.coaches', 'Turn on AI coaches')}
            </Label>
          </div>
          <Button type="submit" disabled={create.isPending}>
            {t('account.child.create', 'Create account')}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ChildRow({
  child,
  enabled,
}: {
  child: ChildAccount;
  enabled: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { askPassword, passwordDialog } = usePasswordConfirm();
  const [parentEmail, setParentEmail] = useState('');
  const [shareEmail, setShareEmail] = useState('');
  const [dob, setDob] = useState(child.date_of_birth?.split('T')[0] ?? '');
  const [password, setPassword] = useState('');

  const addParent = useAddParent(
    child.child_user_id,
    t('account.child.parentAsked', 'Request sent.')
  );
  const leave = useLeaveChild();
  const saveDob = useUpdateChildDateOfBirth(
    child.child_user_id,
    t('account.child.dobSaved', 'Date of birth saved.')
  );
  const savePassword = useSetChildPassword(
    child.child_user_id,
    t('account.child.passwordSaved', 'Password changed.')
  );
  const addShare = useShareChildReports(
    child.child_user_id,
    t('account.child.shareAsked', 'Request sent.')
  );
  const removeShare = useRemoveChildShare();
  const confirmShare = useConfirmShare();
  const confirmParent = useConfirmParent();
  const cancelParent = useCancelParentRequest();
  const handleConfirmParent = async (id: string) => {
    const currentPassword = await askPassword();
    if (currentPassword !== null) {
      confirmParent.mutate({ id, currentPassword });
    }
  };

  const lastParent =
    child.parents.filter((parent) => parent.status === 'active').length <= 1;

  return (
    <div className="space-y-3 rounded-md border p-3 text-sm">
      {passwordDialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">{child.full_name ?? child.email}</p>
          <p className="text-muted-foreground">
            {child.email} ·{' '}
            {t('account.child.until', {
              date: new Date(child.ends_at).toLocaleDateString(
                i18n.resolvedLanguage || i18n.language
              ),
              defaultValue: 'parent access ends {{date}}',
            })}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const message = lastParent
              ? t(
                  'account.child.leaveLast',
                  'You are the last parent. If you leave, this becomes an ordinary account and no parent can see it. Continue?'
                )
              : t(
                  'account.child.leaveConfirm',
                  'Stop being a parent of this account?'
                );
            if (window.confirm(message)) leave.mutate(child.child_user_id);
          }}
        >
          {t('account.child.leave', 'Leave')}
        </Button>
      </div>

      <div>
        <p className="font-medium">{t('account.child.parents', 'Parents')}</p>
        {child.parents.map((parent) => (
          <div key={parent.id} className="flex flex-wrap items-center gap-2">
            <span>
              {parent.full_name ?? parent.email}
              {parent.status === 'pending' &&
                ` · ${t('account.child.pending', 'Pending')}`}
              {parent.status === 'accepted' &&
                ` · ${parent.email} · ${t('account.child.toConfirm', 'Waiting for you to confirm')}`}
            </span>
            {enabled && parent.status === 'accepted' && (
              <Button size="sm" onClick={() => handleConfirmParent(parent.id)}>
                {t('account.child.confirm', 'Confirm')}
              </Button>
            )}
            {parent.status !== 'active' && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => cancelParent.mutate(parent.id)}
              >
                {t('account.child.removeShare', 'Remove')}
              </Button>
            )}
          </div>
        ))}
        {child.parents.length < 2 && !enabled && (
          <p className="text-muted-foreground">
            {t(
              'account.child.addingOff',
              'Adding parents is turned off on this server.'
            )}
          </p>
        )}
        {child.parents.length < 2 && enabled && (
          <form
            className="mt-1 flex gap-2"
            onSubmit={async (event) => {
              event.preventDefault();
              const currentPassword = await askPassword();
              if (currentPassword === null) return;
              addParent.mutate(
                { email: parentEmail, currentPassword },
                { onSuccess: () => setParentEmail('') }
              );
            }}
          >
            <Input
              type="email"
              required
              aria-label={t(
                'account.child.secondParent',
                'Second parent email'
              )}
              placeholder={t(
                'account.child.secondParent',
                'Second parent email'
              )}
              value={parentEmail}
              onChange={(event) => setParentEmail(event.target.value)}
            />
            <Button type="submit" size="sm">
              {t('account.child.addParent', 'Add')}
            </Button>
          </form>
        )}
      </div>

      <div>
        <p className="font-medium">
          {t('account.child.shares', 'Also shared with')}
        </p>
        {child.shares.map((share) => (
          <div key={share.id} className="flex items-center gap-2">
            <span>
              {share.full_name ?? share.email}
              {share.status === 'pending' &&
                ` · ${t('account.child.pending', 'Pending')}`}
              {share.status === 'accepted' &&
                ` · ${share.email} · ${t('account.child.toConfirm', 'Waiting for you to confirm')}`}
            </span>
            {share.status === 'accepted' && (
              <Button size="sm" onClick={() => confirmShare.mutate(share.id)}>
                {t('account.child.confirm', 'Confirm')}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => removeShare.mutate(share.id)}
            >
              {t('account.child.removeShare', 'Remove')}
            </Button>
          </div>
        ))}
        <form
          className="mt-1 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            addShare.mutate(shareEmail, {
              onSuccess: () => setShareEmail(''),
            });
          }}
        >
          <Input
            type="email"
            required
            aria-label={t(
              'account.child.shareEmail',
              'Email to share reports with'
            )}
            placeholder={t(
              'account.child.shareEmail',
              'Email to share reports with'
            )}
            value={shareEmail}
            onChange={(event) => setShareEmail(event.target.value)}
          />
          <Button type="submit" size="sm">
            {t('account.child.addShare', 'Share')}
          </Button>
        </form>
      </div>

      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          saveDob.mutate(dob);
        }}
      >
        <div className="flex-1 space-y-1">
          <Label htmlFor={`dob-${child.child_user_id}`}>
            {t('account.child.dob', 'Date of birth')}
          </Label>
          <Input
            id={`dob-${child.child_user_id}`}
            type="date"
            required
            value={dob}
            onChange={(event) => setDob(event.target.value)}
          />
        </div>
        <Button type="submit" size="sm">
          {t('common.save', 'Save')}
        </Button>
      </form>

      <form
        className="flex items-end gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const currentPassword = await askPassword();
          if (currentPassword === null) return;
          savePassword.mutate(
            { password, currentPassword },
            { onSuccess: () => setPassword('') }
          );
        }}
      >
        <div className="flex-1 space-y-1">
          <Label htmlFor={`password-${child.child_user_id}`}>
            {t('account.child.newPassword', 'New password for them')}
          </Label>
          <Input
            id={`password-${child.child_user_id}`}
            type="password"
            autoComplete="new-password"
            required
            minLength={ACCOUNT_PASSWORD_MIN_LENGTH}
            maxLength={ACCOUNT_PASSWORD_MAX_LENGTH}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <Button type="submit" size="sm">
          {t('account.child.setPassword', 'Set password')}
        </Button>
      </form>
    </div>
  );
}

export function ChildAccountsSection() {
  const { t } = useTranslation();
  const { data } = useChildAccounts();
  const [adding, setAdding] = useState(false);
  const [parentEmail, setParentEmail] = useState('');
  const requestParent = useRequestParent(
    t('account.child.parentAsked', 'Request sent.')
  );
  const cancelRequest = useCancelParentRequest();
  const confirmParent = useConfirmParent();
  const { askPassword, passwordDialog } = usePasswordConfirm();

  const handleConfirmParent = async (id: string) => {
    const currentPassword = await askPassword();
    if (currentPassword !== null) {
      confirmParent.mutate({ id, currentPassword });
    }
  };

  if (!data) return null;
  const { enabled, isChild, canRequestParent, myParents, children } = data;
  if (!enabled && !children.length && !myParents.length) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('account.child.title', 'Child accounts')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {passwordDialog}
        {isChild && (
          <p className="text-sm">
            {t(
              'account.child.youAreChild',
              'This is a child account. Your parents can see and manage it until you turn 18, and only they can add sharing.'
            )}
          </p>
        )}

        {myParents.map((parent) => (
          <div key={parent.id} className="flex items-center gap-2 text-sm">
            <span>
              {t('account.child.parentName', {
                name: parent.full_name ?? parent.email,
                defaultValue: 'Parent: {{name}}',
              })}
              {parent.status === 'pending' &&
                ` · ${t('account.child.pending', 'Pending')}`}
              {parent.status === 'accepted' &&
                ` · ${parent.email} · ${t('account.child.toConfirm', 'Waiting for you to confirm')}`}
            </span>
            {enabled && parent.status === 'accepted' && !isChild && (
              <Button size="sm" onClick={() => handleConfirmParent(parent.id)}>
                {t('account.child.confirm', 'Confirm')}
              </Button>
            )}
            {parent.status !== 'active' && !isChild && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => cancelRequest.mutate(parent.id)}
              >
                {t('common.cancel', 'Cancel')}
              </Button>
            )}
          </div>
        ))}

        {children.map((child) => (
          <ChildRow key={child.child_user_id} child={child} enabled={enabled} />
        ))}

        {enabled && !isChild && (
          <Button size="sm" onClick={() => setAdding(true)}>
            {t('account.child.add', 'Add child')}
          </Button>
        )}

        {enabled &&
          canRequestParent &&
          !children.length &&
          myParents.length < 2 && (
            <form
              className="space-y-1 text-sm"
              onSubmit={async (event) => {
                event.preventDefault();
                const currentPassword = await askPassword();
                if (currentPassword === null) return;
                requestParent.mutate(
                  { email: parentEmail, currentPassword },
                  { onSuccess: () => setParentEmail('') }
                );
              }}
            >
              <Label htmlFor="request-parent">
                {t(
                  'account.child.requestParent',
                  'Is this your own account, and you are under 18? Ask a parent to manage it'
                )}
              </Label>
              <div className="flex gap-2">
                <Input
                  id="request-parent"
                  type="email"
                  required
                  value={parentEmail}
                  onChange={(event) => setParentEmail(event.target.value)}
                />
                <Button type="submit" size="sm" variant="outline">
                  {t('account.child.ask', 'Ask')}
                </Button>
              </div>
            </form>
          )}

        <AddChildDialog open={adding} onClose={() => setAdding(false)} />
      </CardContent>
    </Card>
  );
}
