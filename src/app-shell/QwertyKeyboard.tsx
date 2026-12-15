import React from 'react';
import styles from './ShortcutsModal.module.css';

interface KeyDef {
  readonly id: string;
  readonly label: string;
  readonly subLabel?: string;
  readonly flex?: number;
}

const MAIN_ROWS: readonly (readonly KeyDef[])[] = [
  [
    { id: 'Escape', label: 'Esc', flex: 1.1 },
    { id: 'F1', label: 'F1' },
    { id: 'F2', label: 'F2' },
    { id: 'F3', label: 'F3' },
    { id: 'F4', label: 'F4' },
    { id: 'F5', label: 'F5' },
    { id: 'F6', label: 'F6' },
    { id: 'F7', label: 'F7' },
    { id: 'F8', label: 'F8' },
    { id: 'F9', label: 'F9' },
    { id: 'F10', label: 'F10' },
    { id: 'F11', label: 'F11' },
    { id: 'F12', label: 'F12' },
  ],
  [
    { id: 'Backquote', label: '~' },
    { id: 'Digit1', label: '1' },
    { id: 'Digit2', label: '2' },
    { id: 'Digit3', label: '3' },
    { id: 'Digit4', label: '4' },
    { id: 'Digit5', label: '5' },
    { id: 'Digit6', label: '6' },
    { id: 'Digit7', label: '7' },
    { id: 'Digit8', label: '8' },
    { id: 'Digit9', label: '9' },
    { id: 'Digit0', label: '0' },
    { id: 'Minus', label: '-' },
    { id: 'Equal', label: '+' },
    { id: 'Backspace', label: 'Bksp', flex: 1.8 },
  ],
  [
    { id: 'Tab', label: 'Tab', flex: 1.4 },
    { id: 'Q', label: 'Q' },
    { id: 'W', label: 'W' },
    { id: 'E', label: 'E' },
    { id: 'R', label: 'R' },
    { id: 'T', label: 'T' },
    { id: 'Y', label: 'Y' },
    { id: 'U', label: 'U' },
    { id: 'I', label: 'I' },
    { id: 'O', label: 'O' },
    { id: 'P', label: 'P' },
    { id: 'BracketLeft', label: '[' },
    { id: 'BracketRight', label: ']' },
    { id: 'Backslash', label: '\\', flex: 1.4 },
  ],
  [
    { id: 'CapsLock', label: 'Caps', flex: 1.65 },
    { id: 'A', label: 'A' },
    { id: 'S', label: 'S' },
    { id: 'D', label: 'D' },
    { id: 'F', label: 'F' },
    { id: 'G', label: 'G' },
    { id: 'H', label: 'H' },
    { id: 'J', label: 'J' },
    { id: 'K', label: 'K' },
    { id: 'L', label: 'L' },
    { id: 'Semicolon', label: ';' },
    { id: 'Quote', label: "'" },
    { id: 'Enter', label: 'Enter', flex: 2.05 },
  ],
  [
    { id: 'Shift', label: 'Shift', flex: 2.2 },
    { id: 'Z', label: 'Z' },
    { id: 'X', label: 'X' },
    { id: 'C', label: 'C' },
    { id: 'V', label: 'V' },
    { id: 'B', label: 'B' },
    { id: 'N', label: 'N' },
    { id: 'M', label: 'M' },
    { id: 'Comma', label: ',' },
    { id: 'Period', label: '.' },
    { id: 'Slash', label: '/', subLabel: '?' },
    { id: 'Shift', label: 'Shift', flex: 2.5 },
  ],
  [
    { id: 'Ctrl', label: 'Ctrl', flex: 1.4 },
    { id: 'Meta', label: 'Win', flex: 1.1 },
    { id: 'Alt', label: 'Alt', flex: 1.25 },
    { id: 'Space', label: 'Space', flex: 5.8 },
    { id: 'Alt', label: 'Alt', flex: 1.25 },
    { id: 'Ctrl', label: 'Ctrl', flex: 1.4 },
  ],
];

const NAV_ROWS: readonly (readonly (KeyDef | null)[])[] = [
  [{ id: 'Delete', label: 'Del' }, { id: 'Home', label: 'Home' }],
  [{ id: 'End', label: 'End' }, null],
  [null, null],
  [null, { id: 'ArrowUp', label: '↑' }],
  [{ id: 'ArrowLeft', label: '←' }, { id: 'ArrowDown', label: '↓' }, { id: 'ArrowRight', label: '→' }],
];

interface QwertyKeyboardProps {
  readonly activeKeys: ReadonlySet<string>;
  readonly usedKeys: ReadonlySet<string>;
  readonly onHoverKey?: (keyId: string | null) => void;
}

export function QwertyKeyboard({
  activeKeys,
  usedKeys,
  onHoverKey,
}: QwertyKeyboardProps): React.ReactElement {
  const renderKey = (k: KeyDef, idx: number, isNav = false): React.ReactElement => {
    const isActive = activeKeys.has(k.id);
    const hasBinding = usedKeys.has(k.id);
    const cls = [
      styles.keyCap,
      isNav ? styles.navKey : '',
      hasBinding ? styles.keyBound : '',
      isActive ? styles.keyActive : '',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <div
        key={`${k.id}-${idx}`}
        className={cls}
        style={k.flex ? { flex: k.flex } : undefined}
        onMouseEnter={() => onHoverKey?.(k.id)}
        onMouseLeave={() => onHoverKey?.(null)}
      >
        <span>{k.label}</span>
        {k.subLabel && <span className={styles.keySub}>{k.subLabel}</span>}
      </div>
    );
  };

  return (
    <div className={styles.keyboardWrap}>
      <div className={styles.keyboardMain}>
        {MAIN_ROWS.map((row, rIdx) => (
          <div key={rIdx} className={rIdx === 0 ? styles.fnRow : styles.keyRow}>
            {row.map((k, kIdx) => renderKey(k, kIdx))}
          </div>
        ))}
      </div>
      <div className={styles.keyboardNav}>
        <div className={styles.navCluster}>
          <div className={styles.keyRow}>
            {NAV_ROWS[0]!.map((k, i) => (k ? renderKey(k, i, true) : <div key={i} className={styles.keySpacer} />))}
          </div>
          <div className={styles.keyRow}>
            {NAV_ROWS[1]!.map((k, i) => (k ? renderKey(k, i, true) : <div key={i} className={styles.keySpacer} />))}
          </div>
        </div>
        <div className={styles.arrowCluster}>
          <div className={styles.keyRow}>
            <div className={styles.keySpacer} />
            {renderKey(NAV_ROWS[3]![1]!, 1, true)}
            <div className={styles.keySpacer} />
          </div>
          <div className={styles.keyRow}>
            {NAV_ROWS[4]!.map((k, i) => (k ? renderKey(k, i, true) : null))}
          </div>
        </div>
      </div>
    </div>
  );
}
