// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import type { FocusSession } from '../../types/domain';

const motionState = vi.hoisted(() => ({
  reducedMotion: false,
}));

function stripMotionProps(props: Record<string, unknown>) {
  const {
    initial,
    animate,
    exit,
    transition,
    layout,
    layoutId,
    whileHover,
    whileTap,
    variants,
    ...rest
  } = props;
  const meta: Record<string, string | undefined> = {};
  if (initial !== undefined) meta['data-motion-initial'] = JSON.stringify(initial);
  if (animate !== undefined) meta['data-motion-animate'] = JSON.stringify(animate);
  if (exit !== undefined) meta['data-motion-exit'] = JSON.stringify(exit);
  if (transition !== undefined) meta['data-motion-transition'] = JSON.stringify(transition);
  if (layoutId !== undefined) meta['data-motion-layout-id'] = String(layoutId);
  return { ...rest, ...meta };
}

function makeMotionElement(tag: string) {
  return ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) =>
    createElement(tag, stripMotionProps(props), children);
}

vi.mock('motion/react', () => ({
  AnimatePresence: ({ children, mode, initial }: { children?: ReactNode; mode?: string; initial?: boolean }) => (
    <div data-testid="animate-presence" data-mode={mode ?? ''} data-initial={String(initial)}>
      {children}
    </div>
  ),
  LayoutGroup: ({ children }: { children?: ReactNode }) => <>{children}</>,
  motion: {
    circle: makeMotionElement('circle'),
    g: makeMotionElement('g'),
    span: makeMotionElement('span'),
    div: makeMotionElement('div'),
    button: makeMotionElement('button'),
  },
  useIsPresent: () => true,
}));

import { ProductionFocusView } from '../../components/FocusView';
import { FocusDial } from './FocusDial';
import { FocusStage } from './FocusStage';
import type { useFocusSession } from './useFocusSession';

type FocusController = ReturnType<typeof useFocusSession>;

const startIso = new Date(2026, 11, 7, 14, 0).toISOString();

function makeSession(overrides: Partial<FocusSession> = {}): FocusSession {
  return {
    id: 'session-1',
    userId: 'user-1',
    version: 1,
    createdAt: startIso,
    updatedAt: startIso,
    deletedAt: null,
    mode: 'pomodoro',
    status: 'running',
    plannedMinutes: 25,
    actualSeconds: 0,
    taskId: null,
    note: null,
    startedAt: startIso,
    endedAt: null,
    ...overrides,
  };
}

function makeController(overrides: Partial<FocusController> = {}): FocusController {
  return {
    active: undefined,
    sessions: [],
    busy: false,
    notice: '',
    toast: '',
    setNotice: vi.fn<FocusController['setNotice']>(),
    breakState: { active: false },
    completionState: null,
    start: vi.fn(async () => {}),
    togglePaused: vi.fn(async () => {}),
    finish: vi.fn(async () => true),
    abandon: vi.fn(async () => true),
    updateNote: vi.fn(async () => true),
    linkTask: vi.fn(),
    startBreak: vi.fn(),
    toggleBreakPaused: vi.fn(),
    skipBreak: vi.fn(),
    dismissCompletion: vi.fn(),
    ...overrides,
  };
}

function parseJsonAttr(el: Element | null, attr: string) {
  expect(el).not.toBeNull();
  const raw = el?.getAttribute(attr) ?? null;
  expect(raw).not.toBeNull();
  return JSON.parse(raw ?? 'null');
}

