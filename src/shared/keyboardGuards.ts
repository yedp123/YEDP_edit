const TEXT_INPUT_TYPES = new Set([
  'text',
  'search',
  'number',
  'password',
  'email',
  'url',
  'tel',
]);

let openModalCount = 0;

export function registerOpenModal(): () => void {
  openModalCount += 1;
  return () => {
    openModalCount = Math.max(0, openModalCount - 1);
  };
}

export function isAnyModalOpen(): boolean {
  if (openModalCount > 0) return true;
  if (typeof document !== 'undefined') {
    return document.querySelector('[data-yedp-modal="true"]') !== null;
  }
  return false;
}

/**
 * Returns true only when keyboard focus is inside a text-editing control
 * (text/number inputs, textareas, contentEditable).
 */
export function isTextEditingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName === 'INPUT') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

export function isRangeSliderTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement && target.type.toLowerCase() === 'range';
}

export function isInteractiveSpaceTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.tagName === 'BUTTON' || target.tagName === 'SELECT') return true;
  if (target.tagName === 'INPUT') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return type === 'checkbox' || type === 'radio' || type === 'color' || type === 'button';
  }
  return false;
}

/**
 * Clears lingering focus from Inspector/toolbar controls when the user clicks
 * on a non-control canvas surface (e.g. a timeline clip, lane, ruler, or viewer).
 */
export function blurFocusedControlIfCanvasClick(target: EventTarget | null): void {
  if (typeof document === 'undefined') return;
  if (
    target instanceof HTMLElement &&
    target.closest('button, input, textarea, select, [contenteditable="true"]')
  ) {
    return;
  }
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) {
    active.blur();
  }
}
