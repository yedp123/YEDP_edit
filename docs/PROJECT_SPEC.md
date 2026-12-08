YEDP Edit

Project Vision, Scope & Functional Specification

1. Project Overview

YEDP Edit is a desktop-oriented video editing application designed around one core idea:

«Make video editing fast, direct, and frictionless.»

The application should allow a user to open a project, import or access video files, place them on a timeline, cut and arrange shots, perform basic visual and audio adjustments, and export a finished video without needing to configure a complicated professional editing environment.

The initial motivation comes from AI-generated video workflows, where the user frequently needs to assemble many short generated clips, fix continuity problems, match shots, clean up audio, upscale footage, and perform small compositing operations.

However, the application should not be designed exclusively as an AI-video editor.

The long-term goal is for YEDP Edit to become the user's general-purpose video editing application for both AI-generated and conventional video.

The AI-video workflow is simply the environment that exposes many of the frustrations and missing tools particularly clearly.

The application should therefore be thought of as:

«A lightweight, modern video editor with AI-native tools built into the editing workflow.»

It should borrow familiar interaction patterns from applications such as Adobe Premiere Pro and After Effects where they make sense, while simplifying the overall experience and eliminating unnecessary complexity.

---

2. Core Design Philosophy

The most important principle is:

«Don't remove power. Remove friction.»

The application should not try to compete feature-for-feature with DaVinci Resolve, Premiere Pro, or After Effects.

Instead, it should concentrate on the operations that are used constantly during everyday editing.

A typical user should be able to:

1. Open the application.
2. Create/open a project.
3. See their project files.
4. Drag video clips into the timeline.
5. Cut and rearrange them.
6. Preview the result immediately with audio.
7. Select a clip and modify its properties.
8. Apply transitions, masks, colour adjustments, or audio processing when needed.
9. Use AI-specific tools such as Shot Match without leaving the application.
10. Export the finished video.

The application should avoid forcing the user into a complicated workflow simply because advanced functionality exists.

---

3. Target User

The primary target user is a technically capable creative person who:

- Works with video regularly but does not want to become a professional post-production specialist.
- Is comfortable with tools such as After Effects and Premiere but finds them unnecessarily cumbersome for simple projects.
- May work with AI-generated video, conventional video, animation, screen recordings, motion graphics, or mixed media.
- Wants fast iteration.
- Values direct manipulation over complex configuration.
- Frequently performs small edits that do not justify creating a complicated production environment.

Example use case:

«"I have eight video clips. I want to put them together, cut a few seconds from each, add two transitions, adjust the colour, clean up the voice, add some ambience, and export."»

The application should make this feel almost trivial.

---

4. What Problem Are We Solving?

Traditional professional video applications are extremely powerful, but they often introduce unnecessary friction for simple editing.

Common frustrations include:

- Slow startup/project setup.
- Complex project structures.
- Excessive panels and controls.
- Slow timeline interaction.
- Slow video preview.
- Poor audio preview workflows.
- Needing to render or cache things just to judge an effect.
- Switching between multiple applications for different tasks.
- Repeated manual colour matching.
- Repeated manual masking.
- AI-generated footage requiring specialized cleanup.
- AI video tools existing outside the editor rather than inside the editing workflow.

YEDP Edit should solve this by making the timeline the center of the application and making tools contextual.

The user should be able to think:

«"I need to fix this shot."»

rather than:

«"Which application, panel, composition, effect, sequence, or workflow do I need to configure first?"»

---

5. Product Positioning

YEDP Edit is NOT intended initially to be:

- A Premiere Pro replacement.
- An After Effects replacement.
- A DaVinci Resolve replacement.
- A full professional color-grading suite.
- A full motion graphics package.
- A complete VFX compositor.
- A professional DAW.
- A 3D application.

Instead:

«It is a fast editing environment with enough compositing, colour, audio, and AI functionality to finish a video without constantly leaving the application.»

The application should feel closer to:

Premiere's timeline + After Effects' direct visual controls + AI-native production tools

without inheriting the full complexity of those applications.

---

6. High-Level Interface

The initial interface should use a familiar professional-editor layout.

Main layout

Top bar

Contains:

