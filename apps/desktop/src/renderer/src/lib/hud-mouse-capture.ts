/** The HUD widget that captured the mouse last, or `null` when none has it. */
let owner: object | null = null;

/**
 * Captures the mouse for a HUD widget, or gives it back to the game.
 *
 * Every widget watches the cursor on its own. When the cursor jumps from one widget to the next, the
 * old one may give the mouse back after the new one took it, so a release from a widget that no
 * longer owns the mouse is ignored.
 *
 * @param widget - Identity of the calling widget; the same object for every call.
 * @param element - The widget's element to capture the mouse, or `null` to give it back.
 */
export function setHudMouseCapture(widget: object, element: Element | null): void {
  if (element) {
    owner = widget;
    const r = element.getBoundingClientRect();
    void window.poetoolkit.setOverlayMousePassthrough(false, true, {
      x: Math.round(r.left),
      y: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
    });
    return;
  }
  if (owner && owner !== widget) return;
  owner = null;
  void window.poetoolkit.setOverlayMousePassthrough(true, true);
}
