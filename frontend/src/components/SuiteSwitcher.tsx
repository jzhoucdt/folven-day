import { Check, ChevronDown } from 'lucide-react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useI18n, type ResolvedLocale } from '../i18n';
import { useInertFallback } from '../lib/domCompat';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';
import './suite-switcher.css';

const POPOVER_EASE = [0.22, 1, 0.36, 1] as const;

function SuiteSwitcherPopover({ className, children }: { className: string; children: ReactNode }) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const popoverRef = useRef<HTMLDivElement>(null);
  useInertFallback(popoverRef, !present);

  return (
    <motion.div
      ref={popoverRef}
      className={`${className}${present ? '' : ' pointer-events-none'}`}
      inert={!present || undefined}
      aria-hidden={!present || undefined}
      initial={reduced ? false : { opacity: 0, scale: 0.96, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
      transition={{ duration: reduced ? 0 : 0.14, ease: POPOVER_EASE }}
    >
      {children}
    </motion.div>
  );
}

function externalUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return;
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Ignore invalid configured URLs. */ }
}

const canvasInfoUrl = 'https://github.com/jzhoucdt/folven-canvas';

function canvasProtocolUrl(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    const reserved = ['http:', 'https:', 'javascript:', 'vbscript:', 'data:', 'file:', 'blob:', 'about:', 'tauri:', 'chrome:', 'edge:'];
    if (url.href.startsWith(`${url.protocol}//`) && !reserved.includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Ignore invalid configured protocols. */ }
}

function withSuiteLanguage(href: string | undefined, locale: ResolvedLocale): string | undefined {
  if (!href) return undefined;
  const url = new URL(href);
  url.searchParams.set('lang', locale);
  return url.href;
}

interface SuiteApp {
  id: string;
  name: string;
  description: string;
  icon?: { light: string; dark: string };
  href?: string;
  action?: () => void;
  current?: boolean;
  externalAction?: boolean;
}

function configuredApps(value: string | undefined): SuiteApp[] {
  if (!value) return [];
  try {
    const entries: unknown = JSON.parse(value);
    if (!Array.isArray(entries)) return [];
    return entries.flatMap((entry: unknown, index) => {
      if (!entry || typeof entry !== 'object') return [];
      const app = entry as Record<string, unknown>;
      const href = externalUrl(app.url);
      if (typeof app.name !== 'string' || !app.name.trim() || !href) return [];
      return [{ id: `extra-${index}`, name: app.name, description: typeof app.description === 'string' ? app.description : '', href }];
    });
  } catch { return []; }
}

const extraApps = configuredApps(import.meta.env.VITE_SUITE_EXTRA_APPS_JSON);
const iconPair = (app: string) => ({
  light: `${import.meta.env.BASE_URL}icons/folven-${app}-glyph.svg`,
  dark: `${import.meta.env.BASE_URL}icons/folven-${app}-glyph-dark.svg`,
});

type SuiteSwitcherVariant = 'default' | 'rail' | 'inline';

