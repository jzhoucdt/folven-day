import { describe, expect, it } from 'vitest';
import { getDeviceKind, getSessionDeviceType } from './deviceKind';

describe('getSessionDeviceType', () => {
  it.each([
    ['DailyOS Desktop (Windows)', 'windows', 'pc'],
    ['DailyOS Web (Edge)', 'windows', 'web'],
    ['DailyOS Android', 'android', 'android'],
    ['DailyOS CLI', 'linux', 'cli'],
    ['Folven Day Desktop (macOS)', 'macos', 'pc'],
    ['Folven Day Web (Chrome)', 'windows', 'web'],
    ['Folven Day Android', 'android', 'android'],
    ['Folven Day CLI', 'linux', 'cli'],
  ] as const)('maps %s (%s) to %s', (deviceName, platform, expected) => {
    expect(getSessionDeviceType(deviceName, platform)).toBe(expected);
  });
});

describe('getDeviceKind', () => {
  it.each([
    ['android', 'phone'],
    ['iOS', 'phone'],
    ['Windows 11', 'desktop'],
    ['macOS', 'desktop'],
    ['linux', 'desktop'],
    ['web', 'browser'],
    ['Chrome', 'browser'],
  ] as const)('maps %s to %s', (platform, kind) => {
    expect(getDeviceKind(platform)).toBe(kind);
  });

  it('falls back to generic for unknown, empty or missing platforms', () => {
    expect(getDeviceKind('toaster-os')).toBe('generic');
    expect(getDeviceKind('')).toBe('generic');
    expect(getDeviceKind(undefined)).toBe('generic');
    expect(getDeviceKind(null)).toBe('generic');
  });
});
