import { describe, expect, test } from 'bun:test';
import { initialCollapsed, isToggleShortcut, shortcutLabel } from './shortcut.ts';

describe('isToggleShortcut', () => {
  const press = (event: Partial<Parameters<typeof isToggleShortcut>[0]>) =>
    isToggleShortcut({
      key: '\\',
      code: 'Backslash',
      meta: false,
      ctrl: false,
      alt: false,
      shift: false,
      ...event,
    });

  test('accepts ⌘\\ and Ctrl+\\, by character or by physical key', () => {
    expect(press({ meta: true })).toBe(true);
    expect(press({ ctrl: true })).toBe(true);
    expect(press({ ctrl: true, key: '#' })).toBe(true);
    expect(press({ meta: true, code: 'IntlBackslash' })).toBe(true);
  });

  test('rejects a bare backslash, Alt or Shift combos, and other keys', () => {
    expect(press({})).toBe(false);
    expect(press({ meta: true, shift: true })).toBe(false);
    expect(press({ ctrl: true, alt: true })).toBe(false);
    expect(press({ meta: true, key: 'b', code: 'KeyB' })).toBe(false);
  });
});

test('shortcutLabel shows ⌘ on Apple platforms and Ctrl elsewhere', () => {
  expect(shortcutLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15')).toBe('⌘\\');
  expect(shortcutLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('⌘\\');
  expect(shortcutLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Ctrl+\\');
  expect(shortcutLabel('')).toBe('Ctrl+\\');
});

test('initialCollapsed takes the stored choice, then defaultCollapsed, then the viewport', () => {
  expect(initialCollapsed({ stored: 'collapsed', defaultCollapsed: false, narrow: false })).toBe(true);
  expect(initialCollapsed({ stored: 'expanded', narrow: true })).toBe(false);
  expect(initialCollapsed({ stored: 'junk', defaultCollapsed: false, narrow: true })).toBe(false);
  expect(initialCollapsed({ stored: null, narrow: true })).toBe(true);
  expect(initialCollapsed({ stored: null, narrow: false })).toBe(false);
});
