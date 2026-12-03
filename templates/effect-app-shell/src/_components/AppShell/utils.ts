/** Mod+\ (⌘\ or Ctrl+\). Alt or Shift held means a different shortcut. */
export function isToggleShortcut(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    (event.key === '\\' || event.code === 'Backslash')
  );
}

/** Shortcut text for tooltips: ⌘\ on Apple platforms, Ctrl+\ elsewhere. */
export function shortcutLabel(userAgent: string): string {
  return /Mac|iPhone|iPad/.test(userAgent) ? '⌘\\' : 'Ctrl+\\';
}

/** A persisted choice wins over an explicit default and the viewport. */
export function initialCollapsed({
  stored, defaultCollapsed, narrow,
}: { stored: string | null; defaultCollapsed?: boolean | undefined; narrow: boolean }): boolean {
  if (stored === 'collapsed') return true;
  if (stored === 'expanded') return false;
  return defaultCollapsed ?? narrow;
}