- Application name/logo.
- File.
- Edit.
- View.
- Project.
- Export.
- Project name.
- Export shortcut.

The top bar should remain visually simple.

---

Left panel — Project / Assets

The left panel manages project assets.

It should support a familiar folder/tree structure.

Example:

Project

- Shots
  - Shot_01.mp4
  - Shot_02.mp4
  - Shot_03.mp4
- Audio
  - Dialogue.wav
  - Music.wav
  - Ambience.wav
- Images
- References
- Exports

Initial functionality:

- Create folder.
- Rename folder.
- Delete folder.
- Import files.
- Rename assets.
- Select assets.
- Basic search/filter.
- Drag assets into timeline.
- Preview/select assets.

The project panel should feel familiar to anyone who has used a professional creative application.

---

7. Center Area — Video Viewer

The center of the application contains the main video preview.

The viewer should display:

- Current frame.
- Timeline playback position.
- Basic playback controls.
- Resolution information.
- FPS information.
- Optional proxy/performance information.

Basic playback:

- Play.
- Pause.
- Previous frame.
- Next frame.
- Jump/playhead navigation.

The viewer should prioritize fast playback and immediate feedback.

The application should avoid unnecessary rendering whenever possible.

---

8. Workflow Tabs

Above or around the video viewer should be a small set of workflow tabs.

Initial tabs:

Composition

Used for:

- Transform.
- Position.
- Scale.
- Rotation.
- Opacity.
- Blend mode.
- Crop.
- Masks.
- Basic compositing.
- Basic visual adjustments.

Shot Matcher

Dedicated workflow for matching the appearance of shots.

Features include:

- Select reference clip.
- Select target clip.
- Preview reference/target.
- Automatic matching.
- Match strength.
- Sampling method.
- Subject/background matching options.
- Batch matching.
- Before/after preview.

This is one of the application's signature AI/video-production features.

Sound Edit

Dedicated audio workflow.

Features include:

- Volume.
- Pan.
- Voice processing.
- Noise reduction.
- Voice clarity.
- Compression.
- Limiting.
- Basic EQ.
- Ambience/music/dialogue balancing.

Color

Dedicated basic colour workflow.

Features include:

- Exposure.
- Contrast.
- Highlights.
- Shadows.
- Saturation.
- Temperature.
- Tint.
- Basic curves or equivalent controls later.
- Auto balance.
- Copy/paste colour adjustments.

Additional workflow tabs can be added later.

---

9. Right Panel — Contextual Properties

The right panel changes depending on the selected workflow and selected object.

The philosophy is:

«Only show the controls relevant to what the user is currently doing.»

For example:

If a video clip is selected in Composition:

- Transform
- Appearance
- Mask
- Blend mode

If Shot Matcher is selected:

- Reference
- Target
- Matching settings
- Batch operations

If Sound Edit is selected:

- Volume
- Cleanup
- EQ
- Compression
- Limiter

If Color is selected:

- Exposure
- Contrast
- Highlights
- Shadows
- Saturation
- Temperature

This keeps the main interface clean while still allowing advanced functionality.

---

10. Timeline

The timeline is the central editing workspace.

It should be heavily inspired by the usability of Premiere's timeline.

The initial timeline should support:

- Multiple video tracks.
- Multiple audio tracks.
- Clip placement.
- Clip trimming.
- Clip splitting.
- Moving clips.
- Snapping.
- Selection.
- Ripple-style operations.
- Audio/video linking.
- Basic transitions.
- Markers.
- Timeline zoom.
- Playhead positioning.

The first implementation does NOT need to support every professional timeline feature.

The priority is:

«Fast, predictable editing.»

---

11. Timeline Toolbar

A compact toolbar should always be visible above the timeline.

Likely tools:

- Selection.
- Blade/Split.
- Trim.
- Ripple.
- Snap.
- Link/Unlink.
- Marker.
- Add transition.
- Add audio.
- Timeline zoom.

The user should not have to dig through menus for common editing operations.

Keyboard shortcuts should eventually be supported for frequently used operations.

---

12. Permanent Audio VU Meter

A small audio VU/level meter should remain visible beside the timeline.

