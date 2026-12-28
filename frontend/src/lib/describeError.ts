import { t } from '../i18n';
import { clampUserError, formatNetworkOrUserError, formatUserError } from './formatUserError';

export function describeError(error: unknown): string {
  const networkMessage = formatNetworkOrUserError(error);
  if (networkMessage) return networkMessage;
  if (error && typeof error === 'object' && 'body' in error) {
    const { status, body } = error as { status?: unknown; body: unknown };
    return formatUserError(typeof status === 'number' ? status : undefined, body);
  }
  return clampUserError(error instanceof Error ? error.message : t('runtime.offline'));
}
