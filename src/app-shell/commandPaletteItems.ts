import { formatTimecode } from '../contracts';
import { startClipStemSplit, useEditorStore } from '../shared';
import {
  VOICE_PRESETS,
  autoDuckClipUnderDialogue,
  buildVoicePresetPatch,
} from '../systems/audio-engine';
import { findClipLocation } from '../systems/core';
import { transportClock } from '../systems/playback-engine';
import {
  createAdjustmentClipAtPlayhead,
  createTitleClipAtPlayhead,
  detectAndSplitSceneCuts,
} from '../systems/timeline-ui';

export interface PaletteCommandItem {
  readonly id: string;
  readonly label: string;
  readonly category: string;
  readonly keywords?: string;
  readonly shortcut?: string;
  readonly run: () => void;
}

export function fuzzyMatchScore(
  query: string,
  item: Pick<PaletteCommandItem, 'label' | 'category' | 'keywords'>
): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  const haystack = `${item.label} ${item.category} ${item.keywords ?? ''}`.toLowerCase();
  const label = item.label.toLowerCase();
  if (label.startsWith(q)) return 1000 - label.length;
  const subIdx = haystack.indexOf(q);
  if (subIdx >= 0) return 500 - subIdx;

  let qi = 0;
  let score = 0;
  let lastMatch = -1;
  for (let i = 0; i < haystack.length && qi < q.length; i++) {
    if (haystack[i] === q[qi]) {
      score += lastMatch === i - 1 ? 15 : 5;
      lastMatch = i;
      qi += 1;
    }
  }
  return qi === q.length ? score : 0;
}

