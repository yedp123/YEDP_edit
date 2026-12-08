import { ProjectState, TICKS_PER_SECOND, Ticks, TimelineClip } from '../contracts';
import {
  ClipboardClipItem,
  cloneClipParams,
  findClipLocation,
} from '../systems/core';
import { useEditorStore } from './editorStore';

export type StoredClipboardTemplate = Omit<ClipboardClipItem, 'newClipId'>;

let clipboardTemplates: StoredClipboardTemplate[] = [];
let clipSeq = 1;
let activePlayheadTicks: Ticks = 0;

export function setActivePlayheadTicks(ticks: Ticks): void {
  activePlayheadTicks = ticks;
}

export function getActivePlayheadTicks(): Ticks {
  return activePlayheadTicks;
}

function nextClipboardClipId(prefix = 'clip-paste'): string {
  clipSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${clipSeq}`;
}

export function buildClipboardTemplates(
  project: ProjectState,
  selectedClipIds: readonly string[],
  includeLinked: boolean
): StoredClipboardTemplate[] {
  const seen = new Set<string>();
  const collected: {
    clip: TimelineClip;
    trackKind: 'video' | 'audio';
  }[] = [];

  for (const id of selectedClipIds) {
    const loc = findClipLocation(project, id);
    if (!loc) continue;
    if (!seen.has(loc.clip.id)) {
      seen.add(loc.clip.id);
      collected.push({ clip: loc.clip, trackKind: loc.track.kind });
    }
    if (includeLinked && loc.clip.linkedClipId && !seen.has(loc.clip.linkedClipId)) {
      const partner = findClipLocation(project, loc.clip.linkedClipId);
      if (partner) {
        seen.add(partner.clip.id);
        collected.push({ clip: partner.clip, trackKind: partner.track.kind });
      }
    }
  }

  if (collected.length === 0) return [];
  const minStart = Math.min(...collected.map((c) => c.clip.timelineStartTicks));

  return collected.map(({ clip, trackKind }) => ({
    originalClipId: clip.id,
    trackId: clip.trackId,
    trackKind,
    assetId: clip.assetId,
    name: clip.name,
    offsetTicks: clip.timelineStartTicks - minStart,
    durationTicks: clip.durationTicks,
    sourceInTicks: clip.sourceInTicks,
    linkedOriginalClipId: clip.linkedClipId,
    params: cloneClipParams(clip.params),
    ...(clip.fadeInTicks !== undefined ? { fadeInTicks: clip.fadeInTicks } : {}),
    ...(clip.fadeOutTicks !== undefined ? { fadeOutTicks: clip.fadeOutTicks } : {}),
    ...(clip.title
      ? {
          title: {
            ...clip.title,
            outline: { ...clip.title.outline },
            shadow: { ...clip.title.shadow },
            glow: { ...clip.title.glow },
            backgroundBox: { ...clip.title.backgroundBox },
          },
        }
      : {}),
    ...(clip.isAdjustment ? { isAdjustment: true } : {}),
    ...(clip.takes && clip.takes.length > 0
      ? {
          takes: clip.takes.map((t) => ({ ...t })),
          activeTakeIndex: clip.activeTakeIndex ?? 0,
        }
      : {}),
    ...(clip.keyframes
      ? { keyframes: JSON.parse(JSON.stringify(clip.keyframes)) as TimelineClip['keyframes'] }
      : {}),
    ...(clip.originalAssetId ? { originalAssetId: clip.originalAssetId } : {}),
    ...(clip.originalSourceInTicks !== undefined
      ? { originalSourceInTicks: clip.originalSourceInTicks }
      : {}),
    ...(clip.originalDurationTicks !== undefined
      ? { originalDurationTicks: clip.originalDurationTicks }
      : {}),
    ...(clip.upscaledVariants ? { upscaledVariants: clip.upscaledVariants } : {}),
  }));
}

export function materializeClipboardItems(
  templates: readonly StoredClipboardTemplate[],
  prefix = 'clip-paste'
): ClipboardClipItem[] {
  return templates.map((t) => ({
    ...t,
    newClipId: nextClipboardClipId(prefix),
    params: cloneClipParams(t.params),
    ...(t.title
      ? {
          title: {
            ...t.title,
            outline: { ...t.title.outline },
            shadow: { ...t.title.shadow },
            glow: { ...t.title.glow },
            backgroundBox: { ...t.title.backgroundBox },
          },
        }
      : {}),
    ...(t.keyframes
      ? { keyframes: JSON.parse(JSON.stringify(t.keyframes)) as TimelineClip['keyframes'] }
      : {}),
  }));
}

export function hasTimelineClipboard(): boolean {
  return clipboardTemplates.length > 0;
}

export function copySelectedClipsToClipboard(): boolean {
  const { project, selectedClipIds, linkEnabled } = useEditorStore.getState();
  const templates = buildClipboardTemplates(project, selectedClipIds, linkEnabled);
  if (templates.length === 0) return false;
  clipboardTemplates = templates;
  return true;
}

export function cutSelectedClipsToClipboard(): boolean {
  const { project, selectedClipIds, linkEnabled, dispatch, selectClips } =
    useEditorStore.getState();
  const templates = buildClipboardTemplates(project, selectedClipIds, linkEnabled);
  if (templates.length === 0) return false;
  clipboardTemplates = templates;
  dispatch({
    type: 'deleteClips',
    clipIds: selectedClipIds,
    deleteLinked: linkEnabled,
  });
  selectClips([]);
  return true;
}

export function pasteClipboardClipsAt(targetStartTicks: Ticks): boolean {
  if (clipboardTemplates.length === 0) return false;
  const { dispatch, selectClips, targetVideoTrackId, targetAudioTrackId } =
    useEditorStore.getState();
  const items = materializeClipboardItems(clipboardTemplates, 'clip-paste');
  dispatch({
    type: 'pasteClips',
    clips: items,
    targetStartTicks,
    targetVideoTrackId,
    targetAudioTrackId,
  });
  selectClips(items.map((i) => i.newClipId));
  return true;
}

export function duplicateSelectedClipsAtTail(): boolean {
  const { project, selectedClipIds, linkEnabled, dispatch, selectClips } =
    useEditorStore.getState();
  const templates = buildClipboardTemplates(project, selectedClipIds, linkEnabled);
  if (templates.length === 0) return false;

  let maxEnd = 0;
  for (const t of templates) {
    const loc = findClipLocation(project, t.originalClipId);
    if (loc) {
      const end = loc.clip.timelineStartTicks + loc.clip.durationTicks;
      if (end > maxEnd) maxEnd = end;
    }
  }

  const items = materializeClipboardItems(templates, 'clip-dup');
  dispatch({
    type: 'pasteClips',
    clips: items,
    targetStartTicks: maxEnd,
  });
  selectClips(items.map((i) => i.newClipId));
  return true;
}

export function freezeClipLastFrameAction(clipId: string): void {
  const { dispatch, selectClips } = useEditorStore.getState();
  const freezeClipId = nextClipboardClipId('clip-freeze');
  dispatch({
    type: 'freezeLastFrame',
    clipId,
    freezeClipId,
    durationTicks: TICKS_PER_SECOND * 2,
  });
  selectClips([freezeClipId]);
}

export function freezeFrameAtPlayheadAction(clipId: string, playheadTicks: Ticks): void {
  const { dispatch, selectClips } = useEditorStore.getState();
  const freezeClipId = nextClipboardClipId('clip-freeze');
  const rightClipId = nextClipboardClipId('clip-freeze-r');
  dispatch({
    type: 'freezeFrameAtPlayhead',
    clipId,
    playheadTicks,
    freezeClipId,
    rightClipId,
    durationTicks: TICKS_PER_SECOND * 2,
  });
  selectClips([freezeClipId]);
}
