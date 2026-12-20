import { describe, expect, it } from 'vitest';
import { evaluateSelfHostedUpdateGate } from './desktopUpdater';

describe('evaluateSelfHostedUpdateGate', () => {
  it('blocks a self-hosted server below the required version', () => {
    expect(evaluateSelfHostedUpdateGate({ syncMode: 'self-hosted', serverVersion: '0.2.7', minServerVersion: '0.2.8' }))
      .toEqual({ allowed: false, reason: 'server-too-old', minServerVersion: '0.2.8', serverVersion: '0.2.7' });
  });

  it('blocks a legacy or unknown self-hosted server', () => {
    expect(evaluateSelfHostedUpdateGate({ syncMode: 'self-hosted', serverVersion: null, serverLegacy: true, minServerVersion: '0.2.8' }))
      .toEqual({ allowed: false, reason: 'server-too-old', minServerVersion: '0.2.8', serverVersion: null });
  });

  it('allows compatible self-hosted, local and cloud modes', () => {
    expect(evaluateSelfHostedUpdateGate({ syncMode: 'self-hosted', serverVersion: 'v0.2.8', minServerVersion: '0.2.8' })).toEqual({ allowed: true });
    expect(evaluateSelfHostedUpdateGate({ syncMode: 'local', serverVersion: null, minServerVersion: '9.0.0' })).toEqual({ allowed: true });
    expect(evaluateSelfHostedUpdateGate({ syncMode: 'cloud', serverVersion: null, minServerVersion: '9.0.0' })).toEqual({ allowed: true });
  });
});
