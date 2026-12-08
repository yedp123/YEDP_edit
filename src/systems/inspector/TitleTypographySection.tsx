import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipTitleParams,
  TimelineClip,
  TitleAlign,
  TitleFontWeight,
} from '../../contracts';
import { CollapsibleSection, ParamSlider, useEditorStore } from '../../shared';
import { TitleEffectsSection } from './TitleEffectsSection';
import styles from './TitleTypography.module.css';

const DEFAULT_FONT_LIST: readonly string[] = [
  'Arial',
  'Bahnschrift',
  'Calibri',
  'Cambria',
  'Consolas',
  'Courier New',
  'Georgia',
  'Impact',
  'Segoe UI',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
];

let cachedSystemFonts: readonly string[] | null = null;

interface TitleTypographySectionProps {
  readonly clip: TimelineClip;
}

export function TitleTypographySection({
  clip,
}: TitleTypographySectionProps): React.ReactElement | null {
  const title = clip.title;
  const [fonts, setFonts] = useState<readonly string[]>(
    () => cachedSystemFonts ?? DEFAULT_FONT_LIST
  );
  const [fontFilter, setFontFilter] = useState('');

  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  useEffect(() => {
    if (cachedSystemFonts) {
      setFonts(cachedSystemFonts);
      return;
    }
    let cancelled = false;
    const bridge = window.yedpBridge;
    if (bridge?.system?.listFonts) {
      void bridge.system.listFonts().then((list) => {
        if (!cancelled && list.length > 0) {
          cachedSystemFonts = list;
          setFonts(list);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredFonts = useMemo(() => {
    const q = fontFilter.trim().toLowerCase();
    const list = q ? fonts.filter((f) => f.toLowerCase().includes(q)) : fonts;
    if (title && !list.includes(title.fontFamily)) {
      return [title.fontFamily, ...list];
    }
    return list;
  }, [fonts, fontFilter, title]);

  if (!title) return null;

  const preview = (patch: Partial<ClipTitleParams>): void => {
    previewCommand({ type: 'updateClipTitle', clipId: clip.id, patch });
  };

  const commit = (patch: Partial<ClipTitleParams>): void => {
    dispatch({ type: 'updateClipTitle', clipId: clip.id, patch });
  };

  return (
    <>
      <CollapsibleSection title="Text & Typography" defaultOpen hasActiveEdits>
        <textarea
          className={styles.textarea}
          value={title.text}
          placeholder="Enter title text..."
          onChange={(e) => preview({ text: e.target.value })}
          onBlur={() => commitTransaction()}
        />

        <div className={styles.row}>
          <input
            type="text"
            className={styles.searchInput}
            placeholder={`Search ${fonts.length} system fonts...`}
            value={fontFilter}
            onChange={(e) => setFontFilter(e.target.value)}
          />
        </div>

        <select
          className={styles.fontSelect}
          value={title.fontFamily}
          onChange={(e) => commit({ fontFamily: e.target.value })}
        >
          {filteredFonts.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f}
            </option>
          ))}
        </select>

        <div className={styles.row} style={{ justifyContent: 'space-between' }}>
          <div className={styles.segGroup}>
            {([400, 600, 700, 900] as const).map((w: TitleFontWeight) => (
              <button
                key={w}
                type="button"
                className={`${styles.segBtn} ${title.fontWeight === w ? styles.segBtnActive : ''}`}
                onClick={() => commit({ fontWeight: w })}
                title={`Weight ${w}`}
              >
                {w === 400 ? 'Reg' : w === 600 ? 'Semi' : w === 700 ? 'Bold' : 'Blk'}
              </button>
            ))}
            <button
              type="button"
              className={`${styles.segBtn} ${title.italic ? styles.segBtnActive : ''}`}
              onClick={() => commit({ italic: !title.italic })}
              title="Italic"
            >
              <em>I</em>
            </button>
          </div>

          <div className={styles.segGroup}>
            {(['left', 'center', 'right'] as const).map((al: TitleAlign) => (
              <button
                key={al}
                type="button"
                className={`${styles.segBtn} ${title.align === al ? styles.segBtnActive : ''}`}
                onClick={() => commit({ align: al })}
                title={`Align ${al}`}
              >
                {al === 'left' ? '⫷' : al === 'center' ? '⫶' : '⫸'}
              </button>
            ))}
          </div>
        </div>

        <ParamSlider
          label="Font Size"
          value={title.fontSize}
          min={12}
          max={300}
          step={1}
          defaultValue={84}
          formatValue={(v) => `${Math.round(v)} px`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ fontSize: v })}
          onCommit={() => commitTransaction()}
          onReset={(def) => commit({ fontSize: def })}
        />
        <ParamSlider
          label="Tracking"
          value={title.letterSpacing}
          min={-10}
          max={40}
          step={0.5}
          defaultValue={0}
          formatValue={(v) => `${v.toFixed(1)} px`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ letterSpacing: v })}
          onCommit={() => commitTransaction()}
          onReset={(def) => commit({ letterSpacing: def })}
        />
        <ParamSlider
          label="Line Height"
          value={title.lineHeight}
          min={0.7}
          max={2.5}
          step={0.05}
          defaultValue={1.15}
          formatValue={(v) => `${v.toFixed(2)}x`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ lineHeight: v })}
          onCommit={() => commitTransaction()}
          onReset={(def) => commit({ lineHeight: def })}
        />

        <div className={styles.colorRow}>
          <span>Fill Color</span>
          <input
            type="color"
            className={styles.colorInput}
            value={title.fillColor}
            onChange={(e) => commit({ fillColor: e.target.value })}
          />
        </div>
        <ParamSlider
          label="Fill Opacity"
          value={title.fillOpacity}
          min={0}
          max={100}
          step={1}
          defaultValue={100}
          formatValue={(v) => `${Math.round(v)}%`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ fillOpacity: v })}
          onCommit={() => commitTransaction()}
          onReset={(def) => commit({ fillOpacity: def })}
        />
      </CollapsibleSection>

      <TitleEffectsSection clip={clip} title={title} />
    </>
  );
}
