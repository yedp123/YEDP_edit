export type ArchiveFormat = 'folder' | 'zip';

export interface ArchiveProjectOptions {
  readonly includeUnusedAssets: boolean;
  readonly includeCache: boolean;
  readonly format: ArchiveFormat;
  readonly archiveName: string;
  readonly destinationParentDir: string;
}

export interface ArchiveAnalysisResult {
  readonly mediaFiles: number;
  readonly mediaBytes: number;
  readonly aiFiles: number;
  readonly aiBytes: number;
  readonly cacheFiles: number;
  readonly cacheBytes: number;
  readonly totalBytes: number;
  readonly missingFiles: readonly string[];
}

export interface ArchiveProjectRequest {
  readonly jobId: string;
  readonly project: unknown;
  readonly projectFilePath: string | null;
  readonly options: ArchiveProjectOptions;
}

export interface ArchiveProjectResult {
  readonly outputPath: string;
  readonly projectJsonPath: string;
  readonly format: ArchiveFormat;
  readonly copiedFiles: number;
  readonly totalBytes: number;
  readonly missingFiles: readonly string[];
}
