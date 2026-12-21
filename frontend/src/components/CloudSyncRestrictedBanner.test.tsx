import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import type { CloudSyncRestriction } from '../lib/serverActionError';
import { CloudSyncRestrictedBanner } from './CloudSyncRestrictedBanner';

vi.mock('../lib/safeExternalActionUrl', () => ({ openExternalActionUrl: vi.fn(async () => true) }));

const restriction: CloudSyncRestriction = {
  source: 'http', status: 402, detail: 'Billing needs attention.', actionUrl: 'https://folven.cn/pay',
  actionLabel: 'Review billing', occurredAt: '2026-12-21T00:00:00.000Z',
};

describe('CloudSyncRestrictedBanner', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('en-US');
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const mount = async (value: CloudSyncRestriction) => act(async () => root.render(<CloudSyncRestrictedBanner
    restriction={value} onRetry={() => undefined} onUseOffline={() => undefined} onDismiss={() => undefined} />));

  it('shows server detail, local safety, actions and the supplied action label', async () => {
    await mount(restriction);
    expect(container.textContent).toContain('Billing needs attention.');
    expect(container.textContent).toContain('Your local data is safely preserved');
    expect(container.textContent).toContain('Review billing');
    expect(container.textContent).toContain('Retry sync');
    expect(container.textContent).toContain('Use offline mode');
    expect(container.querySelector("button[aria-label='Close']")).not.toBeNull();
  });

  it('uses the fallback action label when a link is available', async () => {
    await mount({ ...restriction, actionLabel: undefined, detail: undefined });
    expect(container.textContent).toContain('Learn more');
    expect(container.querySelectorAll('button')).toHaveLength(4);
    expect(container.textContent).not.toContain('Billing needs attention.');
  });

  it('omits the action button when no action URL is present', async () => {
    await mount({ ...restriction, actionUrl: undefined });
    expect(container.querySelectorAll('button')).toHaveLength(3);
  });
});
