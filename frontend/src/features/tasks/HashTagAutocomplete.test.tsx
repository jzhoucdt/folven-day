import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import { useHashTagAutocomplete, type HashTagOption } from './HashTagAutocomplete';

const sampleTags: HashTagOption[] = [
  { id: 'tag-1', label: 'work', color: '#3b82f6' },
  { id: 'tag-2', label: 'workout', color: '#10b981' },
];

function AutocompleteHarness({
  initialValue = '',
  tags = sampleTags,
  onSelectTag,
  onValueChangeSpy,
}: {
  initialValue?: string;
  tags?: HashTagOption[];
  onSelectTag: (name: string, nextValue: string) => void;
  onValueChangeSpy?: (next: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  const hash = useHashTagAutocomplete<HTMLInputElement>({
    value,
    tags,
    onValueChange: (next) => {
      setValue(next);
      onValueChangeSpy?.(next);
    },
    onSelectTag,
  });

  return (
    <div className="relative">
      <input
        ref={hash.ref}
        aria-label="Task title"
        value={value}
        {...hash.bind}
      />
      {hash.popover}
    </div>
  );
}

describe('HashTagAutocomplete pointer cancellation (WCAG 2.2 SC 2.5.2)', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
    vi.restoreAllMocks();
  });

  function openSuggestions(text: string, onSelectTag = vi.fn(), onValueChangeSpy = vi.fn()) {
    render(
      <AutocompleteHarness
        initialValue=""
        onSelectTag={onSelectTag}
        onValueChangeSpy={onValueChangeSpy}
      />,
    );
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Task title' });
    input.focus();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: text } });
    input.setSelectionRange(text.length, text.length);
    fireEvent.select(input);
    onValueChangeSpy.mockClear();
    return { input, onSelectTag, onValueChangeSpy };
  }

  it('does not select or strip #query on mouseDown/pointerDown alone and keeps input focused', () => {
    const { input, onSelectTag, onValueChangeSpy } = openSuggestions('Ship release #wor');
    const option = screen.getByRole('option', { name: 'work' });

    fireEvent.pointerDown(option);
    const mouseDownNotCanceled = fireEvent.mouseDown(option);

    expect(mouseDownNotCanceled).toBe(false); // preventDefault() called to prevent input blur
    expect(document.activeElement).toBe(input);
    expect(onSelectTag).not.toHaveBeenCalled();
    expect(onValueChangeSpy).not.toHaveBeenCalled();
    expect(input.value).toBe('Ship release #wor');
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('aborts tag creation when pressing down on create option and dragging off without clicking it', () => {
    const { input, onSelectTag, onValueChangeSpy } = openSuggestions('Draft #brandnew');
    const createOption = screen.getByRole('option', { name: /brandnew/i });

    fireEvent.pointerDown(createOption);
    fireEvent.mouseDown(createOption);
    fireEvent.pointerCancel(createOption);
    fireEvent.pointerUp(document.body);

    expect(onSelectTag).not.toHaveBeenCalled();
    expect(onValueChangeSpy).not.toHaveBeenCalled();
    expect(input.value).toBe('Draft #brandnew');
  });

  it('selects an existing tag on click after pointerDown and restores focus and caret position', () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    const { input, onSelectTag } = openSuggestions('Ship release #wor');
    const option = screen.getByRole('option', { name: 'work' });

    fireEvent.pointerDown(option);
    fireEvent.mouseDown(option);
    expect(onSelectTag).not.toHaveBeenCalled();

    fireEvent.click(option);

    expect(onSelectTag).toHaveBeenCalledExactlyOnceWith('work', 'Ship release');
    expect(input.value).toBe('Ship release');

    input.blur();
    for (const cb of rafCallbacks) cb(0);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe('Ship release'.length);
    expect(input.selectionEnd).toBe('Ship release'.length);
  });

  it('creates a new tag on click after pointerDown', () => {
    const { input, onSelectTag } = openSuggestions('Draft #brandnew');
    const createOption = screen.getByRole('option', { name: /brandnew/i });

    fireEvent.pointerDown(createOption);
    fireEvent.mouseDown(createOption);
    fireEvent.click(createOption);

    expect(onSelectTag).toHaveBeenCalledExactlyOnceWith('brandnew', 'Draft');
    expect(input.value).toBe('Draft');
  });
});
