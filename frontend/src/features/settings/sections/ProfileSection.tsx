import { useI18n } from '../../../i18n';
import { isDemoMode } from '../../../demo/demoMode';
import { Check, LoaderCircle, LogOut, Upload } from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { dangerButton, field, input, primaryButton, quietButton, subsection, useIconScale } from '../styles';
import { saveProfile } from '../../../storage/profileStore';
import { useEntities, useUserId } from '../../../storage/entityHooks';
import { SafeOfflineModal } from '../components/SafeOfflineModal';
import { apiClient } from '../../../lib/apiClient';
import type { AuthUser } from '../admin/useCurrentUser';

export function ProfileSection({ notify, avatarUrl, avatarCustom, onChangeAvatar, connected = true, onSignIn, currentUser }: {
  notify: SettingsResult;
  avatarUrl: string;
  avatarCustom: boolean;
  onChangeAvatar: (file: File) => Promise<void>;
  connected?: boolean;
  onSignIn?: (server: string) => void;
  currentUser?: AuthUser;
}) {
  const { t } = useI18n();
  const iconScale = useIconScale();
  const userId = useUserId();
  const profile = useEntities('userProfile').find((entry) => entry.id === userId);
  const [nickname, setNickname] = useState(profile?.nickname ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [saving, setSaving] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [revokeOtherSessions, setRevokeOtherSessions] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  useEffect(() => {
    setNickname(profile?.nickname ?? '');
    setBio(profile?.bio ?? '');
  }, [profile?.nickname, profile?.bio]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await saveProfile({ nickname: nickname.trim() || null, bio: bio.trim() || null });
      notify(t('settings.profile.saved'));
    } catch (error) {
      notify(t('settings.profile.saveError', { message: messageFor(error) }));
    } finally {
      setSaving(false);
    }
  }

  async function changeAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setSaving(true);
    try {
      await onChangeAvatar(file);
      notify(t('settings.profile.avatarUpdated'));
    } catch (error) {
      notify(t('settings.profile.avatarError', { message: messageFor(error) }));
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError('');
    if (newPassword.length < 8) { setPasswordError(t('settings.profile.passwordTooShort')); return; }
    if (newPassword !== confirmPassword) { setPasswordError(t('settings.profile.passwordMismatch')); return; }
    setChangingPassword(true);
    try {
      await apiClient.request('/api/v1/auth/change-password', {
        method: 'POST',
        json: { current_password: currentPassword, new_password: newPassword, revoke_other_sessions: revokeOtherSessions },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setRevokeOtherSessions(false);
      notify(t('settings.profile.passwordChanged'));
    } catch (error) {
      setPasswordError(t('settings.profile.passwordChangeError', { message: messageFor(error) }));
    } finally {
      setChangingPassword(false);
    }
  }

  return (
    <SettingsCard id='profile-heading'>
      <form className='grid gap-3' onSubmit={(event) => void save(event)}>
        <div className='flex flex-wrap items-center gap-2.5'>
          <span className='grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]' role='img' aria-label={nickname || t('settings.profile.avatar')}>
            <img className={`size-full object-cover ${avatarCustom ? '' : 'scale-[1.22] object-[42%_30%]'}`} src={avatarUrl} alt='' />
          </span>
          <label className={`${quietButton} cursor-pointer focus-within:ring-2 focus-within:ring-[color:var(--accent)] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40`}>
            <Upload size={15 * iconScale} aria-hidden />{t('settings.profile.uploadAvatar')}
            <input className='sr-only' type='file' accept='image/*' disabled={saving} onChange={(event) => void changeAvatar(event)} />
          </label>
        </div>
        <label className={field}><span>{t('settings.profile.nickname')}</span><input className={input} value={nickname} maxLength={80} autoComplete='nickname'
          onChange={(event) => setNickname(event.target.value)} placeholder={connected ? t('settings.profile.nicknameFallback') : undefined} /></label>
        <label className={field}><span>{t('settings.profile.bio')}</span><textarea className={`${input} resize-y`} value={bio} rows={3} maxLength={300}
          onChange={(event) => setBio(event.target.value)} placeholder={t('settings.profile.bioPlaceholder')} /></label>
        <button className={primaryButton} type='submit' disabled={saving}>{saving ? <LoaderCircle className='animate-spin' size={15 * iconScale} /> : <Check size={15 * iconScale} />}{t('settings.profile.save')}</button>
      </form>
      {connected && !isDemoMode() && currentUser?.has_password && <section className={subsection} aria-labelledby='change-password-heading'>
        <h3 id='change-password-heading' className='text-sm font-semibold text-[color:var(--text-primary)]'>{t('settings.profile.changePassword')}</h3>
        <form className='mt-3 grid gap-3' onSubmit={(event) => void changePassword(event)}>
          <label className={field}><span>{t('settings.profile.currentPassword')}</span><input className={input} type='password' autoComplete='current-password' required maxLength={1024} value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
          <label className={field}><span>{t('settings.profile.newPassword')}</span><input className={input} type='password' autoComplete='new-password' required minLength={8} maxLength={1024} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
          <label className={field}><span>{t('settings.profile.confirmNewPassword')}</span><input className={input} type='password' autoComplete='new-password' required minLength={8} maxLength={1024} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
          <label className='flex items-center gap-2 text-sm text-[color:var(--text-secondary)]'><input type='checkbox' checked={revokeOtherSessions} onChange={(event) => setRevokeOtherSessions(event.target.checked)} />{t('settings.profile.signOutOtherDevices')}</label>
          {passwordError && <p className='text-xs text-[color:var(--priority-high)]' role='alert'>{passwordError}</p>}
          <button className={primaryButton} type='submit' disabled={changingPassword}>{changingPassword ? <LoaderCircle className='animate-spin' size={15 * iconScale} /> : <Check size={15 * iconScale} />}{t('settings.profile.changePassword')}</button>
        </form>
      </section>}
      {!connected && onSignIn && <div className={subsection}><button type='button' className={quietButton} onClick={() => onSignIn('')}>{t('auth.signIn')}</button></div>}
      {connected && !isDemoMode() && <div className={subsection}>
        {confirmLogout ? (
          <SafeOfflineModal onClose={() => setConfirmLogout(false)} />
        ) : (
          <button type='button' className={`${dangerButton} min-h-11 w-full`} disabled={saving} onClick={() => setConfirmLogout(true)}>
            <LogOut size={16 * iconScale} aria-hidden />{t('settings.profile.logout')}
          </button>
        )}
      </div>}
    </SettingsCard>
  );
}
