import { FPS_24, MediaAsset, ProjectState, framesToTicks } from '../contracts';
import { EditorCommand, createEmptyProject, reduceEditorCommand } from '../systems/core';

function makeVideoAsset(id: string, name: string, folderId: string, frames: number): MediaAsset {
  return {
    id,
    name,
    filePath: `mock://Shots/${name}`,
    folderId,
    kind: 'video',
    durationTicks: framesToTicks(frames, FPS_24),
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 24_500_000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

function makeAudioAsset(id: string, name: string, folderId: string, frames: number): MediaAsset {
  return {
    id,
    name,
    filePath: `mock://Audio/${name}`,
    folderId,
    kind: 'audio',
    durationTicks: framesToTicks(frames, FPS_24),
    width: 0,
    height: 0,
    fps: null,
    hasVideo: false,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'pcm_s16le',
    isVfr: false,
    fileSizeBytes: 8_400_000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

export function createMockSeedProject(): ProjectState {
  let state = createEmptyProject({
    projectId: 'proj-dat-ai-gal-01',
    projectName: 'Dat AI Gal — Episode 01',
    sequence: { width: 1920, height: 1080, fps: FPS_24, sampleRateHz: 48000 },
  });

  const commands: EditorCommand[] = [
    { type: 'createFolder', folderId: 'folder-exports', name: 'Exports', parentId: null },
    { type: 'importAsset', asset: makeVideoAsset('asset-shot-01', 'Shot_01_HumanTouch.mp4', 'folder-shots', 120) },
    { type: 'importAsset', asset: makeVideoAsset('asset-shot-02', 'Shot_02_Closeup.mp4', 'folder-shots', 108) },
    { type: 'importAsset', asset: makeVideoAsset('asset-shot-03', 'Shot_03_Wide.mp4', 'folder-shots', 96) },
    { type: 'importAsset', asset: makeVideoAsset('asset-shot-04', 'Shot_04_Desk.mp4', 'folder-shots', 144) },
    { type: 'importAsset', asset: makeAudioAsset('asset-audio-dlg', 'Dialogue_EP01.wav', 'folder-audio', 468) },
    { type: 'importAsset', asset: makeAudioAsset('asset-audio-amb', 'Ambience_Room.wav', 'folder-audio', 468) },
    {
      type: 'placeClip',
      clipId: 'clip-v1-1',
      assetId: 'asset-shot-01',
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(0, FPS_24),
      durationTicks: framesToTicks(120, FPS_24),
      name: 'Shot 01 — Human Touch',
    },
    {
      type: 'placeClip',
      clipId: 'clip-v1-2',
      assetId: 'asset-shot-02',
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(120, FPS_24),
      durationTicks: framesToTicks(108, FPS_24),
      name: 'Shot 02 — Closeup',
    },
    {
      type: 'placeClip',
      clipId: 'clip-v1-3',
      assetId: 'asset-shot-03',
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(228, FPS_24),
      durationTicks: framesToTicks(96, FPS_24),
      name: 'Shot 03 — Wide',
    },
    {
      type: 'placeClip',
      clipId: 'clip-v1-4',
      assetId: 'asset-shot-04',
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(324, FPS_24),
      durationTicks: framesToTicks(144, FPS_24),
      name: 'Shot 04 — Desk',
    },
    {
      type: 'placeClip',
      clipId: 'clip-v2-1',
      assetId: 'asset-shot-02',
      trackId: 'track-v2',
      timelineStartTicks: framesToTicks(72, FPS_24),
      durationTicks: framesToTicks(72, FPS_24),
      name: 'Overlay / B-roll',
    },
    {
      type: 'placeClip',
      clipId: 'clip-a1-1',
      assetId: 'asset-audio-dlg',
      trackId: 'track-a1',
      timelineStartTicks: framesToTicks(0, FPS_24),
      durationTicks: framesToTicks(468, FPS_24),
      name: 'Dialogue_EP01.wav',
    },
    {
      type: 'placeClip',
      clipId: 'clip-a2-1',
      assetId: 'asset-audio-amb',
      trackId: 'track-a2',
      timelineStartTicks: framesToTicks(0, FPS_24),
      durationTicks: framesToTicks(468, FPS_24),
      name: 'Ambience_Room.wav',
    },
  ];

  for (const cmd of commands) {
    state = reduceEditorCommand(state, cmd);
  }
  return state;
}
