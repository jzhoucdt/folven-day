import { isTauri, openExternalActionUrl as openTauriExternalActionUrl } from '../native/tauriBridge';

const multiPartPublicSuffixes = new Set([
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn', 'mil.cn', 'zj.cn', 'bj.cn', 'sh.cn', 'tj.cn', 'cq.cn',
  'he.cn', 'sx.cn', 'nm.cn', 'ln.cn', 'jl.cn', 'hl.cn', 'js.cn', 'ah.cn', 'fj.cn', 'jx.cn', 'sd.cn', 'ha.cn',
  'hb.cn', 'hn.cn', 'gd.cn', 'gx.cn', 'hi.cn', 'sc.cn', 'gz.cn', 'yn.cn', 'xz.cn', 'sn.cn', 'gs.cn', 'qh.cn',
  'nx.cn', 'xj.cn', 'tw.cn', 'hk.cn', 'mo.cn', 'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk',
  'co.jp', 'ne.jp', 'or.jp', 'go.jp', 'ac.jp', 'ed.jp', 'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'com.hk', 'edu.hk', 'gov.hk', 'org.hk', 'net.hk', 'com.tw', 'org.tw', 'edu.tw', 'gov.tw', 'net.tw',
  'com.sg', 'org.sg', 'edu.sg', 'gov.sg', 'co.kr', 'or.kr', 'go.kr', 'ac.kr', 'com.br', 'org.br', 'co.nz',
  'co.in', 'com.mx', 'com.my', 'co.za', 'com.tr', 'eu.org',
]);

function isIpLiteral(hostname: string): boolean {
  if (hostname.startsWith('[') && hostname.endsWith(']')) return true;
  const pieces = hostname.split('.');
  return pieces.length === 4 && pieces.every((piece) => /^\d{1,3}$/.test(piece) && Number(piece) <= 255);
}

export function getRegistrableDomain(hostname: string): string | null {
  const host = hostname.trim().replace(/\.$/, '').toLowerCase();
  if (!host || isIpLiteral(host)) return null;
  const labels = host.split('.');
  if (labels.length < 2 || labels.some((label) => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return null;
  const suffix = labels.slice(-2).join('.');
  if (multiPartPublicSuffixes.has(suffix)) return labels.length >= 3 ? labels.slice(-3).join('.') : null;
  return labels.slice(-2).join('.');
}

function isTrustedGithubPath(pathname: string): boolean {
  const path = pathname.toLowerCase();
  return !/%(?:2f|5c|2e)/i.test(path) && !path.includes('..') &&
    (path === '/jzhoucdt/folven-day' || path.startsWith('/jzhoucdt/folven-day/'));
}

export function validateExternalActionUrl(rawUrl: unknown, syncServerBaseUrl?: string | null): string | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || /[\s\x00-\x1f\x7f\\]/.test(rawUrl)) return null;
  let url: URL;
  try { url = new URL(rawUrl.trim()); } catch { return null; }
  if (url.username || url.password) return null;
  const rawTargetHost = url.hostname.toLowerCase();
  const targetHost = rawTargetHost.replace(/\.$/, '');
  const localHttp = url.protocol === 'http:' && (rawTargetHost === 'localhost' || rawTargetHost === '127.0.0.1');
  if (url.protocol !== 'https:' && !localHttp) return null;

  let sameServerRoot = false;
  if (syncServerBaseUrl) {
    try {
      const server = new URL(syncServerBaseUrl);
      if (server.protocol === 'http:' || server.protocol === 'https:') {
        const serverHost = server.hostname.toLowerCase().replace(/\.$/, '');
        const targetRoot = getRegistrableDomain(targetHost);
        const serverRoot = getRegistrableDomain(serverHost);
        sameServerRoot = targetHost === serverHost || Boolean(targetRoot && serverRoot && targetRoot === serverRoot);
      }
    } catch { /* An unavailable base URL contributes no trusted hosts. */ }
  }
  const trustedFolven = targetHost === 'folven.cn' || targetHost.endsWith('.folven.cn');
  const trustedGithub = targetHost === 'github.com' && isTrustedGithubPath(url.pathname);
  if (!sameServerRoot && !trustedFolven && !trustedGithub) return null;
  return url.href;
}

export async function openExternalActionUrl(rawUrl: unknown, syncServerBaseUrl?: string | null): Promise<boolean> {
  const validated = validateExternalActionUrl(rawUrl, syncServerBaseUrl);
  if (!validated) return false;
  try {
    if (isTauri()) {
      await openTauriExternalActionUrl(validated, syncServerBaseUrl ?? undefined);
    } else {
      if (typeof globalThis.open !== 'function') return false;
      globalThis.open(validated, '_blank', 'noopener,noreferrer');
    }
    return true;
  } catch {
    return false;
  }
}
