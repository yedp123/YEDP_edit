import {
  ClipAssetVariant,
  MediaAsset,
  SequenceSettings,
  Ticks,
  TrackKind,
  TransitionAlignment,
  TransitionKind,
} from '../../contracts';
import { PartialClipParamsPatch } from './projectFactory';
import { BatchPlaceClipItem } from './timelineBatchPlaceReducer';
import { ClipboardClipItem } from './timelineStep6gReducers';
import { CreateAdjustmentClipCommand } from './adjustmentReducers';
import {
  PlaceSourceSubclipCommand,
  SplitClipAtPointsCommand,
  UpdateAssetNotesCommand,
} from './step8dReducers';
import {
  CreateTitleClipsBatchCommand,
  StripSilenceRangesCommand,
} from './step8fReducers';
import {
  AddClipTakeCommand,
  RemoveClipTakeCommand,
  SwitchClipTakeCommand,
} from './takeReducers';
import { RollEditCommand, SlipClipCommand } from './timelineSlipRollReducers';
import { ApplySeamlessCutPointCommand } from './seamCutReducer';
import { CreateTitleClipCommand, UpdateClipTitleCommand } from './titleReducers';
import { KeyframeCommand } from './keyframeReducers';
import { ApplyStemSplitCommand } from './stemSplitReducer';
import { AutoReframeSequenceCommand } from './autoReframeReducer';
import { MoveFolderCommand, SetFolderColorCommand } from './folderReducers';
import { ReplaceAssetCommand } from './assetReplaceReducer';
import { RemapProjectFilePathsCommand } from './projectPathResolver';
import { MoveClipsCommand } from './timelineGroupMoveReducer';

