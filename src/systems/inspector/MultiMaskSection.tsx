import React from 'react';
import {
  ClipMaskLayer,
  MaskBlendOp,
  Ticks,
  TimelineClip,
} from '../../contracts';
import { CollapsibleSection, useEditorStore } from '../../shared';
import { getEffectiveClipMasks } from '../core';
import styles from './InspectorPanel.module.css';
import { MaskLayerControls } from './MaskLayerControls';

interface MultiMaskSectionProps {
  readonly clip: TimelineClip;
  readonly playheadTicks: Ticks;
}

export function MultiMaskSection({
  clip,
  playheadTicks,
}: MultiMaskSectionProps): React.ReactElement {
  const selectedMaskId = useEditorStore((s) => s.selectedMaskId);
  const setSelectedMaskId = useEditorStore((s) => s.setSelectedMaskId);
  const dispatch = useEditorStore((s) => s.dispatch);
  const previewCommand = useEditorStore((s) => s.previewCommand);

  const masks = getEffectiveClipMasks(clip.params);
  const activeMask =
    masks.find((m) => m.id === selectedMaskId) ?? masks[0] ?? null;

  const commitMasks = (nextMasks: readonly ClipMaskLayer[]): void => {
    dispatch({ type: 'setClipMasks', clipId: clip.id, masks: nextMasks });
  };

  const previewMasks = (nextMasks: readonly ClipMaskLayer[]): void => {
    previewCommand({ type: 'setClipMasks', clipId: clip.id, masks: nextMasks });
  };

  const handleAddMask = (): void => {
    const id = `mask-${Date.now()}-${masks.length + 1}`;
    const next: ClipMaskLayer = {
      id,
      name: `Mask ${masks.length + 1}`,
      enabled: true,
      mode: 'add',
      shape: 'rectangle',
      centerX: 0.5,
      centerY: 0.5,
      width: 0.5,
      height: 0.5,
      feather: 0,
      opacity: 100,
      invert: false,
      points: [],
      closed: false,
    };
    commitMasks([...masks, next]);
    setSelectedMaskId(id);
  };

  const updateMask = (
    maskId: string,
    patch: Partial<ClipMaskLayer>,
    isPreview = false
  ): void => {
    const next = masks.map((m) => (m.id === maskId ? { ...m, ...patch } : m));
    if (isPreview) previewMasks(next);
    else commitMasks(next);
  };

  return (
    <CollapsibleSection
      title="Masks"
      hasActiveEdits={masks.some((m) => m.enabled && m.shape !== 'none')}
      subtitle={`${masks.length} layer${masks.length === 1 ? '' : 's'}`}
    >
      <button
        type="button"
        className={styles.secondaryBtn}
        style={{ width: '100%', marginBottom: 8 }}
        onClick={handleAddMask}
      >
        + Add Mask Layer
      </button>

      {masks.map((m) => {
        const isSel = activeMask?.id === m.id;
        return (
          <div
            key={m.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              padding: '4px 6px',
              marginBottom: 4,
              borderRadius: 4,
              background: isSel ? 'rgba(91, 140, 255, 0.16)' : 'rgba(255,255,255,0.03)',
              border: `1px solid ${isSel ? 'rgba(91, 140, 255, 0.5)' : 'rgba(255,255,255,0.07)'}`,
              cursor: 'pointer',
              fontSize: 11,
            }}
            onClick={() => setSelectedMaskId(m.id)}
          >
            <input
              type="checkbox"
              checked={m.enabled}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => updateMask(m.id, { enabled: e.target.checked })}
            />
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {m.name}
            </span>
            <select
              className={styles.select}
              style={{ width: 78, padding: '1px 3px', fontSize: 10 }}
              value={m.mode}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => updateMask(m.id, { mode: e.target.value as MaskBlendOp })}
            >
              <option value="add">Add</option>
              <option value="subtract">Subtract</option>
              <option value="intersect">Intersect</option>
            </select>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ padding: '1px 5px', fontSize: 10 }}
              title="Remove Mask"
              onClick={(e) => {
                e.stopPropagation();
                const remaining = masks.filter((item) => item.id !== m.id);
                commitMasks(remaining);
                if (selectedMaskId === m.id) {
                  setSelectedMaskId(remaining[0]?.id ?? null);
                }
              }}
            >
              ✕
            </button>
          </div>
        );
      })}

      {activeMask && (
        <MaskLayerControls
          clip={clip}
          activeMask={activeMask}
          playheadTicks={playheadTicks}
          updateMask={updateMask}
        />
      )}
    </CollapsibleSection>
  );
}
