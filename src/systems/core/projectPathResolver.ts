import { MediaAsset, ProjectState, TimelineClip } from '../../contracts';

export interface RemapProjectFilePathsCommand {
  readonly type: 'remapProjectFilePaths';
  readonly pathMap: Readonly<Record<string, string>>;
}

function toPosixSlashes(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

function isAbsoluteOrScheme(p: string): boolean {
  return (
    p.startsWith('/') ||
    p.startsWith('\\') ||
    /^[a-zA-Z]:[\\/]/.test(p) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(p)
  );
}

export function getProjectDirFromFilePath(projectFilePath: string): string {
  const norm = projectFilePath.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return '';
  const dir = norm.slice(0, idx);
  return projectFilePath.includes('\\') ? dir.replace(/\//g, '\\') : dir;
}

export function toPortableRelativePath(filePath: string, projectDir: string): string {
  if (!filePath || filePath.startsWith('mock://') || !projectDir) return filePath;
  const normFile = toPosixSlashes(filePath);
  const normDir = toPosixSlashes(projectDir);
  if (!normDir) return filePath;

  const isWin = /^[a-zA-Z]:\//.test(normDir) || projectDir.includes('\\');
  const cmpFile = isWin ? normFile.toLowerCase() : normFile;
  const cmpDir = isWin ? normDir.toLowerCase() : normDir;

  if (cmpFile.startsWith(`${cmpDir}/`)) {
    const rel = normFile.slice(normDir.length + 1);
    return rel ? `./${rel}` : filePath;
  }
  return filePath;
}

export function resolvePortablePath(filePath: string, projectDir: string): string {
  if (!filePath || filePath.startsWith('mock://') || !projectDir) return filePath;
  if (isAbsoluteOrScheme(filePath)) return filePath;
  const cleanRel = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const parts = cleanRel.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  const baseParts = toPosixSlashes(projectDir).split('/');
  for (const seg of parts) {
    if (seg === '..') {
      if (baseParts.length > 1) baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  const joined = baseParts.join('/');
  return projectDir.includes('\\') ? joined.replace(/\//g, '\\') : joined;
}

function mapNullable(
  val: string | null | undefined,
  fn: (s: string) => string
): string | null | undefined {
  if (typeof val !== 'string' || !val) return val;
  return fn(val);
}

function transformStatePaths(state: ProjectState, fn: (s: string) => string): ProjectState {
  let assetsChanged = false;
  const assets: MediaAsset[] = state.assets.map((a) => {
    const filePath = fn(a.filePath);
    const proxyPath = mapNullable(a.proxyPath, fn) ?? null;
    const waveformPath = mapNullable(a.waveformPath, fn) ?? null;
    const cleanedAudioPath = mapNullable(a.cleanedAudioPath, fn) ?? null;
    const thumbnailPath = mapNullable(a.thumbnailPath, fn) ?? null;
    if (
      filePath === a.filePath &&
      proxyPath === a.proxyPath &&
      waveformPath === a.waveformPath &&
      cleanedAudioPath === a.cleanedAudioPath &&
      thumbnailPath === (a.thumbnailPath ?? null)
    ) {
      return a;
    }
    assetsChanged = true;
    return { ...a, filePath, proxyPath, waveformPath, cleanedAudioPath, thumbnailPath };
  });

  let tracksChanged = false;
  const tracks = state.tracks.map((t) => {
    let clipsChanged = false;
    const clips: TimelineClip[] = t.clips.map((c) => {
      const matte = c.params.mask.aiMattePath;
      const nextMatte = mapNullable(matte, fn);
      const cleanWav = c.params.audio.cleanedCachePath;
      const nextClean = mapNullable(cleanWav, fn) ?? null;
      const gradeObj = c.params.grade as { lutPath?: string | null };
      const nextLut =
        typeof gradeObj.lutPath === 'string' && gradeObj.lutPath
          ? fn(gradeObj.lutPath)
          : gradeObj.lutPath;

      if (nextMatte === matte && nextClean === cleanWav && nextLut === gradeObj.lutPath) {
        return c;
      }
      clipsChanged = true;
      return {
        ...c,
        params: {
          ...c.params,
          mask: nextMatte !== matte ? { ...c.params.mask, aiMattePath: nextMatte ?? null } : c.params.mask,
          audio: nextClean !== cleanWav ? { ...c.params.audio, cleanedCachePath: nextClean } : c.params.audio,
          grade:
            nextLut !== gradeObj.lutPath
              ? ({ ...c.params.grade, lutPath: nextLut } as typeof c.params.grade)
              : c.params.grade,
        },
      };
    });
    if (!clipsChanged) return t;
    tracksChanged = true;
    return { ...t, clips };
  });

  if (!assetsChanged && !tracksChanged) return state;
  return {
    ...state,
    ...(assetsChanged ? { assets } : {}),
    ...(tracksChanged ? { tracks } : {}),
  };
}

export function relativizeProjectPaths(state: ProjectState, projectDir: string): ProjectState {
  if (!projectDir) return state;
  return transformStatePaths(state, (p) => toPortableRelativePath(p, projectDir));
}

export function resolveProjectPaths(state: ProjectState, projectDir: string): ProjectState {
  if (!projectDir) return state;
  return transformStatePaths(state, (p) => resolvePortablePath(p, projectDir));
}

export function applyProjectPathMap(
  state: ProjectState,
  pathMap: Readonly<Record<string, string>>
): ProjectState {
  const entries = Object.entries(pathMap);
  if (entries.length === 0) return state;
  const lookup = new Map<string, string>();
  for (const [k, v] of entries) {
    lookup.set(k, v);
    lookup.set(toPosixSlashes(k).toLowerCase(), v);
  }
  return transformStatePaths(state, (p) => {
    return lookup.get(p) ?? lookup.get(toPosixSlashes(p).toLowerCase()) ?? p;
  });
}
