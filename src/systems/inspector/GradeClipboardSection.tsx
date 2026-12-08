import React, { useMemo, useState } from 'react';
import { TimelineClip } from '../../contracts';
import {
  CollapsibleSection,
  buildPasteGradeCommand,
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
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const copiedGrade = useEditorStore((s) => s.copiedGrade);
  const setCopiedGrade = useEditorStore((s) => s.setCopiedGrade);
  const dispatch = useEditorStore((s) => s.dispatch);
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
    const cubeText = generateCubeLut(eff, 33, `${clip.name || 'YEDP'}_Grade`);
    const saved = await bridge.exportMedia.saveCubeLut(`${clip.name || 'YEDP'}_Grade`, cubeText);
    if (saved) setLutStatus('Saved .cube LUT');
  };

  return (
    <CollapsibleSection title="Grade Clipboard" subtitle={copiedGrade ? 'Ready' : 'Empty'}>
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
      <button
        type="button"
        className={styles.secondaryBtn}
        onClick={() => void handleExportCubeLut()}
        title="Export active clip's OKLab color grade as a 33x33x33 .cube 3D LUT"
      >
        {lutStatus ?? 'Export .cube LUT'}
      </button>
    </CollapsibleSection>
  );
}
