import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TimelineClip } from '../../contracts';
import { useEditorStore } from '../../shared';
import styles from './TimelineClipItem.module.css';

interface ClipTakeBadgeProps {
  readonly clip: TimelineClip;
  readonly trackLocked: boolean;
}

export function ClipTakeBadge({
  clip,
  trackLocked,
}: ClipTakeBadgeProps): React.ReactElement | null {
  const dispatch = useEditorStore((s) => s.dispatch);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuPos) return;
    const onDown = (e: PointerEvent): void => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        btnRef.current &&
        !btnRef.current.contains(target)
      ) {
        setMenuPos(null);
      }
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMenuPos(null);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuPos]);

  const takes = clip.takes;
  if (!takes || takes.length <= 1) return null;
  const activeIdx = Math.max(0, Math.min(takes.length - 1, clip.activeTakeIndex ?? 0));

  const toggleMenu = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.currentTarget.blur();
    if (menuPos) {
      setMenuPos(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const estH = takes.length * 26 + 12;
    const left = Math.max(8, Math.min(window.innerWidth - 228, rect.left));
    const top =
      rect.bottom + 4 + estH > window.innerHeight
        ? Math.max(8, rect.top - estH - 4)
        : rect.bottom + 4;
    setMenuPos({ left, top });
  };

  return (
    <div
      className={styles.takeBadgeWrap}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={btnRef}
        type="button"
        className={styles.takeBadgeBtn}
        disabled={trackLocked}
        title={`Active take v${activeIdx + 1} of ${takes.length} ([ / ] to cycle)`}
        onClick={toggleMenu}
      >
        v{activeIdx + 1} ▾
      </button>
      {menuPos &&
        createPortal(
          <div
            ref={menuRef}
            className={styles.takeMenu}
            style={{ left: menuPos.left, top: menuPos.top }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {takes.map((take, idx) => (
              <button
                key={take.id}
                type="button"
                className={`${styles.takeMenuItem} ${idx === activeIdx ? styles.takeMenuItemActive : ''}`}
                onClick={() => {
                  dispatch({ type: 'switchClipTake', clipId: clip.id, takeIndex: idx });
                  setMenuPos(null);
                }}
              >
                <span>v{idx + 1}</span>
                <span className={styles.takeMenuName}>{take.name}</span>
              </button>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
