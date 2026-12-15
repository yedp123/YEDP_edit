export type ShortcutCategory =
  | 'Playback & Source'
  | 'Timeline & Editing'
  | 'Viewer, Masks & Titles'
  | 'Clipboard, Grade & App';

export interface ShortcutEntry {
  readonly id: string;
  readonly category: ShortcutCategory;
  readonly action: string;
  readonly keysLabel: string;
  readonly description: string;
  readonly highlightKeys: readonly string[];
  readonly mouseHint?: string;
}

export const SHORTCUT_CATEGORIES: readonly ShortcutCategory[] = [
  'Playback & Source',
  'Timeline & Editing',
  'Viewer, Masks & Titles',
  'Clipboard, Grade & App',
];

export const ALL_SHORTCUTS: readonly ShortcutEntry[] = [
  // Playback & Source
  {
    id: 'play-pause',
    category: 'Playback & Source',
    action: 'Play / Pause',
    keysLabel: 'Space',
    description: 'Toggle playback in the active Program Timeline or Source Monitor.',
    highlightKeys: ['Space'],
  },
  {
    id: 'shuttle',
    category: 'Playback & Source',
    action: 'Shuttle Back / Stop / Forward',
    keysLabel: 'J / K / L',
    description: 'Press J or L repeatedly to shuttle 1x, 2x, 4x backward/forward; K pauses.',
    highlightKeys: ['J', 'K', 'L'],
  },
  {
    id: 'step-frame',
    category: 'Playback & Source',
    action: 'Step -1 / +1 Frame',
    keysLabel: '← / →',
    description: 'Step the playhead backward or forward by exactly 1 sequence frame.',
    highlightKeys: ['ArrowLeft', 'ArrowRight'],
  },
  {
    id: 'jump-ends',
    category: 'Playback & Source',
    action: 'Jump to Start / End',
    keysLabel: 'Home / End',
    description: 'Jump the playhead to 00:00:00:00 or the end of the active timeline/clip.',
    highlightKeys: ['Home', 'End'],
  },
  {
    id: 'mark-in-out',
    category: 'Playback & Source',
    action: 'Mark In / Out / Clear',
    keysLabel: 'I / O / Alt+X',
    description: 'Set In or Out range points at the playhead (Timeline or Source Monitor); Alt+X clears.',
    highlightKeys: ['I', 'O', 'Alt', 'X'],
  },
  {
    id: 'source-insert',
    category: 'Playback & Source',
    action: 'Source Insert / Overwrite',
    keysLabel: ', (F9) / . (F10)',
    description: 'Insert (ripple) or Overwrite the marked Source Monitor sub-clip at the playhead.',
    highlightKeys: ['Comma', 'Period', 'F9', 'F10'],
  },

  // Timeline & Editing
  {
    id: 'tools',
    category: 'Timeline & Editing',
    action: 'Select / Blade / Slip Tool',
    keysLabel: 'V / C / Y',
    description: 'Switch timeline tool: V = Select, C = Blade (Cut), Y = Slip Edit.',
    highlightKeys: ['V', 'C', 'Y'],
  },
  {
    id: 'split-playhead',
    category: 'Timeline & Editing',
    action: 'Split at Playhead',
    keysLabel: 'S / Ctrl+K',
    description: 'Split selected clips (or all unlocked clips under the playhead) into two.',
    highlightKeys: ['S', 'Ctrl', 'K'],
  },
  {
    id: 'zoom-inout',
    category: 'Timeline & Editing',
    action: 'Zoom Timeline In / Out',
    keysLabel: '+ / - / Ctrl+Wheel',
    description: 'Zoom timeline in or out anchored to the playhead (or cursor with Ctrl+Wheel).',
    highlightKeys: ['Equal', 'Minus', 'Ctrl'],
    mouseHint: 'Ctrl + Wheel',
  },
  {
    id: 'fit-timeline',
    category: 'Timeline & Editing',
    action: 'Fit Timeline to View',
    keysLabel: 'Shift+Z',
    description: 'Zoom out to fit the entire edited sequence inside the timeline viewport.',
    highlightKeys: ['Shift', 'Z'],
  },
  {
    id: 'nudge-clips',
    category: 'Timeline & Editing',
    action: 'Nudge Selected Clips (±1 / ±5f)',
    keysLabel: 'Alt+← / → (Shift ±5f)',
    description: 'Move selected clips and linked partners by 1 frame, or 5 frames with Shift.',
    highlightKeys: ['Alt', 'Shift', 'ArrowLeft', 'ArrowRight'],
  },
  {
    id: 'marquee-select',
    category: 'Timeline & Editing',
    action: 'Marquee / Multi-Select',
    keysLabel: 'Shift+Drag / Ctrl+Click',
    description: 'Drag a selection box across tracks with Shift+Drag, or toggle clips with Ctrl+Click.',
    highlightKeys: ['Shift', 'Ctrl'],
    mouseHint: '+ Drag / Click',
  },
  {
    id: 'slip-roll',
    category: 'Timeline & Editing',
    action: 'Slip / Rolling Edit',
    keysLabel: 'Alt+Shift+Drag / Alt+Drag',
    description: 'Alt+Shift+Drag clip body to Slip source in/out; Alt+Drag a cut edge to Roll.',
    highlightKeys: ['Alt', 'Shift'],
    mouseHint: '+ Drag',
  },
  {
    id: 'unlink-overwrite',
    category: 'Timeline & Editing',
    action: 'Unlink Move / Overwrite Drop',
    keysLabel: 'Alt+Drag (Clip)',
    description: 'Hold Alt while dragging a clip to temporarily unlink A/V or overwrite on drop.',
    highlightKeys: ['Alt'],
    mouseHint: '+ Drag',
  },
  {
    id: 'alt-take',
    category: 'Timeline & Editing',
    action: 'Add / Cycle Clip Takes',
    keysLabel: 'Ctrl+Alt+Drop / [ ]',
    description: 'Drop an asset onto a clip with Ctrl+Alt to add an alternate take; [ / ] cycles takes.',
    highlightKeys: ['Ctrl', 'Alt', 'BracketLeft', 'BracketRight'],
    mouseHint: '+ Drop',
  },
  {
    id: 'freeze-frame',
    category: 'Timeline & Editing',
    action: 'Freeze Current Frame',
    keysLabel: 'Shift+F',
    description: 'Insert a hold-frame clip at the current playhead position.',
    highlightKeys: ['Shift', 'F'],
  },
  {
    id: 'title-marker',
    category: 'Timeline & Editing',
    action: 'Add Title / Marker',
    keysLabel: 'T / M',
    description: 'T inserts a rich text Title clip at the playhead; M drops a timeline Marker.',
    highlightKeys: ['T', 'M'],
  },
  {
    id: 'delete-ripple',
    category: 'Timeline & Editing',
    action: 'Delete / Ripple Delete',
    keysLabel: 'Del / Shift+Del',
    description: 'Delete removes selected clips/transitions/gaps; Shift+Del ripples downstream clips.',
    highlightKeys: ['Delete', 'Backspace', 'Shift'],
  },

  // Viewer, Masks & Titles
  {
    id: 'viewer-zoom-pan',
    category: 'Viewer, Masks & Titles',
    action: 'Viewer Zoom / Pan',
    keysLabel: 'Wheel / Middle-Drag',
    description: 'Scroll wheel over Viewer to zoom (0.25x–8x); Middle-click drag or Hand tool to pan.',
    highlightKeys: [],
    mouseHint: 'Wheel / Middle-Drag',
  },
  {
    id: 'mask-vertex',
    category: 'Viewer, Masks & Titles',
    action: 'Remove Mask Vertex',
    keysLabel: 'Alt+Click',
    description: 'Hold Alt and click a Polygon/Lasso mask vertex in the Viewer to delete it.',
    highlightKeys: ['Alt'],
    mouseHint: '+ Click Vertex',
  },
  {
    id: 'gizmo-axis',
    category: 'Viewer, Masks & Titles',
    action: 'Lock Transform / Scale Axis',
    keysLabel: 'Shift+Drag (Viewer)',
    description: 'Hold Shift while dragging a Viewer transform or scale handle to lock X/Y axis.',
    highlightKeys: ['Shift'],
    mouseHint: '+ Drag Handle',
  },
  {
    id: 'title-apply',
    category: 'Viewer, Masks & Titles',
    action: 'Apply / Cancel Title Edit',
    keysLabel: 'Ctrl+Enter / Esc',
    description: 'Commit inline Viewer title text editing with Ctrl+Enter or discard with Esc.',
    highlightKeys: ['Ctrl', 'Enter', 'Escape'],
  },

  // Clipboard, Grade & App
  {
    id: 'command-palette',
    category: 'Clipboard, Grade & App',
    action: 'Command Palette (Find)',
    keysLabel: 'Ctrl+F',
    description: 'Search and jump to any menu action, timeline clip, or project asset.',
    highlightKeys: ['Ctrl', 'F'],
  },
  {
    id: 'shortcuts-help',
    category: 'Clipboard, Grade & App',
    action: 'Keyboard Shortcuts',
    keysLabel: '?',
    description: 'Open this interactive keyboard shortcuts reference.',
    highlightKeys: ['Shift', 'Slash'],
  },
  {
    id: 'undo-redo',
    category: 'Clipboard, Grade & App',
    action: 'Undo / Redo',
    keysLabel: 'Ctrl+Z / Y / Shift+Z',
    description: 'Undo the last edit with Ctrl+Z; Redo with Ctrl+Y or Ctrl+Shift+Z.',
    highlightKeys: ['Ctrl', 'Z', 'Y', 'Shift'],
  },
  {
    id: 'clipboard-clips',
    category: 'Clipboard, Grade & App',
    action: 'Cut / Copy / Paste / Duplicate',
    keysLabel: 'Ctrl+X / C / V / D',
    description: 'Cut, Copy, Paste at playhead, or Duplicate selected clips at their tail.',
    highlightKeys: ['Ctrl', 'X', 'C', 'V', 'D'],
  },
  {
    id: 'clipboard-grade',
    category: 'Clipboard, Grade & App',
    action: 'Copy / Paste Color Grade',
    keysLabel: 'Ctrl+Alt+C / V',
    description: 'Copy OKLab color grade + LUT from the selected clip and paste onto other clips.',
    highlightKeys: ['Ctrl', 'Alt', 'C', 'V'],
  },
  {
    id: 'project-files',
    category: 'Clipboard, Grade & App',
    action: 'New / Open / Save / Save As',
    keysLabel: 'Ctrl+N / O / S / Shift+S',
    description: 'Create a new project, open a .yedp.json file, or save your current project.',
    highlightKeys: ['Ctrl', 'N', 'O', 'S', 'Shift'],
  },
];
