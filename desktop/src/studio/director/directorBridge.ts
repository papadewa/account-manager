import type {
  StudioProject,
  CharacterItem,
  ShotItem,
  CanvasEdgeRecord,
  CanvasExtraNode,
} from "../types";
import { defaultCanvasEdges, defaultCanvasPositions } from "../canvasGraph";
import type { DirectorData, DirectorEpisode } from "./types";
import {
  dedupeCharacterNames,
  dedupeCharacterRecords,
  isSameCharacterName,
  normalizeCharacterName,
} from "../../../../shared/directorCharacters.js";
import { dedupePropRecords, propsForScene } from "../../../../shared/directorProps.js";
import { rebalanceOmniFlashDurations, resolveOmniFlashModel } from "../../../../shared/omniFlash.js";

function safeToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "character";
}

/**
 * Converts one Director episode into the app's canonical StudioProject model.
 * It deliberately reuses characters/shots/canvasLayout rather than adding a
 * parallel graph type, so Flow Canvas and Auto-Pilot consume it unchanged.
 */
export function buildStudioProjectFromEpisode(
  director: DirectorData,
  episode: DirectorEpisode,
  options: {
    existingProjectId?: string;
    existingProject?: StudioProject;
    targetAccountId?: string;
    title?: string;
  } = {}
): StudioProject {
  const now = Date.now();
  const characters: CharacterItem[] = [];
  const characterAliases: Array<{ name: string; id: string }> = [];

  const directorCharacters = dedupeCharacterRecords(director.characters || []);
  const propBible = dedupePropRecords(director.props || []);

  for (const scene of episode.scenes) {
    for (const rawName of dedupeCharacterNames(scene.characters)) {
      const name = normalizeCharacterName(rawName);
      if (!name) continue;
      if (characterAliases.some((alias) => isSameCharacterName(alias.name, name))) continue;
      const id = `@${safeToken(name)}`;
      characterAliases.push({ name, id });

      const profile = directorCharacters.find((dc) => isSameCharacterName(dc.name, name));
      const descParts = [
        profile?.role,
        profile?.visualAnchor,
        profile?.wardrobe ? `Pakaian: ${profile.wardrobe}` : "",
      ].filter(Boolean);

      characters.push({
        id,
        name,
        description: descParts.length > 0 ? descParts.join(" • ") : `Tokoh dalam ${episode.title}.`,
        // The uploaded Character Sheet travels with the handoff, so the Flow
        // Canvas character node already shows the locked face.
        imageRef: profile?.portraitUrl || undefined,
      });
    }
  }

  const prevEpisode =
    episode.number > 1 ? director.episodes.find((e) => e.number === episode.number - 1) : undefined;
  const handoffRef = episode.lastFrameReference || prevEpisode?.lastFrameReference;

  // Storyboard durations must exist in the menu of the chosen Omni revision,
  // otherwise Flow rejects the shot while configuring the settings sheet.
  // Durations are snapped to that menu and kept close to the episode target.
  const episodeSceneSeconds = episode.scenes.map((scene) => Math.max(1, scene.durationSeconds || 4));
  const modelDurations = rebalanceOmniFlashDurations(
    director.videoModel,
    episodeSceneSeconds,
    episodeSceneSeconds.reduce((sum, seconds) => sum + seconds, 0)
  );

  const shots: ShotItem[] = episode.scenes.map((scene, index) => {
    let prompt = scene.visualPrompt || scene.action;
    // The shot only stores a free-text location label. Resolve it against the
    // Environment Bible so the prompt carries the place description and the
    // shot keeps the location photo as its visual reference.
    const locationName = scene.location?.trim().toLowerCase();
    const place = locationName
      ? (director.locations || []).find(
          (entry) => entry.name.trim().toLowerCase() === locationName
        )
      : undefined;
    if (place && place.description) {
      prompt = `[Lokasi: ${place.name} — ${place.description}] ${prompt}`;
    }
    // Props the shot uses. The same bible entry becomes a Properti card on the
    // Flow Canvas, so the object is described once instead of drifting between
    // prompts.
    for (const prop of propsForScene(propBible, scene)) {
      prompt = `[Properti: ${prop.name}${prop.description ? ` — ${prop.description}` : ""}] ${prompt}`;
    }
    if (index === 0 && prevEpisode) {
      const handoffNote = prevEpisode.handoffState || prevEpisode.hook;
      if (handoffNote) {
        prompt = `[Kontinuitas dari Ep ${prevEpisode.number}: ${handoffNote}] ${prompt}`;
      }
    }
    return {
      id: `shot_d${episode.number}_${index + 1}`,
      shotNumber: index + 1,
      shotType: scene.shotType,
      characters: dedupeCharacterNames(scene.characters)
        .map((name) => characterAliases.find((alias) => isSameCharacterName(alias.name, name))?.id)
        .filter((id): id is string => Boolean(id)),
      visualPrompt: prompt,
      referenceImage: scene.referenceImage || place?.referenceImage || undefined,
      dialogue: scene.dialogue || "",
      narration: scene.narration,
      sfx: scene.sfxCue || undefined,
      videoUrl: index === 0 && handoffRef ? handoffRef : undefined,
      durationSeconds: modelDurations[index] ?? Math.max(1, scene.durationSeconds || 4),
      trimStart: 0,
      trimEnd: modelDurations[index] ?? Math.max(1, scene.durationSeconds || 4),
      sourceDuration: modelDurations[index] ?? Math.max(1, scene.durationSeconds || 4),
      status: "idle",
    };
  });

  const draft: StudioProject = {
    schemaVersion: 2,
    id:
      options.existingProject?.id ||
      options.existingProjectId ||
      `proj_${now}_d${episode.number}`,
    revision: options.existingProject?.revision || 0,
    title: options.title || `${episode.title} — ${director.genre}`,
    createdAt: options.existingProject?.createdAt || now,
    updatedAt: now,
    aspectRatio: "9:16",
    targetAccountId: options.targetAccountId,
    videoModel: resolveOmniFlashModel(director.videoModel).id,
    directorPreset: "Short Drama",
    visualStyle: director.visualStyle,
    scriptPayload: [
      `# ${episode.title}`,
      "",
      `Logline: ${episode.logline}`,
      `Hook: ${episode.hook}`,
      episode.handoffState ? `Handoff State: ${episode.handoffState}` : "",
      "",
      ...episode.scenes.flatMap((scene) => [
        `## ${scene.shotNumber}. ${scene.location || "Lokasi"} (${scene.shotType})`,
        scene.action,
        scene.dialogue ? `DIALOG: ${scene.dialogue}` : "",
        scene.narration ? `VO: ${scene.narration}` : "",
        scene.sfxCue ? `SFX: ${scene.sfxCue}` : "",
        "",
      ]),
    ]
      .filter(Boolean)
      .join("\n"),
    characters,
    shots,
    soundtrack: {
      prompt: `${director.tone}, ${director.genre}, short drama score`,
      genreOrMood: director.tone,
      durationSeconds: Math.max(15, episode.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0)),
      status: "idle",
      volume: 0.55,
    },
    voiceover: { voiceName: "id-ID-ArdiNeural", status: "idle", volume: 1 },
    autoDuckingDb: -18,
    burnSubtitles: true,
    exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 16 },
    timelineRevision: 0,
    assets: {},
    assetHistory: [],
    renderState: { status: "none", timelineRevision: 0, history: [] },
    overlays: [],
    sfxClips: [],
    extraTracks: [],
    timelineMarkers: [],
    canvasNodes: [],
    directorData: director,
  };

  const existing = options.existingProject;

  if (existing) {
    // Idempotent handoff: reuse the project identity and preserve everything
    // the Video Editor / Flow Canvas owns. Only Director-owned fields move.
    draft.id = existing.id;
    draft.createdAt = existing.createdAt || draft.createdAt;
    draft.revision = existing.revision || draft.revision;
    draft.timeline = existing.timeline;
    draft.timelineRevision = existing.timelineRevision || draft.timelineRevision;
    draft.renderState = existing.renderState || draft.renderState;
    draft.assetHistory = existing.assetHistory || draft.assetHistory;
    draft.assets = existing.assets || draft.assets;
    draft.overlays = existing.overlays || draft.overlays;
    draft.sfxClips = existing.sfxClips || draft.sfxClips;
    draft.extraTracks = existing.extraTracks || draft.extraTracks;
    draft.timelineMarkers = existing.timelineMarkers || draft.timelineMarkers;
    draft.canvasNodes = existing.canvasNodes || draft.canvasNodes;
    draft.soundtrack = existing.soundtrack || draft.soundtrack;
    draft.voiceover = existing.voiceover || draft.voiceover;
    draft.activeExecutionId = existing.activeExecutionId;

    // Shots: match by id then shotNumber. Director owns shotType/visualPrompt/
    // narration/sfx/duration/characters; media, trim and status stay with the
    // Editor's existing shot.
    const existingShots = Array.isArray(existing.shots) ? existing.shots : [];
    draft.shots = draft.shots.map((freshShot) => {
      const match =
        existingShots.find((shot: any) => shot.id === freshShot.id) ||
        existingShots.find((shot: any) => shot.shotNumber === freshShot.shotNumber);
      if (!match) return freshShot;
      return {
        ...freshShot,
        id: match.id,
        videoUrl: match.videoUrl || freshShot.videoUrl,
        status: match.status || freshShot.status,
        trimStart: match.trimStart ?? freshShot.trimStart,
        trimEnd: match.trimEnd ?? freshShot.trimEnd,
        sourceDuration: match.sourceDuration ?? freshShot.sourceDuration,
        validatedDuration: match.validatedDuration ?? freshShot.validatedDuration,
        assetId: match.assetId ?? freshShot.assetId,
        progressPercent: match.progressPercent ?? freshShot.progressPercent,
      };
    });

    // canvasLayout v2 is owned by the user: old shots keep their positions and
    // edges, new shots receive the default slot. A cut edge stays cut.
    const existingLayout = existing.canvasLayout;
    if (existingLayout && existingLayout.version === 2) {
      const positions: Record<string, any> = { ...existingLayout.positions };
      const freshLayout = {
        version: 2 as const,
        positions: defaultCanvasPositions(draft),
        edges: defaultCanvasEdges(draft),
      };
      for (const [shotId, pos] of Object.entries(freshLayout.positions)) {
        if (!(shotId in positions)) positions[shotId] = pos;
      }
      const edges = [...existingLayout.edges];
      const edgeKeys = new Set(edges.map((edge) => `${edge.source}->${edge.target}`));
      for (const edge of freshLayout.edges) {
        const key = `${edge.source}->${edge.target}`;
        if (!edgeKeys.has(key)) {
          edges.push(edge);
          edgeKeys.add(key);
        }
      }
      draft.canvasLayout = { version: 2, positions, edges };
    } else {
      draft.canvasLayout = {
        version: 2,
        positions: defaultCanvasPositions(draft),
        edges: defaultCanvasEdges(draft),
      };
    }
  } else {
    draft.canvasLayout = {
      version: 2,
      positions: defaultCanvasPositions(draft),
      edges: defaultCanvasEdges(draft),
    };
  }

  // Wire the props used by this episode into the canvas graph: one Properti card
  // per object plus a prop-out -> shot-in edge for every shot that uses it. The
  // shared prompt composer only counts a card that has an edge to the shot, so
  // this is what makes the prop reach the render prompt and reference chips.
  const usedProps = dedupePropRecords(
    episode.scenes.flatMap((scene) => propsForScene(propBible, scene))
  );
  const propNodes: CanvasExtraNode[] = usedProps.map((prop) => ({
    id: `prop-${safeToken(prop.name)}`,
    kind: "property",
    label: prop.name,
    text: prop.description || "",
    mediaUrl: prop.referenceImage || undefined,
  }));

  const propEdges: CanvasEdgeRecord[] = [];
  for (const scene of episode.scenes) {
    const shot = draft.shots.find((item) => item.shotNumber === scene.shotNumber);
    if (!shot) continue;
    for (const prop of propsForScene(propBible, scene)) {
      propEdges.push({
        id: `edge-prop-${safeToken(prop.name)}-${shot.id}`,
        source: `prop-${safeToken(prop.name)}`,
        target: `shot-${shot.id}`,
        sourceHandle: "prop-out",
        targetHandle: "shot-in",
        animated: true,
      });
    }
  }

  const knownNodeIds = new Set((draft.canvasNodes || []).map((node) => node.id));
  draft.canvasNodes = [
    ...(draft.canvasNodes || []),
    ...propNodes.filter((node) => !knownNodeIds.has(node.id)),
  ];

  if (draft.canvasLayout) {
    const routed = new Set(draft.canvasLayout.edges.map((edge) => `${edge.source}->${edge.target}`));
    const edgeIds = new Set(draft.canvasLayout.edges.map((edge) => edge.id));
    const additions: CanvasEdgeRecord[] = [];
    for (const edge of propEdges) {
      const route = `${edge.source}->${edge.target}`;
      if (routed.has(route)) continue;
      // Prop cards were appended after knownNodeIds was captured, so the merged
      // list is the authority for a valid edge source.
      if (!draft.canvasNodes.some((node) => node.id === edge.source)) continue;
      routed.add(route);
      let id = edge.id;
      let suffix = 1;
      while (edgeIds.has(id)) id = `${edge.id}-${suffix++}`;
      edgeIds.add(id);
      additions.push({ ...edge, id });
    }
    draft.canvasLayout = {
      version: 2,
      positions: { ...defaultCanvasPositions(draft), ...draft.canvasLayout.positions },
      edges: [...draft.canvasLayout.edges, ...additions],
    };
  }

  return draft;
}

export function sumEpisodeDuration(episode: DirectorEpisode): number {
  return episode.scenes.reduce((total, scene) => total + (scene.durationSeconds || 0), 0);
}