describe('FocusDial motion synchronization', () => {
  beforeEach(() => {
    motionState.reducedMotion = false;
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' && motionState.reducedMotion,
    })));
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useI18nStore.getState().setLanguage('system');
  });

  it('synchronizes dial-arc strokeDashoffset and head dot rotation with a shared transition on every tick', () => {
    const size = 256;
    const center = size / 2;
    const radius = center - 10;
    const circumference = 2 * Math.PI * radius;

    const { rerender } = render(
      <FocusDial
        mode="pomodoro"
        seconds={1500}
        plannedMinutes={25}
        active={true}
        paused={false}
        size={size}
        onChangeMinutes={vi.fn()}
      />
    );

    const arc = screen.getByTestId('dial-arc');
    const headGroup = screen.getByTestId('dial-head-group');
    const headDot = screen.getByTestId('dial-head');

    // No legacy CSS transition on stroke-dashoffset
    expect(arc.getAttribute('class') ?? '').not.toContain('transition-[stroke-dashoffset]');
    expect(arc.getAttribute('data-motion-initial')).toBe('false');
    expect(headGroup.getAttribute('data-motion-initial')).toBe('false');

    // Head dot is anchored at top (center, center - radius) inside the rotated group
    expect(Number(headDot.getAttribute('cx'))).toBe(center);
    expect(Number(headDot.getAttribute('cy'))).toBe(center - radius);
    expect((headGroup as unknown as SVGElement).style.transformBox).toBe('view-box');

    // Shared transition config
    const expectedTransition = { duration: 0.5, ease: 'easeOut' };
    expect(parseJsonAttr(arc, 'data-motion-transition')).toEqual(expectedTransition);
    expect(parseJsonAttr(headGroup, 'data-motion-transition')).toEqual(expectedTransition);

    // At 0% progress
    expect(parseJsonAttr(arc, 'data-motion-animate').strokeDashoffset).toBeCloseTo(circumference);
    expect(parseJsonAttr(headGroup, 'data-motion-animate').rotate).toBeCloseTo(0);

    // Advance to 50% progress (750s left of 1500s)
    rerender(
      <FocusDial
        mode="pomodoro"
        seconds={750}
        plannedMinutes={25}
        active={true}
        paused={false}
        size={size}
        onChangeMinutes={vi.fn()}
      />
    );

    expect(parseJsonAttr(arc, 'data-motion-animate').strokeDashoffset).toBeCloseTo(circumference * 0.5);
    expect(parseJsonAttr(headGroup, 'data-motion-animate').rotate).toBeCloseTo(180);

    // Reset when session ends
    rerender(
      <FocusDial
        mode="pomodoro"
        seconds={1500}
        plannedMinutes={25}
        active={false}
        paused={false}
        size={size}
        onChangeMinutes={vi.fn()}
      />
    );

    expect(parseJsonAttr(arc, 'data-motion-animate').strokeDashoffset).toBeCloseTo(circumference);
    expect(screen.queryByTestId('dial-head-group')).toBeNull();
  });

  it('preserves 60 stopwatch ticks when switched to stopwatch mode', () => {
    const { container } = render(
      <FocusDial
        mode="stopwatch"
        seconds={14}
        plannedMinutes={25}
        active={true}
        paused={false}
        onChangeMinutes={vi.fn()}
      />
    );

    expect(screen.queryByTestId('dial-arc')).toBeNull();
    const ticks = container.querySelectorAll('svg line[data-lit]');
    expect(ticks.length).toBe(60);
    const litTicks = container.querySelectorAll('svg line[data-lit="true"]');
    expect(litTicks.length).toBe(15);
  });

  it('uses zero-duration transition when useReducedMotion() is true', () => {
    motionState.reducedMotion = true;

    render(
      <FocusDial
        mode="pomodoro"
        seconds={750}
        plannedMinutes={25}
        active={true}
        paused={false}
        onChangeMinutes={vi.fn()}
      />
    );

    const arc = screen.getByTestId('dial-arc');
    const headGroup = screen.getByTestId('dial-head-group');
    expect(parseJsonAttr(arc, 'data-motion-transition')).toEqual({ duration: 0, ease: 'easeOut' });
    expect(parseJsonAttr(headGroup, 'data-motion-transition')).toEqual({ duration: 0, ease: 'easeOut' });
  });
});

describe('FocusStage mode pill and lock state', () => {
  beforeEach(() => {
    motionState.reducedMotion = false;
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' && motionState.reducedMotion,
    })));
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useI18nStore.getState().setLanguage('system');
  });

  function renderStage(overrides: Partial<ComponentProps<typeof FocusStage>> = {}) {
    const props: ComponentProps<typeof FocusStage> = {
      mode: 'pomodoro',
      onChangeMode: vi.fn(),
      seconds: 1500,
      plannedMinutes: 25,
      onChangeMinutes: vi.fn(),
      hasSession: false,
      running: false,
      busy: false,
      tasks: [],
      habits: [],
      target: null,
      onPickTarget: vi.fn(),
      onToggleRun: vi.fn(),
      onFinish: vi.fn(),
      onAbandon: vi.fn(),
      onAddManual: vi.fn(),
      ...overrides,
    };
    return { ...render(<FocusStage {...props} />), props };
  }

  it('renders a shared layoutId="focus-mode-pill" inside the selected mode button and moves it on mode change', () => {
    const onChangeMode = vi.fn();
    const { rerender, props } = renderStage({ mode: 'pomodoro', onChangeMode });

    const pomodoroBtn = screen.getByRole('button', { name: 'Pomodoro' });
    const stopwatchBtn = screen.getByRole('button', { name: 'Stopwatch' });

    const pillInPomodoro = pomodoroBtn.querySelector('[data-motion-layout-id="focus-mode-pill"]');
    expect(pillInPomodoro).not.toBeNull();
    expect(pillInPomodoro?.getAttribute('aria-hidden')).toBe('true');
    expect(stopwatchBtn.querySelector('[data-motion-layout-id="focus-mode-pill"]')).toBeNull();
    expect(parseJsonAttr(pillInPomodoro, 'data-motion-transition')).toEqual({
      type: 'spring',
      stiffness: 420,
      damping: 32,
    });

    fireEvent.click(stopwatchBtn);
    expect(onChangeMode).toHaveBeenCalledWith('stopwatch');

    rerender(<FocusStage {...props} mode="stopwatch" />);

    expect(pomodoroBtn.querySelector('[data-motion-layout-id="focus-mode-pill"]')).toBeNull();
    const pillInStopwatch = stopwatchBtn.querySelector('[data-motion-layout-id="focus-mode-pill"]');
    expect(pillInStopwatch).not.toBeNull();
    expect(pillInStopwatch?.getAttribute('aria-hidden')).toBe('true');
  });

  it('blocks mode changes when hasSession or busy is true', () => {
    const onChangeMode = vi.fn();
    const { rerender, props } = renderStage({ hasSession: true, onChangeMode });

    const pomodoroBtn = screen.getByRole('button', { name: 'Pomodoro' }) as HTMLButtonElement;
    const stopwatchBtn = screen.getByRole('button', { name: 'Stopwatch' }) as HTMLButtonElement;

    expect(pomodoroBtn.disabled).toBe(true);
    expect(stopwatchBtn.disabled).toBe(true);
    fireEvent.click(stopwatchBtn);
    expect(onChangeMode).not.toHaveBeenCalled();

    rerender(<FocusStage {...props} hasSession={false} busy={true} />);
    expect(pomodoroBtn.disabled).toBe(true);
    expect(stopwatchBtn.disabled).toBe(true);
  });

  it('snaps focus-mode-pill immediately when useReducedMotion() is true', () => {
    motionState.reducedMotion = true;
    renderStage({ mode: 'pomodoro' });

    const pomodoroBtn = screen.getByRole('button', { name: 'Pomodoro' });
    const pill = pomodoroBtn.querySelector('span[aria-hidden="true"]');
    expect(pill).not.toBeNull();
    expect(pill?.hasAttribute('data-motion-layout-id')).toBe(false);
    expect(parseJsonAttr(pill, 'data-motion-transition')).toEqual({ duration: 0 });
  });
});