export function SuiteSwitcher({ connected, onOpenSync, variant = 'default', onNavigate }: {
  connected: boolean;
  onOpenSync: () => void;
  variant?: SuiteSwitcherVariant;
  onNavigate?: () => void;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const idUrl = connected ? withSuiteLanguage(externalUrl(import.meta.env.VITE_SUITE_ID_URL), locale) : undefined;
  const canvasSetting = import.meta.env.VITE_SUITE_CANVAS_URL;
  const canvasUrl = withSuiteLanguage(
    externalUrl(canvasSetting) ?? canvasProtocolUrl(canvasSetting)
      ?? canvasProtocolUrl(import.meta.env.VITE_SUITE_CANVAS_PROTOCOL),
    locale,
  );
  const apps: SuiteApp[] = [
    { id: 'day', name: t('app.title'), description: t('suite.dayDescription'), icon: iconPair('day'), current: true },
    { id: 'canvas', name: t('suite.canvasName'), description: t(canvasUrl ? 'suite.canvasOpen' : 'suite.canvasLearn'), icon: iconPair('canvas'), href: canvasUrl ?? canvasInfoUrl, externalAction: true },
    { id: 'id', name: t('suite.idName'), description: t(connected ? 'suite.connectedDescription' : 'suite.localDescription'), icon: iconPair('mark'), href: idUrl, action: idUrl ? undefined : onOpenSync },
    ...extraApps.map((app) => ({ ...app, href: withSuiteLanguage(app.href, locale) })),
  ];
  const columns = apps.length >= 5 ? 2 : 1;
  const items = () => Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  useCloseTopOverlay(open, close);

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onOutside = (event: PointerEvent | MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('click', onOutside);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('click', onOutside);
    };
  }, [open]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      return;
    }
    const entries = items();
    const current = entries.indexOf(document.activeElement as HTMLElement);
    const offset = { ArrowUp: -columns, ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (offset === undefined && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1
      : current < 0 ? 0 : (current + offset! + entries.length) % entries.length;
    entries[next]?.focus();
  }

  const menuContent = <>
    <p>{t('suite.title')}</p>
    <div id={menuId} role="menu" aria-label={t('suite.title')} ref={menu} className="suite-switcher-menu">
      {apps.map((app) => {
        const content = <>
          {app.icon ? <>
            <img src={app.icon.light} alt="" width="30" height="30" className="folven-mark-light" />
            <img src={app.icon.dark} alt="" width="30" height="30" className="folven-mark-dark" />
          </> : <span className="suite-switcher-initial" aria-hidden="true">{Array.from(app.name)[0]}</span>}
          <span className="suite-switcher-copy"><strong>{app.name}</strong>
            {app.description && <span className={app.externalAction ? 'suite-switcher-action' : undefined}>{app.description}</span>}
          </span>
          {app.current && <Check size={13} aria-label={t('suite.current')} />}
        </>;
        return app.href
          ? <a key={app.id} role="menuitem" href={app.href} className="suite-switcher-item"
            aria-label={app.externalAction ? `${app.name} ${app.description}` : undefined}
            target={app.externalAction ? '_blank' : undefined} rel={app.externalAction ? 'noopener noreferrer' : undefined}
            onClick={() => { close(); onNavigate?.(); }}>{content}</a>
          : <button key={app.id} type="button" role="menuitem" aria-current={app.current ? 'page' : undefined}
            aria-label={app.action ? `${app.name} ${app.description}` : undefined}
            className="suite-switcher-item" onClick={() => { close(); app.action?.(); onNavigate?.(); }}>{content}</button>;
      })}
    </div>
  </>;

  if (variant === 'inline') {
    return <section className="suite-switcher suite-switcher-inline" aria-label={t('suite.title')}>
      {menuContent}
    </section>;
  }

  return (
    <div className={`suite-switcher${variant === 'rail' ? ' suite-switcher-rail-trigger' : ''}`} ref={root} onKeyDown={navigate} onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
    }}>
      <button type="button" className="suite-switcher-trigger" ref={trigger} aria-label={t('suite.dayName')}
        aria-expanded={open} aria-haspopup="menu" aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)} onKeyDown={(event) => {
          if (!open && event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); }
        }}>
        <img src={iconPair('day').light} alt="" width={variant === 'rail' ? '30' : '28'} height={variant === 'rail' ? '30' : '28'} className="folven-mark-light" />
        <img src={iconPair('day').dark} alt="" width={variant === 'rail' ? '30' : '28'} height={variant === 'rail' ? '30' : '28'} className="folven-mark-dark" />
        {variant !== 'rail' && <><span className="suite-switcher-trigger-name">{t('suite.dayName')}</span><ChevronDown size={12} aria-hidden="true" /></>}
      </button>
      <AnimatePresence>
        {open && (
          <SuiteSwitcherPopover
            key="suite-switcher-popover"
            className={`suite-switcher-popover${variant === 'rail' ? ' suite-switcher-popover-rail' : ''}${columns === 2 ? ' suite-switcher-popover-grid' : ''}`}
          >
            {menuContent}
          </SuiteSwitcherPopover>
        )}
      </AnimatePresence>
    </div>
  );
}