export type EditorCommand =
  | { readonly type: 'renameProject'; readonly projectName: string }
  | { readonly type: 'updateSequenceSettings'; readonly sequence: Partial<SequenceSettings> }
  | {
      readonly type: 'addTrack';
      readonly trackId: string;
      readonly name: string;
      readonly kind: TrackKind;
    }
  | { readonly type: 'removeTrack'; readonly trackId: string }
  | {
      readonly type: 'updateTrackFlags';
      readonly trackId: string;
      readonly name?: string;
      readonly visible?: boolean;
      readonly muted?: boolean;
      readonly solo?: boolean;
      readonly locked?: boolean;
    }
  | { readonly type: 'setTrackHeight'; readonly trackId: string; readonly heightPx: number }
  | {
      readonly type: 'createFolder';
      readonly folderId: string;
      readonly name: string;
      readonly parentId?: string | null;
    }
  | { readonly type: 'renameFolder'; readonly folderId: string; readonly name: string }
  | { readonly type: 'deleteFolder'; readonly folderId: string }
  | { readonly type: 'importAsset'; readonly asset: MediaAsset }
  | { readonly type: 'renameAsset'; readonly assetId: string; readonly name: string }
  | {
      readonly type: 'moveAssetToFolder';
      readonly assetId: string;
      readonly folderId: string | null;
    }
  | { readonly type: 'deleteAsset'; readonly assetId: string }
  | { readonly type: 'removeAssets'; readonly assetIds: readonly string[] }
  | {
      readonly type: 'relinkAsset';
      readonly assetId: string;
      readonly filePath: string;
      readonly isOffline?: boolean;
      readonly name?: string;
      readonly durationTicks?: Ticks;
      readonly width?: number;
      readonly height?: number;
      readonly fps?: SequenceSettings['fps'] | null;
      readonly hasVideo?: boolean;
      readonly hasAudio?: boolean;
      readonly codec?: string;
      readonly fileSizeBytes?: number;
      readonly proxyPath?: string | null;
      readonly waveformPath?: string | null;
      readonly cleanedAudioPath?: string | null;
      readonly thumbnailPath?: string | null;
    }
  | { readonly type: 'clearProjectCachePaths'; readonly cacheRoot?: string }
  | {
      readonly type: 'placeClip';
      readonly clipId: string;
      readonly assetId: string;
      readonly trackId: string;
      readonly timelineStartTicks: Ticks;
      readonly durationTicks?: Ticks;
      readonly sourceInTicks?: Ticks;
      readonly name?: string;
      readonly linkedClipId?: string | null;
      readonly params?: PartialClipParamsPatch;
      readonly overwrite?: boolean;
    }
  | {
      readonly type: 'placeClipsBatch';
      readonly targetTrackId: string;
      readonly startTicks: Ticks;
      readonly items: readonly BatchPlaceClipItem[];
      readonly overwrite?: boolean;
      readonly spawnLinkedAudio?: boolean;
    }
  | {
      readonly type: 'moveClip';
      readonly clipId: string;
      readonly targetTrackId?: string;
      readonly timelineStartTicks: Ticks;
      readonly moveLinked?: boolean;
      readonly overwrite?: boolean;
    }
  | {
      readonly type: 'trimClip';
      readonly clipId: string;
      readonly edge: 'in' | 'out';
      readonly newBoundaryTicks: Ticks;
      readonly ripple?: boolean;
      readonly trimLinked?: boolean;
    }
  | {
      readonly type: 'splitClip';
      readonly clipId: string;
      readonly splitAtTicks: Ticks;
      readonly rightClipId: string;
      readonly splitLinked?: boolean;
      readonly linkedRightClipId?: string;
    }
  | { readonly type: 'deleteClip'; readonly clipId: string; readonly deleteLinked?: boolean }
  | {
      readonly type: 'rippleDeleteClip';
      readonly clipId: string;
      readonly deleteLinked?: boolean;
      readonly rippleAllUnlockedTracks?: boolean;
    }
  | {
      readonly type: 'closeTrackGap';
      readonly trackId: string;
      readonly gapStartTicks: Ticks;
      readonly gapEndTicks: Ticks;
    }
  | {
      readonly type: 'setClipLink';
      readonly clipId: string;
      readonly linkedClipId: string | null;
    }
  | {
      readonly type: 'setClipFades';
      readonly clipId: string;
      readonly fadeInTicks?: Ticks;
      readonly fadeOutTicks?: Ticks;
      readonly updateLinked?: boolean;
    }
  | {
      readonly type: 'addTransition';
      readonly transitionId: string;
      readonly trackId: string;
      readonly fromClipId: string | null;
      readonly toClipId: string | null;
      readonly kind: TransitionKind;
      readonly alignment?: TransitionAlignment;
      readonly durationTicks: Ticks;
    }
  | {
      readonly type: 'updateTransition';
      readonly transitionId: string;
      readonly kind?: TransitionKind;
      readonly durationTicks?: Ticks;
    }
  | { readonly type: 'removeTransition'; readonly transitionId: string }
  | {
      readonly type: 'addMarker';
      readonly markerId: string;
      readonly positionTicks: Ticks;
      readonly label: string;
      readonly color?: string;
    }
  | { readonly type: 'removeMarker'; readonly markerId: string }
  | { readonly type: 'moveMarker'; readonly markerId: string; readonly positionTicks: Ticks }
  | { readonly type: 'renameMarker'; readonly markerId: string; readonly label: string }
  | {
      readonly type: 'updateMarker';
      readonly markerId: string;
      readonly label?: string;
      readonly color?: string;
    }
  | {
      readonly type: 'updateClipParams';
      readonly clipId: string;
      readonly params: PartialClipParamsPatch;
    }
  | {
      readonly type: 'batchUpdateClipParams';
      readonly updates: readonly {
        readonly clipId: string;
        readonly params: PartialClipParamsPatch;
      }[];
    }
  | {
      readonly type: 'swapClipAssetVariant';
      readonly clipId: string;
      readonly targetAssetId: string;
      readonly upscaledAsset?: MediaAsset;
      readonly variant?: ClipAssetVariant;
      readonly sourceInTicks?: Ticks;
      readonly durationTicks?: Ticks;
      readonly maskToggle?: { readonly maskId: string; readonly enabled: boolean };
    }
  | {
      readonly type: 'setClipSpeed';
      readonly clipId: string;
      readonly speed: number;
      readonly reversed?: boolean;
      readonly updateLinked?: boolean;
    }
  | {
      readonly type: 'freezeLastFrame';
      readonly clipId: string;
      readonly freezeClipId: string;
      readonly durationTicks?: Ticks;
    }
  | {
      readonly type: 'freezeFrameAtPlayhead';
      readonly clipId: string;
      readonly playheadTicks: Ticks;
      readonly freezeClipId: string;
      readonly rightClipId: string;
      readonly durationTicks?: Ticks;
    }
  | {
      readonly type: 'pasteClips';
      readonly clips: readonly ClipboardClipItem[];
      readonly targetStartTicks: Ticks;
      readonly targetVideoTrackId?: string | null;
      readonly targetAudioTrackId?: string | null;
    }
  | {
      readonly type: 'deleteClips';
      readonly clipIds: readonly string[];
      readonly deleteLinked?: boolean;
    }
  | {
      readonly type: 'setInOutRange';
      readonly inPointTicks?: Ticks | null;
      readonly outPointTicks?: Ticks | null;
    }
  | CreateTitleClipCommand
  | UpdateClipTitleCommand
  | CreateAdjustmentClipCommand
  | AddClipTakeCommand
  | SwitchClipTakeCommand
  | RemoveClipTakeCommand
  | SlipClipCommand
  | RollEditCommand
  | ApplySeamlessCutPointCommand
  | SplitClipAtPointsCommand
  | UpdateAssetNotesCommand
  | PlaceSourceSubclipCommand
  | CreateTitleClipsBatchCommand
  | StripSilenceRangesCommand
  | KeyframeCommand
  | ApplyStemSplitCommand
  | AutoReframeSequenceCommand
  | MoveClipsCommand
  | MoveFolderCommand
  | SetFolderColorCommand
  | ReplaceAssetCommand
  | RemapProjectFilePathsCommand;
