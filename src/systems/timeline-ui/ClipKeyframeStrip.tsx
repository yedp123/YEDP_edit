import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatablePropertyKey,
  KeyframeEasing,
  RationalFps,
  Ticks,
  TimelineClip,
} from '../../contracts';
import { TimelineTool, useEditorStore } from '../../shared';
import { computeSnappedClipKeyframeOffset, keyframeTimeToTimelineTicks } from '../core';
import { transportClock } from '../playback-engine';
import { ticksToPx } from './timelineGeometry';
import styles from './ClipKeyframeStrip.module.css';

interface KeyframeGroupItem {
  readonly property: AnimatablePropertyKey;
  readonly sourceOffsetTicks: Ticks;
}

interface KeyframeGroup {
  readonly timelineTicks: Ticks;
  readonly easing: KeyframeEasing;
  readonly items: readonly KeyframeGroupItem[];
}

interface ClipKeyframeStripProps {
  readonly clip: TimelineClip;
  readonly trackLocked?: boolean;
  readonly activeTool?: TimelineTool;
  readonly pxPerSec: number;
  readonly fps: RationalFps;
}

export function ClipKeyframeStrip({
  clip,
  trackLocked = false,
  activeTool = 'select',
  pxPerSec,
  fps,
}: ClipKeyframeStripProps): React.ReactElement | null {
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const [selectedTimelineTicks, setSelectedTimelineTicks] = useState<Ticks | null>(null);
  const [menuState, setMenuState] = useState<{
    x: number;
    y: number;
    group: KeyframeGroup;
  } | null>(null);

  const groups = useMemo((): KeyframeGroup[] => {
    const map = new Map<Ticks, { easing: KeyframeEasing; items: KeyframeGroupItem[] }>();
    const kf = clip.keyframes;
    if (kf) {
      for (const [prop, list] of Object.entries(kf)) {
        if (!list) continue;
        const propKey = prop as AnimatablePropertyKey;
        for (const pt of list) {
          const tlTicks = keyframeTimeToTimelineTicks(clip, pt.sourceOffsetTicks, propKey);
          const existing = map.get(tlTicks);
          if (existing) {
            existing.items.push({ property: propKey, sourceOffsetTicks: pt.sourceOffsetTicks });
          } else {
            map.set(tlTicks, {
              easing: pt.easing,
              items: [{ property: propKey, sourceOffsetTicks: pt.sourceOffsetTicks }],
            });
          }
        }
      }
    }
    return Array.from(map.entries())
      .map(([timelineTicks, info]) => ({
        timelineTicks,
        easing: info.easing,
        items: info.items,
      }))
      .sort((a, b) => a.timelineTicks - b.timelineTicks);
  }, [clip]);

  if (groups.length === 0) return null;
  const interactive = !trackLocked && activeTool !== 'blade';

  const startDrag = (e: React.PointerEvent<HTMLDivElement>, group: KeyframeGroup): void => {
    if (!interactive || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedTimelineTicks(group.timelineTicks);
    transportClock.seek(group.timelineTicks);

    dragCleanupRef.current?.();
    const startX = e.clientX;
    let currentOffsets = group.items.map((it) => it.sourceOffsetTicks);
    beginTransaction();

    const onMove = (mv: PointerEvent): void => {
      const dxPx = mv.clientX - startX;
      const deltaTimelineTicks = Math.round((dxPx / pxPerSec) * 705_600_000);
      const targetTl = group.timelineTicks + deltaTimelineTicks;
      let changed = false;
      const nextOffsets = group.items.map((item, idx) => {
        const curOff = currentOffsets[idx]!;
        const nextOff = computeSnappedClipKeyframeOffset(clip, targetTl, fps, item.property);
        if (nextOff !== curOff) {
          changed = true;
          previewCommand({
            type: 'moveKeyframe',
            clipId: clip.id,
            property: item.property,
            fromOffsetTicks: curOff,
            toOffsetTicks: nextOff,
          });
        }
        return nextOff;
      });
      if (changed) {
        currentOffsets = nextOffsets;
        setSelectedTimelineTicks(
          keyframeTimeToTimelineTicks(clip, currentOffsets[0]!, group.items[0]!.property)
        );
      }
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      dragCleanupRef.current = null;
      commitTransaction();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
    dragCleanupRef.current = onUp;
  };

  return (
    <>
      <div className={styles.strip}>
        {groups.map((g) => {
          const relTicks = g.timelineTicks - clip.timelineStartTicks;
          if (relTicks < 0 || relTicks > clip.durationTicks) return null;
          const leftPx = ticksToPx(relTicks, pxPerSec);
          const isSel = selectedTimelineTicks === g.timelineTicks;
          const propLabels = g.items.map((it) => it.property).join(', ');
          return (
            <div
              key={g.timelineTicks}
              tabIndex={0}
              className={`${styles.diamond} ${isSel ? styles.diamondSelected : ''}`}
              style={{ left: leftPx, pointerEvents: interactive ? 'auto' : 'none' }}
              title={`${propLabels} (${g.easing}) — Drag to retime, Right-click for easing`}
              onPointerDown={(e) => startDrag(e, g)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenuState({ x: e.clientX, y: e.clientY, group: g });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Delete' || e.key === 'Backspace') {
                  e.preventDefault();
                  e.stopPropagation();
                  for (const item of g.items) {
                    dispatch({
                      type: 'removeKeyframe',
                      clipId: clip.id,
                      property: item.property,
                      sourceOffsetTicks: item.sourceOffsetTicks,
                    });
                  }
                }
              }}
            />
          );
        })}
      </div>

      {menuState && (
        <div
          className={styles.menu}
          style={{ left: menuState.x, top: menuState.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseLeave={() => setMenuState(null)}
        >
          {(['linear', 'ease-in-out', 'hold'] as const).map((easing) => (
            <button
              key={easing}
              type="button"
              className={styles.menuBtn}
              onClick={() => {
                for (const item of menuState.group.items) {
                  dispatch({
                    type: 'setKeyframeEasing',
                    clipId: clip.id,
                    property: item.property,
                    sourceOffsetTicks: item.sourceOffsetTicks,
                    easing,
                  });
                }
                setMenuState(null);
              }}
            >
              {menuState.group.easing === easing ? '✓ ' : ''}
              {easing === 'ease-in-out' ? 'Ease In-Out' : easing === 'hold' ? 'Hold' : 'Linear'}
            </button>
          ))}
          <button
            type="button"
            className={`${styles.menuBtn} ${styles.menuDelete}`}
            onClick={() => {
              for (const item of menuState.group.items) {
                dispatch({
                  type: 'removeKeyframe',
                  clipId: clip.id,
                  property: item.property,
                  sourceOffsetTicks: item.sourceOffsetTicks,
                });
              }
              setMenuState(null);
            }}
          >
            Delete Keyframe
          </button>
        </div>
      )}
    </>
  );
}
