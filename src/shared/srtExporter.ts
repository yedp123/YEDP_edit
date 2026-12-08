import { ProjectState, Ticks, WhisperSegment, ticksToSeconds } from '../contracts';

export function formatSrtTimestamp(ticks: Ticks): string {
  const totalMs = Math.max(0, Math.round(ticksToSeconds(ticks) * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  const pad2 = (n: number): string => String(n).padStart(2, '0');
  const pad3 = (n: number): string => String(n).padStart(3, '0');
  return `${pad2(hrs)}:${pad2(min)}:${pad2(sec)},${pad3(ms)}`;
}

export function generateSrtFromSegments(segments: readonly WhisperSegment[]): string {
  return segments
    .filter((s) => s.text.trim().length > 0 && s.endTicks > s.startTicks)
    .map((s, idx) => {
      const start = formatSrtTimestamp(s.startTicks);
      const end = formatSrtTimestamp(s.endTicks);
      return `${idx + 1}\n${start} --> ${end}\n${s.text.trim()}\n`;
    })
    .join('\n');
}

export function extractSubtitleSegmentsFromProject(project: ProjectState): WhisperSegment[] {
  const titleTracks = project.tracks.filter(
    (t) => t.kind === 'video' && t.clips.some((c) => Boolean(c.title))
  );
  const preferred =
    titleTracks.find((t) => t.name.toUpperCase().includes('SUB')) ?? titleTracks[0];
  if (!preferred) return [];
  return preferred.clips
    .filter((c) => Boolean(c.title && c.title.text.trim()))
    .map((c) => ({
      startTicks: c.timelineStartTicks,
      endTicks: c.timelineStartTicks + c.durationTicks,
      text: c.title!.text.trim(),
    }));
}
