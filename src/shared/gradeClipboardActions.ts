import { GradeParams, ProjectState, TimelineClip } from '../contracts';
import { EditorCommand, findClipLocation } from '../systems/core';
import { useEditorStore } from './editorStore';

export function resolveSelectedVideoClips(
  project: ProjectState,
  selectedClipIds: readonly string[],
  fallbackClip?: TimelineClip | null
): TimelineClip[] {
  const seen = new Set<string>();
  const out: TimelineClip[] = [];

  for (const id of selectedClipIds) {
    const loc = findClipLocation(project, id);
    if (!loc) continue;
    if (loc.track.kind === 'video') {
      if (!seen.has(loc.clip.id)) {
        seen.add(loc.clip.id);
        out.push(loc.clip);
      }
    } else if (loc.clip.linkedClipId) {
      const linkedLoc = findClipLocation(project, loc.clip.linkedClipId);
      if (linkedLoc && linkedLoc.track.kind === 'video' && !seen.has(linkedLoc.clip.id)) {
        seen.add(linkedLoc.clip.id);
        out.push(linkedLoc.clip);
      }
    }
  }

  if (out.length === 0 && fallbackClip) {
    const loc = findClipLocation(project, fallbackClip.id);
    if (loc && loc.track.kind === 'video') {
      out.push(loc.clip);
    }
  }
  return out;
}

export function buildPasteGradeCommand(
  project: ProjectState,
  selectedClipIds: readonly string[],
  copiedGrade: GradeParams,
  fallbackClip?: TimelineClip | null
): EditorCommand | null {
  const targets = resolveSelectedVideoClips(project, selectedClipIds, fallbackClip).filter((clip) => {
    const loc = findClipLocation(project, clip.id);
    return loc !== null && !loc.track.locked;
  });

  if (targets.length === 0) return null;
  if (targets.length === 1) {
    return {
      type: 'updateClipParams',
      clipId: targets[0]!.id,
      params: { grade: { ...copiedGrade } },
    };
  }
  return {
    type: 'batchUpdateClipParams',
    updates: targets.map((clip) => ({
      clipId: clip.id,
      params: { grade: { ...copiedGrade } },
    })),
  };
}

export function copyGradeFromStoreSelection(): boolean {
  const { project, selectedClipIds, setCopiedGrade } = useEditorStore.getState();
  const clips = resolveSelectedVideoClips(project, selectedClipIds);
  const primary = clips[0];
  if (!primary) return false;
  setCopiedGrade({ ...primary.params.grade });
  return true;
}

export function pasteGradeToStoreSelection(): boolean {
  const { project, selectedClipIds, copiedGrade, dispatch } = useEditorStore.getState();
  if (!copiedGrade) return false;
  const cmd = buildPasteGradeCommand(project, selectedClipIds, copiedGrade);
  if (!cmd) return false;
  dispatch(cmd);
  return true;
}