Its purpose is not to provide a complete professional mixing environment.

It should simply answer:

«"Is my audio level healthy?"»

The meter should provide:

- Left/right channels.
- Peak indication.
- Clipping indication.
- Current level.
- Optional peak hold.

A more advanced audio panel can be opened when needed.

---

13. Core Editing Features — V1

The first functional version should prioritize the following.

Project management

- Create project.
- Open project.
- Save project.
- Save As.
- Import media.
- Folder organization.
- Rename/delete assets.

Video editing

- Add clips to timeline.
- Move clips.
- Trim clips.
- Split clips.
- Delete clips.
- Ripple delete.
- Multiple tracks.
- Snap.
- Basic transitions.
- Playback.

Viewer

- Play/pause.
- Scrubbing.
- Frame stepping.
- Resolution information.
- FPS information.
- Timeline synchronization.

Basic composition

- Position.
- Scale.
- Rotation.
- Opacity.
- Crop.
- Blend modes.
- Basic masks.

Basic colour

- Exposure.
- Contrast.
- Highlights.
- Shadows.
- Saturation.
- Temperature.
- Tint.

Basic audio

- Volume.
- Pan.
- Mute/solo.
- Basic EQ.
- Noise reduction.
- Compression.
- Limiting.
- Voice clarity processing.

Export

- Common video formats.
- Resolution selection.
- FPS selection.
- Audio settings.
- Quality/bitrate settings.
- Export progress.
- Cancel export.

---

14. AI-Native Features

AI functionality should be integrated into the normal editing workflow rather than treated as a separate application.

The first important AI tool is:

Shot Match

Shot Match should allow the user to make multiple generated or conventional clips visually consistent.

Basic workflow:

1. Select reference clip.
2. Select target clip(s).
3. Analyze the footage.
4. Match colour/appearance.
5. Preview the result.
6. Apply.
7. Continue editing immediately.

Important functionality:

- Reference frame/segment selection.
- Target selection.
- Match strength.
- Colour matching.
- Exposure matching.
- Contrast matching.
- Subject-aware matching where possible.
- Background-aware matching.
- Before/after preview.
- Batch matching.

Batch Match

This should be treated as an important workflow rather than a separate application.

Example:

Reference:

"Master_Shot.mp4"

Targets:

- Shot_02.mp4
- Shot_03.mp4
- Shot_04.mp4
- Shot_05.mp4
- Shot_06.mp4

Click:

Match Selected Clips

The application processes them automatically.

---

15. Future AI Features

These should NOT necessarily be part of V1.

Potential future features include:

AI Character Masking

Automatically isolate a character or subject.

Object Removal

Remove unwanted objects from a shot.

AI Upscaling

Upscale selected clips directly from the timeline.

Frame Interpolation

Generate intermediate frames where useful.

Voice Cleanup

Improve AI-generated or poorly recorded voices.

Dialogue Processing

Make synthetic voices sound more natural through:

- compression
- EQ
- dynamics
- subtle variation
- noise/room processing

AI Retouching

Quick cleanup of:

- face artifacts
- hands
- clothing problems
- background artifacts

Generative Fill

Potential future integration.

These should be added only when they provide clear value to the editing workflow.

---

16. AI Video Metadata

A longer-term concept is that AI-generated shots may contain additional information.

For example:

- Generation model.
- Prompt.
- Seed.
- Reference image.
- Character.
- Environment.
- Generation settings.
- Upscaling information.
- Previous/next shot relationship.
- Source generation clip.
- Version.

This could eventually allow a timeline shot to behave more like a production object than a simple video file.

However, this should NOT complicate the initial editor.

It is a future architectural consideration.

---

17. "Shot" as a Potential First-Class Concept

Traditional editors mostly think in terms of clips.

YEDP Edit could eventually think in terms of shots.

A shot could contain:

- Video.
- Audio.
- Reference image.
- Character identity.
- Colour relationship.
- Generation metadata.
- Alternate versions.
- Previous shot.
- Next shot.
- Matching information.

This would be particularly useful for AI-generated productions.

However, the initial implementation should still behave like a conventional editor.

The more advanced shot abstraction can be introduced later.

---

18. Performance Philosophy

