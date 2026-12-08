import React from 'react';
import { formatTimecode } from '../../contracts';
import { useEditorStore } from '../../shared';
import { sourceTransportClock, transportClock } from '../playback-engine';
import { placeSourceMonitorSubclip } from './sourceSubclipAction';
import styles from './ViewerPanel.module.css';

interface ViewerTransportBarProps {
  readonly isPlaying: boolean;
  readonly snapState: 'idle' | 'saving' | 'saved';
  readonly seqWidth: number;
  readonly seqHeight: number;
  readonly onSaveSnapshot: () => void;
}

export function ViewerTransportBar({
  isPlaying,
  snapState,
  seqWidth,
  seqHeight,
  onSaveSnapshot,
}: ViewerTransportBarProps): React.ReactElement {
  const viewerMode = useEditorStore((s) => s.viewerMode);
  const previewAssetId = useEditorStore((s) => s.previewAssetId);
  const sourceMarks = useEditorStore((s) =>
    previewAssetId ? s.sourceMarksByAsset[previewAssetId] : undefined
  );
  const setSourceAssetMark = useEditorStore((s) => s.setSourceAssetMark);
  const fps = useEditorStore((s) => s.project.sequence.fps);
  const isSource = viewerMode === 'source' && Boolean(previewAssetId);
  const activeClock = isSource ? sourceTransportClock : transportClock;

  return (
    <div className={styles.transport}>
      {isSource && previewAssetId && (
        <>
          <button
            type="button"
            title="Mark Source In (I)"
            onClick={(e) => {
              e.currentTarget.blur();
              setSourceAssetMark(previewAssetId, { inTicks: sourceTransportClock.getPlayheadTicks() });
            }}
          >
            [ In{sourceMarks?.inTicks != null ? ` ${formatTimecode(sourceMarks.inTicks, fps)}` : ''}
          </button>
          <button
            type="button"
            title="Mark Source Out (O)"
            onClick={(e) => {
              e.currentTarget.blur();
              setSourceAssetMark(previewAssetId, { outTicks: sourceTransportClock.getPlayheadTicks() });
            }}
          >
            Out ]{sourceMarks?.outTicks != null ? ` ${formatTimecode(sourceMarks.outTicks, fps)}` : ''}
          </button>
          <button
            type="button"
            title="Insert Sub-Clip at Playhead (, or F9)"
            onClick={(e) => {
              e.currentTarget.blur();
              placeSourceMonitorSubclip('insert');
            }}
          >
            Insert
          </button>
          <button
            type="button"
            title="Overwrite Sub-Clip at Playhead (. or F10)"
            onClick={(e) => {
              e.currentTarget.blur();
              placeSourceMonitorSubclip('overwrite');
            }}
          >
            Overwrite
          </button>
        </>
      )}
      <button type="button" title="Jump to Start (Home)" onClick={() => activeClock.seekToStart()}>
        ⏮
      </button>
      <button type="button" title="Previous Frame (Left)" onClick={() => activeClock.stepFrames(-1)}>
        ◀
      </button>
      <button
        type="button"
        className={styles.playBtn}
        title="Play / Pause (Space)"
        onClick={() => activeClock.togglePlay()}
      >
        {isPlaying ? '⏸' : '▶'}
      </button>
      <button type="button" title="Next Frame (Right)" onClick={() => activeClock.stepFrames(1)}>
        ▶
      </button>
      <button type="button" title="Jump to End (End)" onClick={() => activeClock.seekToEnd()}>
        ⏭
      </button>
      <button
        type="button"
        className={styles.snapshotBtn}
        disabled={!window.yedpBridge || snapState === 'saving'}
        onClick={onSaveSnapshot}
        title={`Save Frame PNG (${seqWidth}×${seqHeight} Lossless)`}
      >
        {snapState === 'saving' ? '📷…' : snapState === 'saved' ? '✓ PNG' : '📷'}
      </button>
    </div>
  );
}
