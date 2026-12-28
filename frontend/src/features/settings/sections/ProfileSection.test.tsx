import { useI18nStore } from '../../../i18n';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ request: vi.fn(), isDemo: vi.fn(() => false) }));
vi.mock('../../../lib/apiClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../lib/apiClient')>(),
  apiClient: { request: mocks.request, subscribeRevocation: () => () => undefined },
}));
vi.mock('../../../storage/profileStore', () => ({
  saveProfile: vi.fn(),
}));
vi.mock('../../../storage/entityHooks', () => ({
  useEntities: () => [],
  useUserId: () => 'local-user',
}));
vi.mock('../../../demo/demoMode', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../demo/demoMode')>()), isDemoMode: mocks.isDemo }));

import type { AuthUser } from '../admin/useCurrentUser';
import { ProfileSection } from './ProfileSection';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const user: AuthUser = { id: 'u1', phone: null, nickname: null, username: 'user', email: null, is_admin: false, is_active: true, has_password: true };

describe('ProfileSection password change', () => {
  let container: HTMLElement;
  let root: Root;
  const notify = vi.fn();

  const mount = async (currentUser?: AuthUser, connected = true) => act(async () => root.render(
    <ProfileSection notify={notify} currentUser={currentUser} connected={connected} avatarUrl='/avatar.png' avatarCustom={false} onChangeAvatar={vi.fn()} />,
  ));
  const typeInto = (element: HTMLInputElement | null, value: string) => act(async () => {
    if (!element) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('en-US');
    mocks.request.mockReset().mockResolvedValue({ status: 'ok' });
    mocks.isDemo.mockReturnValue(false);
    notify.mockReset();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('shows for password accounts and submits the requested values', async () => {
    await mount(user);
    expect(container.textContent).toContain('Change password');
    const fields = [...container.querySelectorAll<HTMLInputElement>('input[type=password]')];
    await typeInto(fields[0] ?? null, 'current-password');
    await typeInto(fields[1] ?? null, 'new-password-1');
    await typeInto(fields[2] ?? null, 'new-password-1');
    const checkbox = container.querySelector<HTMLInputElement>('input[type=checkbox]');
    await act(async () => { checkbox?.click(); });
    await act(async () => { container.querySelectorAll('form')[1]?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/auth/change-password', {
      method: 'POST', json: { current_password: 'current-password', new_password: 'new-password-1', revoke_other_sessions: true },
    });
    expect(notify).toHaveBeenCalled();
  });

  it('hides the form offline and when password login is unavailable', async () => {
    await mount(user, false);
    expect(container.textContent).not.toContain('Change password');
    await mount({ ...user, has_password: false });
    expect(container.textContent).not.toContain('Change password');
  });

  it('hides the form in demo mode', async () => {
    mocks.isDemo.mockReturnValue(true);
    await mount(user);
    expect(container.textContent).not.toContain('Change password');
  });

  it('hides the phone-number nickname placeholder in local-only mode', async () => {
    await mount(user, false);
    const nicknameInput = container.querySelector<HTMLInputElement>('input[autocomplete="nickname"]');
    expect(nicknameInput?.getAttribute('placeholder')).toBeNull();

    await mount(user, true);
    expect(nicknameInput?.getAttribute('placeholder')).toBe('Leave blank to show your phone number');
  });
});