Performance is extremely important.

The application should feel immediate.

Priorities:

1. Fast startup.
2. Fast project loading.
3. Fast timeline interaction.
4. Fast scrubbing.
5. Fast playback.
6. Audio should play during timeline preview.
7. Minimize unnecessary rendering.
8. Cache intelligently.
9. Process expensive AI operations asynchronously.
10. Never freeze the entire UI during long processing tasks.

A key frustration this application is trying to solve is:

«"I shouldn't have to render a section just to find out whether I like it."»

The architecture should therefore distinguish between:

- Real-time operations.
- Cached operations.
- Background processing.
- Final export.

---

19. Non-Goals for V1

To prevent scope explosion, the following should explicitly NOT be priorities for the first version:

- Full 3D compositing.
- Full node-based compositing.
- Professional colour grading comparable to DaVinci.
- Full motion graphics system.
- Advanced particle systems.
- Full 3D camera tracking.
- Professional 3D tracking.
- Advanced rotoscoping.
- Full DAW functionality.
- Collaborative editing.
- Cloud project storage.
- User accounts.
- Online asset marketplace.
- Generative video model hosting.
- Building a complete AI model ecosystem.

These may eventually become possible integrations, but they should not distract from the core editor.

---

20. V1 Success Criteria

The first meaningful version should allow a user to complete a simple video without leaving the application.

Example:

Input

10 video clips

+ dialogue
+ music
+ ambience

Workflow

1. Import media.
2. Organize files.
3. Add clips to timeline.
4. Trim and arrange.
5. Add transitions.
6. Adjust basic composition.
7. Match inconsistent shots.
8. Adjust colour.
9. Clean up dialogue.
10. Add ambience/music.
11. Check VU meter.
12. Preview the entire video.
13. Export.

If this workflow feels fast and pleasant, V1 has succeeded.

It does not matter if the application lacks 200 advanced features.

---

21. User Experience Principles

Principle 1 — Familiar where familiarity helps

Use established concepts:

- Timeline.
- Tracks.
- Project files.
- Properties.
- Viewer.
- Playhead.
- Layers.
- Folders.

Do not reinvent these unnecessarily.

Principle 2 — Contextual complexity

Advanced controls should appear when relevant.

Principle 3 — Direct manipulation

Whenever possible:

«Select → change → see result immediately.»

Principle 4 — Minimal setup

A simple project should require almost no configuration.

Principle 5 — Fast feedback

Every action should produce visible feedback quickly.

Principle 6 — Don't hide common actions

Frequently used editing tools should remain visible.

Principle 7 — AI should feel native

AI tools should behave like normal editing tools rather than external services.

Principle 8 — Progressive disclosure

Simple by default.

Powerful when needed.

---

22. Visual Design Direction

The interface should be:

- Dark.
- Professional.
- Clean.
- Compact but not cramped.
- Neutral rather than overly futuristic.
- Visually quiet.
- Designed for long sessions.

Avoid:

- Excessive gradients.
- Giant buttons.
- Overly decorative AI aesthetics.
- Excessive glowing effects.
- Huge empty spaces.
- Too many floating windows.

The application should feel like a serious creative tool.

The interface should prioritize information hierarchy and usability over visual novelty.

---

23. Technical Architecture Philosophy

The application should be modular.

Major systems should be separated conceptually:

- Project system.
- Asset manager.
- Timeline.
- Playback engine.
- Video processing.
- Audio processing.
- Composition system.
- Masking system.
- Colour system.
- AI processing system.
- Export system.
- UI/workflow system.

AI tools should ideally communicate with the editor through well-defined processing interfaces.

For example:

Timeline
   ↓
Selected Clips
   ↓
Processing Operation
   ↓
Shot Match / Upscale / Mask / etc.
   ↓
Processed Result
   ↓
Timeline

The UI should not become tightly coupled to individual processing implementations.

This will make it easier to add future AI tools.

---

24. Prototype Strategy

Before building the full application, create a functional UI prototype.

The prototype should focus on:

- Overall layout.
- Panel hierarchy.
- Timeline interaction.
- Workflow tabs.
- Properties panel.
- Project browser.
- Viewer.
- Audio meter.
- Basic state switching.

