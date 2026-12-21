import { describe, expect, it } from 'vitest';
import { ApiError } from './apiClient';
import {
  createHttpSyncRestriction,
  createWsSyncRestriction,
  isCloudRestrictionHttpStatus,
  parseServerActionPayload,
} from './serverActionError';

describe('parseServerActionPayload', () => {
  it('parses flat action payloads', () => {
    expect(parseServerActionPayload({
      code: 'ENTITLEMENT_DISABLED',
      detail: 'Cloud sync is paused',
      action_url: 'https://folven.cn/pricing',
      action_label: 'Review plans',
    })).toEqual({
      code: 'ENTITLEMENT_DISABLED',
      detail: 'Cloud sync is paused',
      actionUrl: 'https://folven.cn/pricing',
      actionLabel: 'Review plans',
    });
  });

  it('parses FastAPI nested payloads and removes untrusted action URLs', () => {
    expect(parseServerActionPayload({ detail: {
      code: 'UPGRADE_REQUIRED',
      message: 'Please review your plan',
      action_url: 'https://attacker.example/pay',
      action_label: 'Pay',
    } }, 'https://daily.example.zj.cn')).toEqual({
      code: 'UPGRADE_REQUIRED',
      detail: 'Please review your plan',
      actionUrl: undefined,
      actionLabel: 'Pay',
    });
  });

  it('parses WebSocket JSON and plain text while ignoring HTML', () => {
    expect(parseServerActionPayload('{"code":"LIMIT","message":"Try later"}')).toMatchObject({ code: 'LIMIT', detail: 'Try later' });
    expect(parseServerActionPayload('  Cloud sync is paused  ')).toMatchObject({ detail: 'Cloud sync is paused' });
    expect(parseServerActionPayload('<html><body>proxy error</body></html>')).toEqual({ detail: undefined });
  });

  it('creates source-tagged restrictions and identifies restriction HTTP statuses', () => {
    expect(isCloudRestrictionHttpStatus(402)).toBe(true);
    expect(isCloudRestrictionHttpStatus(403)).toBe(true);
    expect(isCloudRestrictionHttpStatus(426)).toBe(true);
    expect(isCloudRestrictionHttpStatus(429)).toBe(false);
    expect(createHttpSyncRestriction(new ApiError(402, { detail: 'Plan limit' }))).toMatchObject({ source: 'http', status: 402, detail: 'Plan limit' });
    expect(createWsSyncRestriction(4426, 'Upgrade needed')).toMatchObject({ source: 'ws', status: 4426, detail: 'Upgrade needed' });
  });
});
