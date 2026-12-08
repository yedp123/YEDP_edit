import { describe, expect, it } from 'vitest';
import { TICKS_PER_SECOND, TITLE_SYNTHETIC_ASSET_ID } from '../../src/contracts';
import {
  createEmptyProject,
  deserializeProject,
  reduceEditorCommand,
  serializeProject,
} from '../../src/systems/core';
import { projectNeedsCompositorPipe } from '../../src/systems/export-engine/compositorExportRunner';

describe('Step 7E — Native Text & Title Clips', () => {
  it('creates a 5s Title clip on the top unoccupied video track and auto-creates a track when occupied', () => {
    let project = createEmptyProject({ projectName: 'Title Test' });
    project = reduceEditorCommand(project, {
      type: 'createTitleClip',
      clipId: 't1',
      startTicks: 0,
    });

    const v2 = project.tracks.find((t) => t.id === 'track-v2');
    expect(v2?.clips).toHaveLength(1);
    expect(v2?.clips[0]?.assetId).toBe(TITLE_SYNTHETIC_ASSET_ID);
    expect(v2?.clips[0]?.durationTicks).toBe(5 * TICKS_PER_SECOND);
    expect(v2?.clips[0]?.title?.text).toBe('Your Text Here');
    expect(projectNeedsCompositorPipe(project)).toBe(true);

    // Occupy track-v1 at 0..5s as well, then add another title at 0 -> should auto-create VIDEO 03 on top
    project = reduceEditorCommand(project, {
      type: 'createTitleClip',
      clipId: 't2',
      startTicks: 0,
      targetTrackId: 'track-v1',
    });
    project = reduceEditorCommand(project, {
      type: 'createTitleClip',
      clipId: 't3',
      startTicks: 0,
      newTrackId: 'track-v3',
      newTrackName: 'VIDEO 03',
    });

    expect(project.tracks[0]?.id).toBe('track-v3');
    expect(project.tracks[0]?.clips[0]?.id).toBe('t3');
  });

  it('supports updateClipTitle, unlimited trim, split, and .yedp.json round-trip', () => {
    let project = createEmptyProject({ projectName: 'Title Roundtrip' });
    project = reduceEditorCommand(project, {
      type: 'createTitleClip',
      clipId: 't1',
      startTicks: 0,
    });
    project = reduceEditorCommand(project, {
      type: 'updateClipTitle',
      clipId: 't1',
      patch: {
        text: 'Hello\nWorld',
        fontFamily: 'Impact',
        glow: { enabled: true, color: '#00ffcc', intensity: 80, blur: 20 },
      },
    });
    project = reduceEditorCommand(project, {
      type: 'trimClip',
      clipId: 't1',
      edge: 'out',
      newBoundaryTicks: 12 * TICKS_PER_SECOND,
    });
    project = reduceEditorCommand(project, {
      type: 'splitClip',
      clipId: 't1',
      splitAtTicks: 4 * TICKS_PER_SECOND,
      rightClipId: 't1-right',
    });

    const json = serializeProject(project);
    const loaded = deserializeProject(json);
    const v2 = loaded.tracks.find((t) => t.id === 'track-v2');
    expect(v2?.clips).toHaveLength(2);
    expect(v2?.clips[0]?.durationTicks).toBe(4 * TICKS_PER_SECOND);
    expect(v2?.clips[1]?.durationTicks).toBe(8 * TICKS_PER_SECOND);
    expect(v2?.clips[1]?.title?.fontFamily).toBe('Impact');
    expect(v2?.clips[1]?.title?.glow.enabled).toBe(true);
    expect(v2?.clips[1]?.name).toBe('Hello');
  });
});