export function filterPaletteCommands(
  items: readonly PaletteCommandItem[],
  query: string
): PaletteCommandItem[] {
  if (!query.trim()) return [...items];
  return items
    .map((item) => ({ item, score: fuzzyMatchScore(query, item) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}

export function buildCommandPaletteItems(opts: {
  readonly onOpenExport: () => void;
  readonly onOpenSequenceSettings: () => void;
  readonly onOpenCacheSettings: () => void;
  readonly onOpenArchiveProject: () => void;
  readonly onOpenShortcuts: () => void;
}): PaletteCommandItem[] {
  const store = useEditorStore.getState();
  const { project, selectedClipIds } = store;
  const selectedClip = selectedClipIds[0]
    ? findClipLocation(project, selectedClipIds[0])?.clip ?? null
    : null;

  const items: PaletteCommandItem[] = [
    { id: 'tool-select', category: 'Tool', label: 'Select Tool', shortcut: 'V', run: () => store.setActiveTool('select') },
    { id: 'tool-blade', category: 'Tool', label: 'Blade / Split Tool', shortcut: 'C', run: () => store.setActiveTool('blade') },
    { id: 'tool-slip', category: 'Tool', label: 'Slip Edit Tool', shortcut: 'Y', run: () => store.setActiveTool('slip') },
    { id: 'tool-trim', category: 'Tool', label: 'Trim Tool', run: () => store.setActiveTool('trim') },
    { id: 'tool-ripple', category: 'Tool', label: 'Ripple Trim Tool', run: () => store.setActiveTool('ripple') },
    { id: 'act-title', category: 'Create', label: 'Add Text / Title Clip', shortcut: 'T', run: () => createTitleClipAtPlayhead() },
    { id: 'act-adj', category: 'Create', label: 'Add Adjustment Layer', keywords: 'grade lut letterbox', run: () => createAdjustmentClipAtPlayhead() },
    {
      id: 'proj-archive',
      category: 'Project',
      label: 'Archive Project (Collect Media & Cache)...',
      keywords: 'collect bundle zip backup',
      run: () => opts.onOpenArchiveProject(),
    },
    { id: 'tab-comp', category: 'Inspector', label: 'Composition Tab', keywords: 'transform mask crop', run: () => store.setActiveTab('composition') },
    { id: 'tab-sm', category: 'Inspector', label: 'Shot Matcher Tab', keywords: 'ai color match', run: () => store.setActiveTab('shot-matcher') },
    { id: 'tab-color', category: 'Inspector', label: 'Color & Film Finisher Tab', keywords: 'grade grain halation', run: () => store.setActiveTab('color') },
    {
      id: 'seq-16-9',
      category: 'Sequence',
      label: 'Aspect: 16:9 Landscape (1920×1080)',
      keywords: 'aspect widescreen youtube',
      run: () => store.dispatch({ type: 'updateSequenceSettings', sequence: { width: 1920, height: 1080 } }),
    },
    {
      id: 'seq-9-16',
      category: 'Sequence',
      label: 'Aspect: 9:16 Vertical (1080×1920)',
      keywords: 'aspect reels tiktok shorts',
      run: () => store.dispatch({ type: 'updateSequenceSettings', sequence: { width: 1080, height: 1920 } }),
    },
    {
      id: 'seq-1-1',
      category: 'Sequence',
      label: 'Aspect: 1:1 Square (1080×1080)',
      keywords: 'aspect instagram square',
      run: () => store.dispatch({ type: 'updateSequenceSettings', sequence: { width: 1080, height: 1080 } }),
    },
    { id: 'tog-proxy', category: 'Playback', label: 'Toggle 720p Proxy Playback', run: () => store.toggleProxy() },
    { id: 'tog-snap', category: 'Timeline', label: 'Toggle Snapping', run: () => store.toggleSnap() },
    { id: 'tog-link', category: 'Timeline', label: 'Toggle A/V Link', run: () => store.toggleLink() },
    { id: 'dlg-export', category: 'Export', label: 'Export Video / Audio...', keywords: 'render mp4', run: opts.onOpenExport },
    { id: 'dlg-seq', category: 'Project', label: 'Sequence / Composition Settings...', run: opts.onOpenSequenceSettings },
    { id: 'dlg-cache', category: 'Settings', label: 'Cache & Proxy Settings...', run: opts.onOpenCacheSettings },
    { id: 'dlg-keys', category: 'Help', label: 'Keyboard Shortcuts Cheat-Sheet', shortcut: '?', run: opts.onOpenShortcuts },
  ];

  if (selectedClip) {
    for (const preset of VOICE_PRESETS) {
      items.push({
        id: `voice-${preset.id}`,
        category: 'Voice Preset',
        label: `Apply Voice Preset: ${preset.label}`,
        keywords: `audio eq compressor ${preset.description}`,
        run: () =>
          store.dispatch({
            type: 'updateClipParams',
            clipId: selectedClip.id,
            params: { audio: buildVoicePresetPatch(preset.id) },
          }),
      });
    }
    items.push(
      {
        id: 'ai-denoise',
        category: 'AI Audio',
        label: 'Clean Speech (AI Neural Denoise)',
        keywords: 'noise reduction',
        run: () =>
          store.dispatch({
            type: 'updateClipParams',
            clipId: selectedClip.id,
            params: { audio: { noiseReductionEnabled: true, normalizeVoiceEnabled: true } },
          }),
      },
      {
        id: 'ai-stems',
        category: 'AI Audio',
        label: 'Separate Voice & Background Stems',
        keywords: 'uvr stem split',
        run: () => void startClipStemSplit(selectedClip, true),
      },
      {
        id: 'ai-duck',
        category: 'Audio Mix',
        label: 'Auto-Duck Under Dialogue',
        keywords: 'duck music volume keyframes',
        run: () => void autoDuckClipUnderDialogue(selectedClip),
      },
      {
        id: 'ai-scdet',
        category: 'Timeline',
        label: 'Detect Scene Cuts on Selected Clip',
        keywords: 'scdet auto split',
        run: () => void detectAndSplitSceneCuts(selectedClip),
      }
    );
  }

  for (const track of project.tracks) {
    for (const clip of track.clips) {
      items.push({
        id: `jump-${clip.id}`,
        category: 'Jump to Clip',
        label: `${clip.name} (${track.name})`,
        keywords: formatTimecode(clip.timelineStartTicks, project.sequence.fps),
        shortcut: formatTimecode(clip.timelineStartTicks, project.sequence.fps),
        run: () => {
          store.selectClips([clip.id]);
          store.setViewerMode('program');
          transportClock.seek(clip.timelineStartTicks, true);
        },
      });
    }
  }

  return items;
}