describe('ProductionFocusView state transitions', () => {
  beforeEach(() => {
    motionState.reducedMotion = false;
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' && motionState.reducedMotion,
    })));
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useI18nStore.getState().setLanguage('system');
  });

  it('switches between overview, live, and break views inside AnimatePresence mode="wait" initial={false}', () => {
    const controller = makeController();
    const { rerender } = render(
      <ProductionFocusView controller={controller} tasks={[]} habits={[]} />
    );

    // Both AnimatePresence wrappers use mode="wait" and initial={false}
    const presences = screen.getAllByTestId('animate-presence');
    const waitPresences = presences.filter(
      (el) => el.getAttribute('data-mode') === 'wait' && el.getAttribute('data-initial') === 'false'
    );
    expect(waitPresences.length).toBe(2);

    // Overview pane is shown when no active session
    expect(screen.getByText('Overview')).toBeTruthy();
    expect(screen.queryByTestId('live-block')).toBeNull();

    // Switch to live session
    const liveController = makeController({ active: makeSession() });
    rerender(<ProductionFocusView controller={liveController} tasks={[]} habits={[]} />);

    expect(screen.getByTestId('live-block')).toBeTruthy();
    expect(screen.queryByText('Overview')).toBeNull();

    // Switch to break view
    const breakController = makeController({
      breakState: {
        active: true,
        startedAt: Date.now(),
        plannedMinutes: 5,
        paused: false,
        pausedAt: null,
        totalPausedMs: 0,
      },
    });
    rerender(<ProductionFocusView controller={breakController} tasks={[]} habits={[]} />);

    expect(screen.getByText('Break time')).toBeTruthy();
    expect(screen.queryByTestId('live-block')).toBeNull();
  });

  it('keeps modals outside the animated view branches', () => {
    const controller = makeController({
      completionState: {
        sessionId: 'session-1',
        title: 'Deep work',
        duration: '25 min',
      },
    });
    render(<ProductionFocusView controller={controller} tasks={[]} habits={[]} />);

    // Completion modal renders outside the top-level AnimatePresence wrapper
    const [topPresence] = screen.getAllByTestId('animate-presence');
    expect(topPresence).toBeDefined();
    if (topPresence) {
      expect(within(topPresence).queryByText('Skip break')).toBeNull();
    }
    expect(screen.getByText('Skip break')).toBeTruthy();
  });

  it('switches panes immediately under reduced motion', () => {
    motionState.reducedMotion = true;
    const { rerender } = render(<ProductionFocusView controller={makeController()} tasks={[]} habits={[]} />);
    expect(screen.queryAllByTestId('animate-presence').filter((el) => el.getAttribute('data-mode') === 'wait')).toHaveLength(0);
    expect(screen.getByText('Overview')).toBeTruthy();

    rerender(<ProductionFocusView controller={makeController({ active: makeSession() })} tasks={[]} habits={[]} />);
    expect(screen.getByTestId('live-block')).toBeTruthy();
    expect(screen.queryByText('Overview')).toBeNull();
  });

  it('starts no polling interval for a paused break', () => {
    const setInterval = vi.spyOn(window, 'setInterval');
    const controller = makeController({
      breakState: { active: true, startedAt: Date.now() - 5000, plannedMinutes: 5, paused: true, pausedAt: Date.now(), totalPausedMs: 0 },
    });
    render(<ProductionFocusView controller={controller} tasks={[]} habits={[]} />);
    expect(screen.getByText('Break time')).toBeTruthy();
    expect(setInterval).not.toHaveBeenCalled();
  });
});
