/**
 * Turns a recorded key press into the accelerator string stored in settings.
 *
 * @module
 */

/** Keys whose `KeyboardEvent.key` changes with Shift or Alt, by `KeyboardEvent.code`. */
const PUNCTUATION_BY_CODE: Record<string, string> = {
  Semicolon: ';',
  Equal: '=',
  Comma: ',',
  Minus: '-',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  BracketLeft: '[',
  Backslash: '\\',
  BracketRight: ']',
  Quote: "'",
};

/** Other keys the hotkey driver knows, spelled the same in both. */
const NAMED_KEY =
  /^(Backspace|Tab|Enter|Space|PageUp|PageDown|End|Home|Arrow(Left|Up|Right|Down)|Insert|Delete|Numpad(\d|Multiply|Add|Subtract|Decimal|Divide|Enter))$/;

function keyName(ev: KeyboardEvent): string | null {
  if (/^F([1-9]|1\d|2[0-4])$/.test(ev.key)) return ev.key;
  if (NAMED_KEY.test(ev.code)) return ev.code;
  // Letters follow the keyboard layout, unless a modifier turned them into another character
  if (/^[a-z]$/i.test(ev.key)) return ev.key.toUpperCase();
  return ev.code.match(/^(?:Key([A-Z])|Digit(\d))$/)?.slice(1).find(Boolean) ?? PUNCTUATION_BY_CODE[ev.code] ?? null;
}

/**
 * Builds the accelerator of a key press, or `null` when it cannot be a hotkey: a key the driver
 * does not know, or a key without Ctrl, Alt or Meta, which would also fire while typing in chat.
 *
 * @param ev - The `keydown` event.
 * @returns For example `Ctrl+Shift+1` or `F9`.
 */
export function keyEventToAccelerator(ev: KeyboardEvent): string | null {
  const key = keyName(ev);
  if (!key) return null;
  const isFunctionKey = /^F\d+$/.test(key);
  if (!isFunctionKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey) return null;

  const parts: string[] = [];
  if (ev.ctrlKey) parts.push('Ctrl');
  if (ev.altKey) parts.push('Alt');
  if (ev.shiftKey) parts.push('Shift');
  if (ev.metaKey) parts.push('Meta');
  return [...parts, key].join('+');
}
