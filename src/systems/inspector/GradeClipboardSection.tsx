import React, { useMemo, useState } from 'react';
import { TimelineClip } from '../../contracts';
import {
  CollapsibleSection,
  ParamSlider,
  buildPasteGradeCommand,
  getLoadedCubeLut,
  primeParsedCubeLut,
  resolveSelectedVideoClips,
  useEditorStore,
} from '../../shared';
import { generateCubeLut, resolveEffectiveGrade } from '../color-grade';
import styles from './InspectorPanel.module.css';

interface GradeClipboardSectionProps {
  readonly clip: TimelineClip;
}

export function GradeClipboardSection({ clip }: GradeClipboardSectionProps): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const copiedGrade = useEditorStore((s) => s.copiedGrade);
  const setCopiedGrade = useEditorStore((s) => s.setCopiedGrade);
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const [lutStatus, setLutStatus] = useState<string | null>(null);

  const selectedVideoClips = useMemo(
    () => resolveSelectedVideoClips(project, selectedClipIds, clip),
    [project, selectedClipIds, clip]
  );

  const handlePasteSingle = (): void => {
    if (!copiedGrade) return;
    dispatch({
      type: 'updateClipParams',
      clipId: clip.id,
      params: { grade: { ...copiedGrade } },
    });
  };

  const handlePasteBatch = (): void => {
    if (!copiedGrade) return;
    const cmd = buildPasteGradeCommand(project, selectedClipIds, copiedGrade, clip);
    if (cmd) dispatch(cmd);
  };

  const handleExportCubeLut = async (): Promise<void> => {
    const bridge = window.yedpBridge;
    if (!bridge) return;
    const eff = resolveEffectiveGrade(clip.params.grade);
    const activeLut = getLoadedCubeLut(clip.params.grade.lutPath);
    const cubeText = generateCubeLut(eff, 33, `${clip.name || 'YEDP'}_Grade`, activeLut);
    const saved = await bridge.exportMedia.saveCubeLut(`${clip.name || 'YEDP'}_Grade`, cubeText);
    if (saved) setLutStatus('Saved .cube LUT');
  };

  const handleImportCubeLut = async (): Promise<void> => {
    const bridge = window.yedpBridge;
    if (!bridge?.exportMedia?.importCubeLut) return;
    try {
      const imported = await bridge.exportMedia.importCubeLut(projectFilePath);
      if (!imported) return;
      primeParsedCubeLut(imported.lutPath, imported.cubeText);
      dispatch({
        type: 'updateClipParams',
        clipId: clip.id,
        params: {
          grade: {
            lutPath: imported.lutPath,
            lutName: imported.lutName,
            lutIntensity: clip.params.grade.lutIntensity ?? 100,
          },
        },
      });
      setLutStatus(`Loaded ${imported.lutName}`);
    } catch (err) {
      setLutStatus(err instanceof Error ? err.message : 'Invalid .cube LUT');
    }
  };

  const handleClearLut = (): void => {
    dispatch({
      type: 'updateClipParams',
      clipId: clip.id,
      params: { grade: { lutPath: null, lutName: null, lutIntensity: 100 } },
    });
    setLutStatus(null);
  };

  const lutPath = clip.params.grade.lutPath;
  const lutDisplayName =
    clip.params.grade.lutName ??
    (lutPath ? lutPath.split(/[\\/]/).pop() ?? 'Custom LUT' : null);

  return (
    <CollapsibleSection title="Grade & LUTs" subtitle={lutDisplayName ?? (copiedGrade ? 'Ready' : 'Empty')}>
      <div className={styles.btnGrid2}>
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={() => setCopiedGrade(clip.params.grade)}
          title="Copy Grade from active clip (Ctrl+Alt+C)"
        >
          Copy Grade
        </button>
        <button
          type="button"
          className={styles.secondaryBtn}
          disabled={!copiedGrade}
          onClick={handlePasteSingle}
          title="Paste Grade onto active clip (Ctrl+Alt+V)"
        >
          Paste Grade
        </button>
      </div>
      {selectedVideoClips.length > 1 && (
        <button
          type="button"
          className={styles.primaryBtn}
          disabled={!copiedGrade}
          onClick={handlePasteBatch}
          title="Paste copied Grade onto all selected video clips in one Undo step (Ctrl+Alt+V)"
        >
          Paste to Selected ({selectedVideoClips.length})
        </button>
      )}
      <div className={styles.btnGrid2}>
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={() => void handleImportCubeLut()}
          title="Import a 1D or 3D .cube LUT into AI_Media/LUTs/"
        >
          {lutPath ? 'Replace .cube' : 'Import .cube LUT'}
        </button>
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={() => void handleExportCubeLut()}
          title="Export active clip's grade (including active LUT) as a 33x33x33 .cube 3D LUT"
        >
          Export .cube LUT
        </button>
      </div>
      {lutPath && (
        <div
          style={{
            marginTop: 6,
            padding: '6px 8px',
            borderRadius: 5,
            background: '#17191d',
            border: '1px solid #30343e',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span
              style={{
                fontSize: 11,
                color: '#d6dae3',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={lutPath}
            >
              LUT: {lutDisplayName}
            </span>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ padding: '2px 7px', fontSize: 11 }}
              onClick={handleClearLut}
              title="Remove LUT from clip"
            >
              ×
            </button>
          </div>
          <ParamSlider
            label="LUT Intensity"
            value={clip.params.grade.lutIntensity ?? 100}
            min={0}
            max={100}
            step={1}
            defaultValue={100}
            formatValue={(v) => `${Math.round(v)}%`}
            onBeginTransaction={beginTransaction}
            onPreview={(val) =>
              previewCommand({
                type: 'updateClipParams',
                clipId: clip.id,
                params: { grade: { lutIntensity: val } },
              })
            }
            onCommit={commitTransaction}
            onReset={(defaultValue) =>
              dispatch({
                type: 'updateClipParams',
                clipId: clip.id,
                params: { grade: { lutIntensity: defaultValue } },
              })
            }
          />
        </div>
      )}
      {lutStatus && <div className={styles.hint}>{lutStatus}</div>}
    </CollapsibleSection>
  );
}
