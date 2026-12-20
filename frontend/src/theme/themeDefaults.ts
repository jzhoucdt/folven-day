import { t } from '../i18n';
export type ThemeMode = 'light' | 'dark';

export const coreKeys = ['accent', 'canvas', 'sidebar', 'surface', 'text', 'border'] as const;
export const priorityKeys = ['priorityHigh', 'priorityMedium', 'priorityLow', 'priorityNone'] as const;
export const themeKeys = [...coreKeys, ...priorityKeys] as const;

export type ThemeKey = (typeof themeKeys)[number];
export type ThemeColors = Record<ThemeKey, string>;

/** Factory palette: must stay in sync with the :root / .dark tokens in index.css. */
export const defaultColors: Record<ThemeMode, ThemeColors> = {
  light: {
    accent: '#0A0A0A',
    canvas: '#FFFFFF',
    sidebar: '#F7F7F7',
    surface: '#FFFFFF',
    text: '#0A0A0A',
    border: '#EAEAEA',
    priorityHigh: '#E54D42',
    priorityMedium: '#F59E0B',
    priorityLow: '#5E8BC7',
    priorityNone: '#A9ADB6',
  },
  dark: {
    accent: '#ECEDEF',
    canvas: '#0F1012',
    sidebar: '#141518',
    surface: '#161719',
    text: '#ECEDEF',
    border: '#2E2F35',
    priorityHigh: '#F26B61',
    priorityMedium: '#FBBF24',
    priorityLow: '#6F9BD8',
    priorityNone: '#5D616C',
  },
};

export const themeLabels: Record<ThemeKey, string> = {
  get accent() { return t('settings.themeColors.accent'); },
  get canvas() { return t('settings.themeColors.canvas'); },
  get sidebar() { return t('settings.themeColors.sidebar'); },
  get surface() { return t('settings.themeColors.surface'); },
  get text() { return t('settings.themeColors.text'); },
  get border() { return t('settings.themeColors.border'); },
  get priorityHigh() { return t('settings.themeColors.priorityHigh'); },
  get priorityMedium() { return t('settings.themeColors.priorityMedium'); },
  get priorityLow() { return t('settings.themeColors.priorityLow'); },
  get priorityNone() { return t('settings.themeColors.priorityNone'); },
};

export interface AccentPreset {
  id: string;
  label: string;
  light: string;
  dark: string;
}

export const accentPresets: readonly AccentPreset[] = [
  { id: 'ceramic', get label() { return t('settings.themePresets.ceramic'); }, light: defaultColors.light.accent, dark: defaultColors.dark.accent },
  { id: 'indigo', get label() { return t('settings.themePresets.indigo'); }, light: '#5A4FD8', dark: '#8C84FF' },
  { id: 'sky', get label() { return t('settings.themePresets.sky'); }, light: '#2F6FED', dark: '#6EA2FF' },
  { id: 'teal', get label() { return t('settings.themePresets.teal'); }, light: '#0F8F8A', dark: '#3CC4BC' },
  { id: 'amber', get label() { return t('settings.themePresets.amber'); }, light: '#C2670A', dark: '#F5A524' },
  { id: 'rose', get label() { return t('settings.themePresets.rose'); }, light: '#D6336C', dark: '#FF7A9E' },
  { id: 'graphite', get label() { return t('settings.themePresets.graphite'); }, light: '#3F434B', dark: '#B8BDC7' },
] as const;