The prototype does not initially need real video processing.

The purpose is to answer:

«Does this interface feel good to use?»

Only after the interface feels right should deeper video functionality be implemented.

---

25. Suggested Development Phases

Phase 0 — UI Prototype

Build the complete interface with mock data.

No real video processing required.

Validate:

- Layout.
- Navigation.
- Workflow tabs.
- Properties.
- Timeline appearance.
- Project browser.
- Overall usability.

---

Phase 1 — Basic Media Engine

Implement:

- Project creation.
- Media import.
- Video decoding.
- Timeline.
- Playback.
- Scrubbing.
- Basic audio playback.
- Clip placement.
- Trim.
- Split.
- Delete.
- Export.

At this stage it becomes a real basic editor.

---

Phase 2 — Composition

Add:

- Transform.
- Crop.
- Opacity.
- Blend modes.
- Basic masks.
- Basic colour.

---

Phase 3 — Audio

Add:

- Multiple audio tracks.
- Volume.
- Pan.
- EQ.
- Compression.
- Limiter.
- Noise reduction.
- Voice processing.
- VU meters.

---

Phase 4 — Shot Matching

Integrate the ShotMatch technology.

Add:

- Reference selection.
- Target selection.
- Matching.
- Preview.
- Apply.
- Batch Match.

This is the first major AI-native feature.

---

Phase 5 — AI Video Tools

Potentially add:

- AI masking.
- AI object removal.
- Upscaling.
- Frame interpolation.
- AI voice processing.
- Other tools based on actual production needs.

---

Phase 6 — Advanced Production Workflow

Only after the basic editor is proven should more ambitious ideas be considered:

- Shot metadata.
- Character references.
- AI generation metadata.
- Alternate shot versions.
- Prompt storage.
- Character/world relationships.
- Automated shot organization.
- AI-assisted editing.

---

26. Important Scope Rule

The project should follow this rule:

«Build the editor around recurring real-world problems, not hypothetical features.»

If a feature is not repeatedly useful during actual editing, it should not automatically be added.
The developer should resist the temptation to build:
"Wouldn't it be cool if..."
unless the feature supports the core editing workflow.
The application should grow organically from actual usage.
27. The Long-Term Vision
The ultimate vision is not simply a lightweight video editor.
It is a creative production environment where video editing, AI tools, compositing, audio processing, and eventually AI-generation workflows can coexist.
A future user could potentially:
Create a character.
Generate or import footage.
Build shots.
Arrange shots on a timeline.
Match visual continuity.
Fix masks and artifacts.
Process audio.
Generate alternate versions.
Upscale.
Export.
But this should happen gradually.
The foundation must remain a good video editor.
The application should never become so AI-focused that ordinary video editing becomes awkward.
28. The Core Product Statement
If the entire project needed to be reduced to one sentence:
YEDP Edit is a fast, focused video editor that makes everyday editing effortless while bringing AI-native tools directly into the timeline.
And the philosophy behind it:
Open it. Drop your footage in. Edit. Fix what needs fixing. Export.
No unnecessary ceremony.
No giant production pipeline unless you actually need one.
29. Example Ideal Session
A user launches YEDP Edit.
They create:
My Video
They drag five MP4 files into the project.
They create a folder called:
Shots
They drag the clips into the timeline.
They trim the beginning and end of several clips.
They insert a transition.
They select one problematic shot.
They open Shot Matcher.
They select the previous shot as reference.
They click:
Auto Match
The shot updates.
They open Composition.
They slightly adjust scale and position.
They open Sound Edit.
They enable voice cleanup and reduce the ambience.
They watch the complete sequence.
The VU meter shows healthy levels.
They click:
Export
Choose:
1080p
24fps
H.264
Export.
Done.
The entire process should feel closer to editing a document than operating a post-production facility.
30. Final Development Principle
The most important question during development should always be:
"Does this make editing faster, clearer, or more enjoyable?"
If yes, investigate it.
If no, question why it exists.
YEDP Edit should not try to win through feature count.
It should win through workflow quality.
The goal is to create the editor that makes the user think:
"Why would I open Premiere for this?"
