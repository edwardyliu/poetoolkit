import { describe, expect, it } from 'vitest';
import { parseAccelerator } from '@poetoolkit/native-os';
import { UiohookKey } from 'uiohook-napi';
import { keyEventToAccelerator } from './accelerator';

function press(key: string, code: string, mods: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return { key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods } as KeyboardEvent;
}
const ctrl = { ctrlKey: true };
const ctrlShift = { ctrlKey: true, shiftKey: true };

describe('keyEventToAccelerator', () => {
  it.each([
    [press('d', 'KeyD', ctrl), 'Ctrl+D'],
    [press('!', 'Digit1', ctrlShift), 'Ctrl+Shift+1'],
    [press('`', 'Backquote', ctrl), 'Ctrl+`'],
    [press('+', 'Equal', ctrlShift), 'Ctrl+Shift+='],
    [press('\\', 'Backslash', ctrl), 'Ctrl+\\'],
    [press(' ', 'Space', ctrl), 'Ctrl+Space'],
    [press('1', 'Numpad1', ctrl), 'Ctrl+Numpad1'],
    [press('a', 'KeyQ', ctrl), 'Ctrl+A'], // AZERTY
    [press('å', 'KeyA', { altKey: true }), 'Alt+A'],
    [press('F9', 'F9', { shiftKey: true }), 'Shift+F9'],
    [press('F9', 'F9'), 'F9'],
  ])('records a binding the hotkey driver can resolve (%#)', (ev, expected) => {
    const accelerator = keyEventToAccelerator(ev);
    expect(accelerator).toBe(expected);
    expect(parseAccelerator(expected, UiohookKey as unknown as Record<string, number>).keycode).toBeDefined();
  });

  it('refuses keys that would fire while typing, and keys the driver does not know', () => {
    expect(keyEventToAccelerator(press('A', 'KeyA', { shiftKey: true }))).toBeNull();
    expect(keyEventToAccelerator(press('a', 'KeyA'))).toBeNull();
    expect(keyEventToAccelerator(press('Control', 'ControlLeft', ctrl))).toBeNull();
    expect(keyEventToAccelerator(press('AudioVolumeUp', 'AudioVolumeUp', ctrl))).toBeNull();
  });
});
