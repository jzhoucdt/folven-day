import { useI18n } from '../../../i18n';
import { UsersRound } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { openCompatDialog } from '../../../lib/domCompat';
import { useNativeDialogTransition } from '../../../lib/useNativeDialogTransition';
import { apiClient } from '../../../runtime';
import { dateLabel, messageFor, type SettingsResult } from '../common';
import { InlineConfirm } from '../components/InlineConfirm';
import { SettingsCard } from '../components/SettingsCard';
import { useInlineConfirm } from '../components/useInlineConfirm';
import { caption, field, input, primaryButton, quietButton, securityRow } from '../styles';
import { adminPath, badgeTones, type AdminUser } from './adminTypes';
import type { AuthUser } from './useCurrentUser';
import { useAdminList } from './useAdminList';

type Field = 'is_admin' | 'is_active';

export function UsersCard({ notify, currentUser }: { notify: SettingsResult; currentUser?: AuthUser }) {
  const { t } = useI18n();
  const confirm = useInlineConfirm();
  const { items, status, error, setItems, retry } = useAdminList<AdminUser>('/users');
  const [busyKey, setBusyKey] = useState('');
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [resetUser, setResetUser] = useState<AdminUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const resetDialog = useRef<HTMLDialogElement>(null);
  const { requestClose: requestResetClose, dialogProps: resetDialogProps } = useNativeDialogTransition(resetDialog, {
    active: Boolean(resetUser),
    onClose: () => setResetUser(null),
  });
  const activeAdminCount = items.filter((user) => user.is_admin && user.is_active).length;

  useEffect(() => {
    const dialog = resetDialog.current;
    if (!dialog || !resetUser) return;
    return openCompatDialog(dialog, { onEscape: () => requestResetClose() });
  }, [resetUser, requestResetClose]);

  async function apply(user: AdminUser, field: Field) {
    setBusyKey(`${user.id}:${field}`);
    setRowError(null);
    try {
      const updated = await apiClient.request<AdminUser>(`${adminPath}/users/${encodeURIComponent(user.id)}`, {
        method: 'PATCH', json: { [field]: !user[field] },
      });
      setItems((current) => current.map((item) => (item.id === user.id ? updated : item)));
      confirm.cancel();
      notify(t('settings.admin.users.updated'));
    } catch (reason) {
      const message = t('settings.admin.users.updateError', { message: messageFor(reason) });
      setRowError({ id: user.id, message });
      notify(message);
    } finally {
      setBusyKey('');
    }
  }

  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetUser) return;
    if (newPassword.length < 8) { setResetError(t('settings.admin.users.passwordTooShort')); return; }
    if (newPassword !== confirmPassword) { setResetError(t('settings.admin.users.passwordMismatch')); return; }
    setBusyKey(`${resetUser.id}:password`);
    setResetError('');
    try {
      await apiClient.request(`${adminPath}/users/${encodeURIComponent(resetUser.id)}/reset-password`, {
        method: 'POST', json: { new_password: newPassword },
      });
      notify(t('settings.admin.users.passwordReset'));
      setNewPassword('');
      setConfirmPassword('');
      requestResetClose();
    } catch (reason) {
      setResetError(t('settings.admin.users.passwordResetError', { message: messageFor(reason) }));
    } finally {
      setBusyKey('');
    }
  }

  return (
    <SettingsCard id='admin-users-heading' title={t('settings.admin.users.title')} icon={UsersRound}>
      {status === 'error' && (
        <div className='flex flex-wrap items-center gap-2'>
          <p className={caption} role='alert'>{t('settings.admin.loadError', { message: error })}</p>
          <button type='button' className={quietButton} onClick={retry}>{t('settings.security.retry')}</button>
        </div>
      )}
      {status === 'ready' && !items.length && <p className={caption}>{t('settings.admin.users.empty')}</p>}
      {status === 'ready' && items.length > 0 && (
        <ul>
          {items.map((user) => {
            const isSelf = user.id === currentUser?.id;
            const isLastAdmin = activeAdminCount <= 1 && user.is_admin && user.is_active;
            const blockAdmin = isLastAdmin;
            const blockActive = isSelf || isLastAdmin;
            const hint = isSelf ? t('settings.admin.users.selfHint') : isLastAdmin ? t('settings.admin.users.lastAdminHint') : '';
            const adminKey = `${user.id}:is_admin`;
            const activeKey = `${user.id}:is_active`;
            const pending = confirm.pendingId;
            const confirming = pending === adminKey || pending === activeKey;
            const field: Field = pending === adminKey ? 'is_admin' : 'is_active';
            const message = field === 'is_admin'
              ? t(user.is_admin ? 'settings.admin.users.confirmDemote' : 'settings.admin.users.confirmPromote')
              : t(user.is_active ? 'settings.admin.users.confirmDisable' : 'settings.admin.users.confirmEnable');
            return (
              <li key={user.id} className={`${securityRow} flex-wrap`} data-user={user.id}>
                <span className='grid min-w-0 flex-1 gap-1'>
                  <span className='flex flex-wrap items-center gap-1.5'>
                    <strong className='truncate text-13 font-medium text-[color:var(--text-primary)]'>{user.username || user.email || t('settings.admin.users.unnamed')}</strong>
                    {user.is_admin && <span className={badgeTones.accent}>{t('settings.admin.users.admin')}</span>}
                    <span className={user.is_active ? badgeTones.ok : badgeTones.danger}>{user.is_active ? t('settings.admin.users.active') : t('settings.admin.users.disabled')}</span>
                  </span>
                  <span className={`flex flex-wrap items-center gap-x-2 ${caption}`}>
                    {user.username && user.email && <span className='wrap-anywhere'>{user.email}</span>}
                    <span>{t('settings.admin.users.source', { code: user.invited_by_code ?? t('settings.admin.users.noSource') })}</span>
                    <span>{t('settings.admin.users.createdAt', { date: dateLabel(user.created_at) })}</span>
                  </span>
                  {hint && <span className={caption} data-hint='guardrail'>{hint}</span>}
                </span>
                {!confirming && (
                  <span className='flex flex-wrap gap-1.5'>
                    <button type='button' className={quietButton} disabled={blockAdmin || Boolean(busyKey)} title={blockAdmin ? hint : undefined}
                      onClick={() => { setRowError(null); confirm.ask(adminKey); }}>
                      {user.is_admin ? t('settings.admin.users.demote') : t('settings.admin.users.promote')}
                    </button>
                    <button type='button' className={quietButton} disabled={blockActive || Boolean(busyKey)} title={blockActive ? hint : undefined}
                      onClick={() => { setRowError(null); confirm.ask(activeKey); }}>
                      {user.is_active ? t('settings.admin.users.disable') : t('settings.admin.users.enable')}
                    </button>
                    <button type='button' className={quietButton} disabled={Boolean(busyKey)} onClick={() => { setResetError(''); setNewPassword(''); setConfirmPassword(''); setResetUser(user); }}>
                      {t('settings.admin.users.resetPassword')}
                    </button>
                  </span>
                )}
                {confirming && (
                  <InlineConfirm message={message} confirmLabel={t('settings.admin.users.confirm')} busyLabel={t('settings.admin.users.working')}
                    busy={busyKey === pending} onConfirm={() => void apply(user, field)} onCancel={confirm.cancel} />
                )}
                {rowError?.id === user.id && <p className='w-full text-xs text-[color:var(--priority-high)]' role='alert'>{rowError.message}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {resetUser && <dialog ref={resetDialog} aria-modal='true' aria-labelledby='reset-password-heading'
        {...resetDialogProps}
        onCancel={(event) => { event.preventDefault(); requestResetClose(); }}
        style={{ position: 'fixed', top: '50%', left: '50%', right: 'auto', bottom: 'auto', transform: 'translate(-50%, -50%)', margin: 0 }}
        className='z-50 w-[min(28rem,calc(100%-2rem))] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-5 text-[color:var(--text-primary)] shadow-xl backdrop:bg-black/40'>
        <h3 id='reset-password-heading' className='text-base font-semibold'>{t('settings.admin.users.resetPasswordTitle', { user: resetUser.username || resetUser.email || resetUser.id })}</h3>
        <p className={`${caption} mt-2`} role='note'>{t('settings.admin.users.resetPasswordWarning')}</p>
        <form className='mt-4 grid gap-3' onSubmit={(event) => void resetPassword(event)}>
          <label className={field}><span>{t('settings.admin.users.newPassword')}</span><input autoFocus className={input} type='password' autoComplete='new-password' required minLength={8} maxLength={1024} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
          <label className={field}><span>{t('settings.admin.users.confirmPassword')}</span><input className={input} type='password' autoComplete='new-password' required minLength={8} maxLength={1024} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
          {resetError && <p role='alert' className='text-xs text-[color:var(--priority-high)]'>{resetError}</p>}
          <div className='flex justify-end gap-2'>
            <button type='button' className={quietButton} disabled={Boolean(busyKey)} onClick={() => requestResetClose()}>{t('app.cancel')}</button>
            <button type='submit' className={primaryButton} disabled={Boolean(busyKey)}>{busyKey === `${resetUser.id}:password` ? t('settings.admin.users.working') : t('settings.admin.users.confirmReset')}</button>
          </div>
        </form>
      </dialog>}
    </SettingsCard>
  );
}
