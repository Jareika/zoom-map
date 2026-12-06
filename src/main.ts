import {
  Plugin,
  PluginSettingTab,
  Setting,
  parseYaml,
  stringifyYaml,
  normalizePath,
  TFile,
  Notice,
  setIcon,
  requestUrl,
  MarkdownView,
} from "obsidian";
import type {
  App,
  Editor,
  MarkdownPostProcessorContext
} from "obsidian";
import { MapInstance } from "./map";
import type {
  ZoomMapConfig,
  ZoomMapSettings,
  IconProfile,
  BaseCollection,
  CustomUnitDef,
  TerrainDef,
  TravelTimePreset,
  TravelRulesPack,
  MapRestoreState,
} from "./map";

import { ViewEditorModal, type ViewEditorConfig } from "./viewEditorModal";

import { ImageFileSuggestModal } from "./iconFileSuggest";
import { CollectionEditorModal } from "./collectionsModals";
import { JsonFileSuggestModal } from "./jsonFileSuggest";
import { FaIconPickerModal } from "./faIconPickerModal";
import { PreferencesModal } from "./preferencesModal";
import { IconOutlineModal } from "./iconOutlineModal";
import { ImageCache } from "./imageCache";
import { ExportMapBundleModal, ImportMapBundleModal } from "./mapShare";
import { TravelRulesManagerModal } from "./travelRulesModals";

/* ---------------- Utils ---------------- */

function svgPinDataUrl(color = "#d23c3c"): string {
  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <path fill="${color}" d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7m0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z"/>
</svg>`;
  return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
}

interface ZoomMapSettingsExtended extends ZoomMapSettings {
  defaultWidthWrapped?: string;
  libraryFilePath?: string; // Single library file in the vault that stores icons + collections
  faFolderPath?: string; // Folder in vault containing SVG icon packs
}

type ZoomMapSettingsTabId =
  | "general"
  | "travel"
  | "collections"
  | "svg-icons"
  | "image-icons"
  | "preferences";
  
interface IconLinkSuggestion {
  label: string;
  value: string;
}

export interface TravelPerDayConfig {
  value: number;
  unit: string; // must match preset.timeUnit (string)
}

interface LibraryFileData {
  version: 1;
  icons: IconProfile[];
  baseCollections: BaseCollection[];
  travelRulesPacks?: TravelRulesPack[];
  exportedAt?: string;
}

interface ControlsProviderAction {
  id: string;
  name: string;
  icon: string;
  group: string;
  description?: string;
  available: boolean;
  active?: boolean;
  secondaryActionId?: string;
}

interface ControlsProviderApi {
  apiVersion: 1;
  providerId: string;
  providerName: string;
  getActions(): ControlsProviderAction[];
  executeAction(actionId: string): Promise<void>;
  onActionsChanged?(callback: () => void): () => void;
}

interface LastInsertMapTarget {
  editor: Editor;
  view: MarkdownView;
  cursor: {
    line: number;
    ch: number;
  };
}

const CONTROLS_PROVIDER_API_VERSION = 1;

const CONTROLS_ACTION_IDS = {
  settings: "settings.open",
  insertMap: "map.insert",
  editActiveView: "map.edit-active-view",
  exportActiveMap: "map.export-active-package",
  toggleMeasure: "measure.toggle",
  clearMeasurement: "measure.clear",
  sendToScreen: "second-screen.send",
  sendToScreenWithFog: "second-screen.send-with-fog",
  moveFrameUp: "frame.move-up",
  moveFrameDown: "frame.move-down",
  moveFrameLeft: "frame.move-left",
  moveFrameRight: "frame.move-right",
  moveFrameUpFast: "frame.move-up-5",
  moveFrameDownFast: "frame.move-down-5",
  moveFrameLeftFast: "frame.move-left-5",
  moveFrameRightFast: "frame.move-right-5",
  toggleOpenZoomMapNotesInReadingMode: "map.toggle-open-in-reading-mode",
} as const;

function toCssSize(v: unknown, fallback: string): string {
  if (typeof v === "number" && Number.isFinite(v)) return `${v}px`;
  if (typeof v === "string" && v.trim().length > 0) return v.trim();
  return fallback;
}

function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(0, i) : "";
}

const DEFAULT_FA_ZIP_URL =
  "https://use.fontawesome.com/releases/v6.4.0/fontawesome-free-6.4.0-web.zip";

const DEFAULT_RPG_ZIP_URL =
  "https://github.com/nagoshiashumari/rpg-awesome-raw/archive/refs/heads/master.zip";

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function setCssProps(el: HTMLElement, props: Record<string, string | null>): void {
  for (const [key, value] of Object.entries(props)) {
    if (value === null) el.style.removeProperty(key);
    else el.style.setProperty(key, value);
  }
}

type HTMLElementConstructor = new (...args: never[]) => HTMLElement;

function isCrossWindowHTMLElement(
  el: Element,
  uiWin: Window,
): el is HTMLElement {
  const ctor = (
    uiWin as unknown as { HTMLElement?: HTMLElementConstructor }
  ).HTMLElement;

  if (typeof ctor !== "function") {
    return false;
  }

  return el.instanceOf(ctor);
}

function moveSettingDescriptionBelow(setting: Setting): void {
  const description = setting.settingEl.querySelector(
    ".setting-item-description",
  );

  if (description instanceof HTMLElement) {
    setting.settingEl.appendChild(description);
  }
}

/* ---------------- Defaults ---------------- */

const DEFAULT_SETTINGS: ZoomMapSettingsExtended = {
  icons: [
    {
      key: "pinRed",
      pathOrDataUrl: svgPinDataUrl("#d23c3c"),
      size: 24,
      anchorX: 0,
      anchorY: 0,
	  inCollections: true,
    },
    {
      key: "pinBlue",
      pathOrDataUrl: svgPinDataUrl("#3c62d2"),
      size: 24,
      anchorX: 0,
      anchorY: 0,
	  inCollections: true,
    },
  ],
  defaultIconKey: "pinRed",
  wheelZoomFactor: 1.1,
  panMouseButton: "left",
  hoverMaxWidth: 360,
  applyHoverPopoverSizeGlobally: false,
  hoverMaxHeight: 260,
  showLinkFileNameInTooltip: false,
  presets: [],
  stickerPresets: [],
  defaultWidth: "100%",
  defaultHeight: "480px",
  defaultResizable: false,
  defaultResizeHandle: "right",
  forcePopoverWithoutModKey: true,
  measureLineColor: "var(--text-accent)",
  measureLineWidth: 2,
  storageDefault: "json",
  defaultWidthWrapped: "50%",
  baseCollections: [],
  pinPlaceOpensEditor: false,
  libraryFilePath: "ZoomMap/library.json",
  faFolderPath: "ZoomMap/SVGs",
  customUnits: [],
  travelTimePresets: [],
  travelPerDay: { value: 8, unit: "h" },
  travelRulesPacks: [],
  defaultScaleLikeSticker: false,
  enableDrawing: false,
	drawingOverlaysFolder: "ZoomMap/draw-overlays",
  preferActiveLayerInEditor: false,
  enableTextLayers: false,
  enableMeasurePro: false,
  enableSessionImageCache: false,
  showZoomButtonsHud: false,
  sessionImageCacheMb: 512,
  keepOverlaysLoaded: false,
  preferCanvasImagesWhenCaching: false, 
  svgRasterMaxScale: 8,
  showImageIconPreviewInSettings: false,
  enableGrid: false,
  middleClickOpensLinkInNewTab: false,
	normalizePinCursors: false,
	textPinStatesInSubmenu: false,
  enableSecondScreen: false,
  secondScreenFolder: "ZoomMap/SecondScreen",
  openZoomMapNotesInReadingMode: false,
};

/* ---------------- YAML parsing helpers ---------------- */

interface YamlBase {
  path: string;
  name?: string;
}
interface YamlOverlay {
  path: string;
  name?: string;
  visible?: boolean;
}

interface YamlOptions {
  image?: string;
  markers?: string;
  minZoom?: number | string;
  maxZoom?: number | string;
  zoomLocked?: boolean;
  height?: string | number;
  width?: string | number;
  resizable?: boolean;
  resizeHandle?: string; // parsed
  render?: string; // parsed
  imageRendering?: string;
  responsive?: boolean;
  responsiv?: boolean; // legacy alias

  storage?: string; // parsed to json|note
  id?: string;
  screenRole?: string;

  align?: string; // parsed to left|center|right
  wrap?: boolean;

  classes?: string | string[];

  imageBases?: (YamlBase | string)[];
  imageOverlays?: (YamlOverlay | string)[];

  scale?: { metersPerPixel?: number; pixelsPerMeter?: number };
  
  markerLayers?: (string | { name: string })[];
  
  view?: {
    zoom?: number | string;
    centerX?: number;
    centerY?: number;
    left?: number;
    top?: number;
    right?: number;
    bottom?: number;
    fit?: "cover" | "contain";
  };


  viewportFrame?: string;
  viewportFrameInsets?: {
    unit?: "framePx" | "percent";
    top?: number | string;
    right?: number | string;
    bottom?: number | string;
    left?: number | string;
  };
  displayOnly?: boolean;
}

function parseBasesYaml(v: unknown): YamlBase[] {
  if (!Array.isArray(v)) return [];
  return (v as unknown[])
    .map((it) => {
      if (typeof it === "string") return { path: it };
      if (it && typeof it === "object" && "path" in it) {
        const obj = it as { path?: unknown; name?: unknown };
        if (typeof obj.path === "string") {
          return {
            path: obj.path,
            name: typeof obj.name === "string" ? obj.name : undefined,
          };
        }
      }
      return null;
    })
    .filter((b): b is YamlBase => b !== null);
}

function parseOverlaysYaml(v: unknown): YamlOverlay[] {
  if (!Array.isArray(v)) return [];
  return (v as unknown[])
    .map((it) => {
      if (typeof it === "string") return { path: it };
      if (it && typeof it === "object" && "path" in it) {
        const obj = it as {
          path?: unknown;
          name?: unknown;
          visible?: unknown;
        };
        if (typeof obj.path === "string") {
          return {
            path: obj.path,
            name: typeof obj.name === "string" ? obj.name : undefined,
            visible: typeof obj.visible === "boolean" ? obj.visible : undefined,
          };
        }
      }
      return null;
    })
    .filter((o): o is YamlOverlay => o !== null);
}

function parseScaleYaml(v: unknown): number | undefined {
  if (!v || typeof v !== "object") return undefined;
  const obj = v as { metersPerPixel?: unknown; pixelsPerMeter?: unknown };
  const mpp =
    typeof obj.metersPerPixel === "number" && obj.metersPerPixel > 0
      ? obj.metersPerPixel
      : undefined;
  const ppm =
    typeof obj.pixelsPerMeter === "number" && obj.pixelsPerMeter > 0
      ? 1 / obj.pixelsPerMeter
      : undefined;
  return mpp ?? ppm;
}

function parseZoomYaml(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    let s = value.trim();
    if (!s) return fallback;
    const hasPercent = s.endsWith("%");
    if (hasPercent) s = s.slice(0, -1).trim();
    s = s.replace(",", ".");
    const n = Number(s);
    if (Number.isFinite(n) && n > 0) {
      return hasPercent ? n / 100 : n;
    }
  }
  return fallback;
}

function parsePxNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) return fallback;
    const m = /^(-?\d+(?:[.,]\d+)?)\s*px$/i.exec(s) ?? /^(-?\d+(?:[.,]\d+)?)$/.exec(s);
    if (m) {
      const n = Number(m[1].replace(",", "."));
      if (Number.isFinite(n)) return n;
    }
  }
  return fallback;
}

function parseFrameInsetsYaml(v: unknown):
  | { unit: "framePx" | "percent"; top: number; right: number; bottom: number; left: number }
  | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;

  const unit = o.unit === "percent" ? "percent" : "framePx";

  const parsePercent = (x: unknown): number => {
    if (typeof x === "number") return x;
    if (typeof x === "string") {
      let s = x.trim();
      if (!s) return Number.NaN;
      if (s.endsWith("%")) s = s.slice(0, -1).trim();
      const n = Number(s.replace(",", "."));
      return n;
    }
    return Number.NaN;
  };

  const parseFramePx = (x: unknown): number => {
    return parsePxNumber(x, Number.NaN);
  };

  const top = unit === "percent" ? parsePercent(o.top) : parseFramePx(o.top);
  const right = unit === "percent" ? parsePercent(o.right) : parseFramePx(o.right);
  const bottom = unit === "percent" ? parsePercent(o.bottom) : parseFramePx(o.bottom);
  const left = unit === "percent" ? parsePercent(o.left) : parseFramePx(o.left);

  if (![top, right, bottom, left].every((n) => Number.isFinite(n) && n >= 0)) {
    return undefined;
  }

  return { unit, top, right, bottom, left };
}


function parseAlign(v: unknown): "left" | "center" | "right" | undefined {
  if (v === "left" || v === "center" || v === "right") return v;
  return undefined;
}

function parseResizeHandle(v: unknown): "left" | "right" | "both" | "native" {
  return v === "left" || v === "right" || v === "both" || v === "native"
    ? v
    : "right";
}

async function readSavedFrame(
  app: App,
  markersPath: string,
): Promise<{ w: number; h: number } | null> {
  try {
    const file = app.vault.getAbstractFileByPath(normalizePath(markersPath));
    if (!(file instanceof TFile)) return null;

    const raw = await app.vault.read(file);
    const parsed = JSON.parse(raw) as unknown;

    let fw = Number.NaN;
    let fh = Number.NaN;

    if (isPlainObject(parsed)) {
      const frame = (parsed as { frame?: unknown }).frame;
      if (frame && typeof frame === "object") {
        const fr = frame as { w?: unknown; h?: unknown };
        fw = typeof fr.w === "number" ? fr.w : Number(fr.w);
        fh = typeof fr.h === "number" ? fr.h : Number(fr.h);
      }
    }

    if (Number.isFinite(fw) && Number.isFinite(fh) && fw >= 48 && fh >= 48) {
      return { w: Math.round(fw), h: Math.round(fh) };
    }
  } catch {
    // ignore
  }
  return null;
}

/* ---------------- Plugin ---------------- */

export default class ZoomMapPlugin extends Plugin {
  settings: ZoomMapSettings = DEFAULT_SETTINGS;
  imageCache: ImageCache | null = null;
  private lastInsertMapTarget: LastInsertMapTarget | null = null;
  private lastActiveMapKey: string | null = null;
  private controlsActionListeners = new Set<() => void>();

  /**
   * Public API for TTRPG Tools – Controls.
   *
   * This interface exposes only public user-facing actions.
   * It does not access internal map instances, stored data,
   * or any private implementation details directly.
   */

  controlsApi: ControlsProviderApi = {
    apiVersion: CONTROLS_PROVIDER_API_VERSION,
    providerId: this.manifest.id,
    providerName: "TTRPG Tools - Maps",
    getActions: () => this.getControlsActions(),
    executeAction: (actionId) => this.executeControlsAction(actionId),
    onActionsChanged: (callback) => {
      this.controlsActionListeners.add(callback);

      return () => {
        this.controlsActionListeners.delete(callback);
      };
    },
  };

  private mapInstances = new Set<MapInstance>();
  private pendingMapRestores = new Map<string, MapRestoreState>();
  activeMap: MapInstance | null = null;
  
  private getMapControlKey(inst: MapInstance): string {
    return `${normalizePath(inst.getSourcePath())}::${inst.getMapId().trim()}`;
  }
  
  private makeMapRestoreKey(sourcePath: string, mapId: string): string {
    return `${normalizePath(sourcePath)}::${mapId.trim()}`;
  }

  registerMapInstance(inst: MapInstance): void {
    this.mapInstances.add(inst);
  }
  
  markMapInstanceReady(inst: MapInstance): void {
    if (
      this.activeMap === null &&
      this.lastActiveMapKey === this.getMapControlKey(inst)
    ) {
      this.activeMap = inst;
    }
  }

  unregisterMapInstance(inst: MapInstance): void {
    this.mapInstances.delete(inst);

    if (this.activeMap === inst) {
      this.activeMap = null;
    }
  }

  stashMapRestore(sourcePath: string, mapId: string, state: MapRestoreState): void {
    if (!mapId.trim()) return;
    this.pendingMapRestores.set(this.makeMapRestoreKey(sourcePath, mapId), state);
  }

  consumeMapRestore(sourcePath: string, mapId: string): MapRestoreState | null {
    if (!mapId.trim()) return null;
    const key = this.makeMapRestoreKey(sourcePath, mapId);
    const state = this.pendingMapRestores.get(key) ?? null;
    if (state) this.pendingMapRestores.delete(key);
    return state;
  }

  snapshotMapsForSourceNote(sourcePath: string): void {
    for (const inst of this.mapInstances) {
      if (normalizePath(inst.getSourcePath()) !== normalizePath(sourcePath)) continue;
      const mapId = inst.getMapId();
      const state = inst.captureRestoreState();
      if (state && mapId.trim()) this.stashMapRestore(sourcePath, mapId, state);
    }
  }

  setActiveMap(inst: MapInstance): void {
	this.lastActiveMapKey = this.getMapControlKey(inst);
    this.activeMap = inst;
  }
  
  private getActiveMapForControl(): MapInstance | null {
    if (this.activeMap?.isReadyForControl()) {
      return this.activeMap;
    }

    this.activeMap = null;

    if (this.lastActiveMapKey) {
      const restored = [...this.mapInstances].find(
        (inst) =>
          inst.isReadyForControl() &&
          this.getMapControlKey(inst) === this.lastActiveMapKey,
      );

      if (restored) {
        this.activeMap = restored;
        return restored;
      }
    }

    new Notice(
      "No active map is available. Click or interact with a map first.",
      3000,
    );
    return null;
  }
  
  private getControlsActions(): ControlsProviderAction[] {

    return [
      {
        id: CONTROLS_ACTION_IDS.settings,
        name: "Open Maps settings",
        icon: "settings",
        group: "Management",
        description: "Open the settings for TTRPG Tools - Maps.",
        available: true,
      },
      {
        id: CONTROLS_ACTION_IDS.insertMap,
        name: "Insert new map",
        icon: "map-plus",
        group: "Map",
        description: "Insert a new zoommap block into the active note editor.",
        available: true,
      },
      {
        id: CONTROLS_ACTION_IDS.editActiveView,
        name: "Open active map edit view",
        icon: "square-pen",
        group: "Map",
        description: "Open the view editor for the currently active map.",
        available: true,
      },
      {
        id: CONTROLS_ACTION_IDS.exportActiveMap,
        name: "Export active map package",
        icon: "download",
        group: "Map",
        description: "Export the currently active map as a reusable package.",
        available: true,
      },
      {
        id: CONTROLS_ACTION_IDS.toggleMeasure,
        name: "Toggle measure mode",
        icon: "ruler",
        group: "Measurement",
        description: "Start or stop measuring on the active map.",
        available: true,
      },
      {
        id: CONTROLS_ACTION_IDS.clearMeasurement,
        name: "Clear measurement",
        icon: "eraser",
        group: "Measurement",
        description: "Remove all current measurement points from the active map.",
        available: true,
      },
      {
        id: CONTROLS_ACTION_IDS.sendToScreen,
        name: "Display active map on screen",
        icon: "monitor-up",
        group: "Second screen",
        description: "Send the active map to the configured player screen.",
        available: this.settings.enableSecondScreen === true,
      },
      {
        id: CONTROLS_ACTION_IDS.sendToScreenWithFog,
        name: "Display active map with fog of war",
        icon: "cloud-fog",
        group: "Second screen",
        description: "Send the active map to the configured player screen with fog of war.",
        available: this.settings.enableSecondScreen === true,
      },
      {
        id: CONTROLS_ACTION_IDS.moveFrameUp,
        name: "Move active map frame up",
        icon: "arrow-up",
        group: "Map frame",
        description: "Moves the active map viewport inside its frame by 1 px. Right-click moves it by 5 px.",
        available: true,
        secondaryActionId: CONTROLS_ACTION_IDS.moveFrameUpFast,
      },
      {
        id: CONTROLS_ACTION_IDS.moveFrameDown,
        name: "Move active map frame down",
        icon: "arrow-down",
        group: "Map frame",
        description: "Moves the active map viewport inside its frame by 1 px. Right-click moves it by 5 px.",
        available: true,
        secondaryActionId: CONTROLS_ACTION_IDS.moveFrameDownFast,
      },
      {
        id: CONTROLS_ACTION_IDS.moveFrameLeft,
        name: "Move active map frame left",
        icon: "arrow-left",
        group: "Map frame",
        description: "Moves the active map viewport inside its frame by 1 px. Right-click moves it by 5 px.",
        available: true,
        secondaryActionId: CONTROLS_ACTION_IDS.moveFrameLeftFast,
      },
      {
        id: CONTROLS_ACTION_IDS.moveFrameRight,
        name: "Move active map frame right",
        icon: "arrow-right",
        group: "Map frame",
        description: "Moves the active map viewport inside its frame by 1 px. Right-click moves it by 5 px.",
        available: true,
        secondaryActionId: CONTROLS_ACTION_IDS.moveFrameRightFast,
      },
      {
        id: CONTROLS_ACTION_IDS.toggleOpenZoomMapNotesInReadingMode,
        name: "Open zoommap notes in reading mode",
        icon: "book-open-check",
        group: "Map",
        description:
          "Automatically opens newly opened notes containing a zoommap block in reading mode.",
        available: true,
        active: this.settings.openZoomMapNotesInReadingMode === true,
      },
    ];
  }

  private async executeControlsAction(actionId: string): Promise<void> {
    switch (actionId) {
      case CONTROLS_ACTION_IDS.settings:
        this.openPluginSettings();
        return;

      case CONTROLS_ACTION_IDS.insertMap:
        this.openInsertNewMapFromControls();
        return;
		
      case CONTROLS_ACTION_IDS.editActiveView:
        {
          const map = this.getActiveMapForControl();
          if (!map) return;
          map.openViewEditorFromControl();
        }
        return;

      case CONTROLS_ACTION_IDS.exportActiveMap:
        {
          const map = this.getActiveMapForControl();
          if (!map) return;
          this.openExportMapBundleModal(map);
        }
        return;

      case CONTROLS_ACTION_IDS.toggleMeasure:
        {
          const map = this.getActiveMapForControl();
          if (!map) return;
          map.toggleMeasureFromCommand();
        }
        return;

      case CONTROLS_ACTION_IDS.clearMeasurement:
        {
          const map = this.getActiveMapForControl();
          if (!map) return;
          map.clearMeasurementFromCommand();
        }
        return;
		
      case CONTROLS_ACTION_IDS.sendToScreen:
        {
          const map = this.getActiveMapForControl();
          if (!map) return;
          await map.sendToSecondScreenFromControl();
        }
        return;

      case CONTROLS_ACTION_IDS.sendToScreenWithFog:
        {
          const map = this.getActiveMapForControl();
          if (!map) return;
          await map.sendToSecondScreenWithFogFromControl();
        }
        return;
		
      case CONTROLS_ACTION_IDS.moveFrameUp:
      case CONTROLS_ACTION_IDS.moveFrameDown:
      case CONTROLS_ACTION_IDS.moveFrameLeft:
      case CONTROLS_ACTION_IDS.moveFrameRight:
      case CONTROLS_ACTION_IDS.moveFrameUpFast:
      case CONTROLS_ACTION_IDS.moveFrameDownFast:
      case CONTROLS_ACTION_IDS.moveFrameLeftFast:
      case CONTROLS_ACTION_IDS.moveFrameRightFast:
        {
          const map = this.getActiveMapForControl();
          if (!map) return;

          const isFast = actionId.endsWith("-5");
          const step = isFast ? 5 : 1;
          const direction =
            actionId.includes("move-up") ? "up"
            : actionId.includes("move-down") ? "down"
            : actionId.includes("move-left") ? "left"
            : "right";

          await map.nudgeViewportFrameFromControl(direction, step);
        }
        return;

      case CONTROLS_ACTION_IDS.toggleOpenZoomMapNotesInReadingMode:
        await this.setOpenZoomMapNotesInReadingMode(
          !this.settings.openZoomMapNotesInReadingMode,
        );
        return;

      default:
        throw new Error(`Unknown Maps control action: ${actionId}`);
    }
  }
  
  public async setOpenZoomMapNotesInReadingMode(
    enabled: boolean,
  ): Promise<void> {
    const next = enabled === true;

    if (this.settings.openZoomMapNotesInReadingMode === next) {
      return;
    }

    this.settings.openZoomMapNotesInReadingMode = next;
    await this.saveSettings();
    this.notifyControlsActionsChanged();

    if (next) {
      void this.openZoomMapNoteInReadingMode(
        this.app.workspace.getActiveViewOfType(MarkdownView),
      );
    }
  }

  private notifyControlsActionsChanged(): void {
    for (const callback of this.controlsActionListeners) {
      try {
        callback();
      } catch {
        // Controls listeners are optional integrations.
      }
    }
  }

  private async openZoomMapNoteInReadingMode(
    view: MarkdownView | null,
  ): Promise<void> {
    if (!this.settings.openZoomMapNotesInReadingMode) {
      return;
    }

    if (!view?.file) {
      return;
    }

    if (view.getMode() === "preview") {
      return;
    }

    const file = view.file;

    try {
      const content = await this.app.vault.cachedRead(file);

      if (
        !this.settings.openZoomMapNotesInReadingMode ||
        view.file !== file ||
        view.getMode() === "preview"
      ) {
        return;
      }

      const containsZoomMap =
        /^\s*(?:>\s*)*```zoommap(?:\s|$)/im.test(content);

      if (!containsZoomMap) {
        return;
      }

      await view.setState(
        {
          ...view.getState(),
          mode: "preview",
          source: true,
        },
        {
          history: false,
        },
      );
    } catch (error) {
      console.warn(
        "Zoom Map: could not switch a zoommap note to reading mode",
        error,
      );
    }
  }
  
  private rememberActiveMarkdownEditor(): void {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);

    if (!view?.file) {
      return;
    }

    this.rememberInsertMapTarget(view.editor, view);
  }

  private rememberInsertMapTarget(
    editor: Editor,
    view: MarkdownView,
  ): void {
    if (!view.file) {
      return;
    }

    const cursor = editor.getCursor();

    this.lastInsertMapTarget = {
      editor,
      view,
      cursor: {
        line: cursor.line,
        ch: cursor.ch,
      },
    };
  }

  private openInsertNewMapFromControls(): void {
    const target = this.lastInsertMapTarget;

    if (!target?.view.file) {
      new Notice(
        "No recent note editor was found. Click into a note first.",
        3500,
      );
      return;
    }

    this.openInsertNewMapModal(
      target.editor,
      target.view,
      target.cursor,
    );
  }

  private openPluginSettings(): void {
    const appWithSettings = this.app as unknown as {
      setting?: {
        open: () => void;
        openTabById: (id: string) => void;
      };
    };

    appWithSettings.setting?.open();
    appWithSettings.setting?.openTabById(this.manifest.id);
  }
  
  private notifyMapInstancesSettingsChanged(): void {
    for (const inst of this.mapInstances) {
      inst.onPluginSettingsChanged();
    }
  }
  
  public refreshMapIconVisuals(): void {
    for (const inst of this.mapInstances) {
      inst.onIconLibraryChanged();
    }
  }
  
  private getUiDocument(): Document {
    return this.app.workspace.containerEl.ownerDocument;
  }

  private clearGlobalHoverPopoverSettings(): void {
    const doc = this.getUiDocument();
    const root = doc.documentElement;
    const body = doc.body;
    if (!root || !body) return;

    body.classList.remove("zm-global-hover-popover-size");

    root.style.removeProperty("--zm-hover-popover-max-width");
    root.style.removeProperty("--zm-hover-popover-max-height");
    root.style.removeProperty("--popover-width");
    root.style.removeProperty("--popover-height");
    root.style.removeProperty("--popover-max-height");

    body.style.removeProperty("--zm-hover-popover-max-width");
    body.style.removeProperty("--zm-hover-popover-max-height");
    body.style.removeProperty("--popover-width");
    body.style.removeProperty("--popover-height");
    body.style.removeProperty("--popover-max-height");
  }

  public applyGlobalHoverPopoverSettings(): void {
    const doc = this.getUiDocument();
    const root = doc.documentElement;
    const body = doc.body;
    if (!root || !body) return;

    if (!this.settings.applyHoverPopoverSizeGlobally) {
      this.clearGlobalHoverPopoverSettings();
      return;
    }

    const maxW = Math.max(200, this.settings.hoverMaxWidth ?? 360);
    const maxH = Math.max(120, this.settings.hoverMaxHeight ?? 260);

    body.classList.add("zm-global-hover-popover-size");
    root.style.setProperty("--zm-hover-popover-max-width", `${maxW}px`);
    root.style.setProperty("--zm-hover-popover-max-height", `${maxH}px`);
  }

  async onload(): Promise<void> {
    await this.loadSettings();
	this.applyGlobalHoverPopoverSettings();
    this.applyImageCacheSettings();
	
    this.app.workspace.onLayoutReady(() => {
      this.rememberActiveMarkdownEditor();

      void this.openZoomMapNoteInReadingMode(
        this.app.workspace.getActiveViewOfType(MarkdownView),
      );
    });

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        this.rememberActiveMarkdownEditor();

        const view = leaf?.view;
        void this.openZoomMapNoteInReadingMode(
          view instanceof MarkdownView ? view : null,
        );
      }),
    );
	
    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        void this.openZoomMapNoteInReadingMode(
          this.app.workspace.getActiveViewOfType(MarkdownView),
        );
      }),
    );

    this.registerEvent(
      this.app.workspace.on("editor-change", (editor, view) => {
        if (view instanceof MarkdownView) {
          this.rememberInsertMapTarget(editor, view);
        }
      }),
    );
	
	this.addCommand({
    id: "insert-new-map",
    name: "Insert new map…",
    editorCallback: (editor, view) => {
      this.rememberInsertMapTarget(editor, view as MarkdownView);
      this.openInsertNewMapModal(
        editor,
        view as MarkdownView,
        editor.getCursor(),
      );
    },
  });

    this.addCommand({
      id: "export-active-map-package",
      name: "Export active map package…",
      checkCallback: (checking) => {
        const map = this.activeMap;
        if (!map) return false;
        if (!checking) this.openExportMapBundleModal(map);
        return true;
      },
    });

    this.addCommand({
      id: "import-map-package",
      name: "Import map package…",
      editorCallback: (editor, view) => {
        const mdView = view as MarkdownView;
        const file = mdView.file;
        if (!file) {
          new Notice("Please open a note in edit mode first.", 2500);
          return;
        }

        new ImportMapBundleModal(this.app, this, editor, mdView).open();
      },
    });

    this.addCommand({
      id: "toggle-measure-mode",
      name: "Toggle measure mode",
      checkCallback: (checking) => {
        const map = this.activeMap;
        if (!map) return false;
        if (!checking) map.toggleMeasureFromCommand();
        return true;
      },
    });
	
    this.addCommand({
      id: "clear-measurement",
      name: "Clear measurement",
      checkCallback: (checking) => {
        const map = this.activeMap;
        if (!map) return false;
        if (!checking) map.clearMeasurementFromCommand();
        return true;
      },
    });

    this.registerMarkdownCodeBlockProcessor(
      "zoommap",
      async (src: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
        let opts: Partial<YamlOptions> = {};

        try {
          const parsed: unknown = parseYaml(src);
          if (parsed && typeof parsed === "object") {
            opts = parsed;
          }
        } catch (error) {
          console.error("Zoom Map: failed to parse zoommap block", error);
        }

        const yamlBases = parseBasesYaml(opts.imageBases);
        const yamlOverlays = parseOverlaysYaml(opts.imageOverlays);
        const yamlMetersPerPixel = parseScaleYaml(opts.scale);
        const yamlFrameInsets = parseFrameInsetsYaml(opts.viewportFrameInsets);
		
		let initialZoom: number | undefined;
		let initialCenter: { x: number; y: number } | undefined;
		let initialViewRect:
		  | { left: number; top: number; right: number; bottom: number }
		  | undefined;

		const viewOpt = opts.view;
		if (viewOpt && typeof viewOpt === "object") {
		  // Zoom: Zahl oder Prozent-String
		  const rawZoom = parseZoomYaml(viewOpt.zoom, NaN);
		  if (!Number.isFinite(rawZoom) || rawZoom <= 0) {
			initialZoom = undefined;
		  } else {
			initialZoom = rawZoom;
		  }

		  const cx = typeof viewOpt.centerX === "number" ? viewOpt.centerX : NaN;
		  const cy = typeof viewOpt.centerY === "number" ? viewOpt.centerY : NaN;
		  if (Number.isFinite(cx) && Number.isFinite(cy)) {
			initialCenter = {
			  x: Math.min(Math.max(cx, 0), 1),
			  y: Math.min(Math.max(cy, 0), 1),
			};
		  }

		  const left = typeof viewOpt.left === "number" ? viewOpt.left : Number.NaN;
		  const top = typeof viewOpt.top === "number" ? viewOpt.top : Number.NaN;
		  const right = typeof viewOpt.right === "number" ? viewOpt.right : Number.NaN;
		  const bottom = typeof viewOpt.bottom === "number" ? viewOpt.bottom : Number.NaN;

		  if (
			Number.isFinite(left) &&
			Number.isFinite(top) &&
			Number.isFinite(right) &&
			Number.isFinite(bottom) &&
			right > left &&
			bottom > top
		  ) {
			initialViewRect = { left, top, right, bottom };
		  }
		}

        const preferCanvas =
          !!this.settings.enableSessionImageCache &&
          !!this.settings.preferCanvasImagesWhenCaching;

        const yamlRender =
          typeof opts.render === "string" ? opts.render.trim().toLowerCase() : "";

        const renderMode: "dom" | "canvas" =
          yamlRender === "canvas" ? "canvas"
          : yamlRender === "dom" ? "dom"
          : preferCanvas ? "canvas"
          : "dom";
          
        const imageRendering =
          opts.imageRendering === "pixelated" || opts.imageRendering === "crisp-edges"
            ? opts.imageRendering
            : "auto";

        let image = typeof opts.image === "string" ? opts.image.trim() : "";
        if (!image && yamlBases.length > 0) image = yamlBases[0].path;
        if (!image) {
          el.createDiv({ text: "Image is missing." });
          return;
        }

        const responsive = !!(opts.responsive ?? opts.responsiv);

        const storageRaw =
          typeof opts.storage === "string" ? opts.storage.toLowerCase() : "";
        const storageMode: "json" | "note" =
          storageRaw === "note" || storageRaw === "inline" || storageRaw === "in-note"
            ? "note"
            : storageRaw === "json"
              ? "json"
              : (this.settings.storageDefault ?? "json");

        const sectionInfo = ctx.getSectionInfo(el);
        const defaultId = `map-${sectionInfo?.lineStart ?? Date.now()}`;
        const idFromYaml = opts.id;
        const mapId =
          typeof idFromYaml === "string" && idFromYaml.trim()
            ? idFromYaml.trim()
            : defaultId;

        const screenRole =
          opts.screenRole === "player" || opts.screenRole === "controller"
            ? opts.screenRole
            : undefined;

        const markersPathRaw =
          typeof opts.markers === "string" ? opts.markers : undefined;

        const minZoom = responsive ? 1e-6 : parseZoomYaml(opts.minZoom, 0.25);
        const maxZoom = responsive ? 1e6 : parseZoomYaml(opts.maxZoom, 8);

        const markersPath = normalizePath(markersPathRaw ?? `${image}.markers.json`);

        const align = parseAlign(opts.align);
        const wrap = !!opts.wrap;

        const classesValue = opts.classes;
        const extraClasses: string[] = Array.isArray(classesValue)
          ? (classesValue as unknown[]).map((c) => String(c))
          : typeof classesValue === "string"
            ? classesValue
              .split(/\s+/)
              .map((c) => c.trim())
              .filter(Boolean)
            : [];

        const resizable = responsive
          ? false
          : typeof opts.resizable === "boolean"
            ? opts.resizable
            : this.settings.defaultResizable;

        const resizeHandle = responsive ? "right" : parseResizeHandle(opts.resizeHandle);

        const widthFromYaml = Object.prototype.hasOwnProperty.call(opts, "width");
        const heightFromYaml = Object.prototype.hasOwnProperty.call(opts, "height");

        const extSettings = this.settings as ZoomMapSettingsExtended;
        const widthDefault = wrap
          ? (extSettings.defaultWidthWrapped ?? "50%")
          : this.settings.defaultWidth;

        let widthCss = responsive ? "100%" : toCssSize(opts.width, widthDefault);
        let heightCss = responsive ? "auto" : toCssSize(opts.height, this.settings.defaultHeight);

        if (!responsive && storageMode === "json" && !widthFromYaml && !heightFromYaml) {
          const saved = await readSavedFrame(this.app, markersPath);
          if (saved) {
            widthCss = `${Math.max(220, saved.w)}px`;
            heightCss = `${Math.max(220, saved.h)}px`;
            el.style.width = widthCss;
            el.style.height = heightCss;
          }
        }

        const markerLayersFromYaml: string[] | undefined = Array.isArray(opts.markerLayers)
		  ? (opts.markerLayers as unknown[])
			  .map((v) => {
				if (typeof v === "string") {
				  return v.trim();
				}

				if (v && typeof v === "object" && "name" in v) {
				  const name = (v as { name?: unknown }).name;
				  return typeof name === "string" ? name.trim() : "";
				}

				return "";
			  })
			  .filter((s) => s.length > 0)
		  : undefined;

		const cfg: ZoomMapConfig = {
		  imagePath: image,
		  markersPath,
		  minZoom,
		  maxZoom,
		  zoomLocked: opts.zoomLocked === true,
		  sourcePath: ctx.sourcePath,
		  width: widthCss,
		  height: heightCss,
		  resizable,
		  resizeHandle,
		  align,
		  wrap,
		  extraClasses,
		  renderMode,
		  imageRendering,
		  yamlBases,
		  yamlOverlays,
		  yamlMetersPerPixel,
		  sectionStart: sectionInfo?.lineStart,
		  sectionEnd: sectionInfo?.lineEnd,
		  widthFromYaml,
		  heightFromYaml,
		  storageMode,
		  mapId,
		  responsive,
		  yamlMarkerLayers: markerLayersFromYaml,
          displayOnly: !!opts.displayOnly,
		  initialZoom,
		  initialCenter,
          initialViewRect,
		  screenRole,
          viewportFrame: typeof opts.viewportFrame === "string" ? opts.viewportFrame.trim() : undefined,
          viewportFrameInsets: yamlFrameInsets,
		};

        const inst = new MapInstance(this.app, this, el, cfg);
        ctx.addChild(inst);
      },
    );

    this.addSettingTab(new ZoomMapSettingTab(this.app, this));
  }
  
  private openInsertNewMapModal(
    editor: Editor,
    view: MarkdownView,
    insertionCursor: { line: number; ch: number },
  ): void {
    const file = view.file;

    if (!file) {
      new Notice("Please open a saved note in edit mode first.", 2500);
      return;
    }

    const initialConfig: ViewEditorConfig = {
        imageBases: [{ path: "", name: "" }],
        overlays: [],
        markersPath: "",
        renderMode: "dom",
		imageRendering: "auto",
        minZoom: 0.25,
        maxZoom: 8,
		zoomLocked: false,
        wrap: false,
        responsive: false,
        width: "100%",
        height: "480px",
		useWidth: true,
		useHeight: true,
        resizable: false,
        resizeHandle: "native",
        align: undefined,
        markerLayers: ["Default"],
		id: `map-${Date.now().toString(36)}`,

        viewportFrame: "",
        viewportFrameInsets: {
          unit: "framePx",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
        },
    };

    new ViewEditorModal(this.app, initialConfig, (res) => {
      if (res.action !== "save" || !res.config) return;

      const yaml = this.buildYamlFromViewConfig(res.config);
      const block = "```zoommap\n" + yaml + "\n```\n";

      const cur = insertionCursor;
      const curLineText = editor.getLine(cur.line) ?? "";
      const m = /^(\s*(?:>\s*)+)/.exec(curLineText);
      const quotePrefix = m?.[1] ?? "";

      if (!quotePrefix) {
        editor.replaceRange(block, cur);
        return;
      }

      const cursorAfterPrefix = cur.ch >= quotePrefix.length;
      const lines = block.split("\n");
      const quoted = lines
        .map((ln, idx) => {
          if (idx === 0 && cursorAfterPrefix) return ln;
          return quotePrefix + ln;
        })
        .join("\n");

      editor.replaceRange(quoted, cur);
    }).open();
  }
  
  getIconDefaultLink(iconKey: string): string | undefined {
    const key = (iconKey ?? "").trim();
    if (!key) return undefined;
    const icon = this.settings.icons?.find((i) => i.key === key);
    const raw = icon?.defaultLink;
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    return trimmed.length ? trimmed : undefined;
  }
  
  openExportMapBundleModal(map: MapInstance): void {
    new ExportMapBundleModal(this.app, this, map).open();
  }

  private getEnabledTravelPacks(): TravelRulesPack[] {
    const packsRaw = this.settings.travelRulesPacks ?? [];
    const packs = packsRaw.filter((p) => {
      if (!p || typeof p !== "object") return false;
      if (Array.isArray(p)) return false;
      return typeof p.id === "string";
    });
    return packs.filter((p) => p.enabled === true);
  }

  getActiveCustomUnits(): CustomUnitDef[] {
    const packs = this.getEnabledTravelPacks();
    return packs.flatMap((p) => p.customUnits ?? []);
  }
  
  getActiveTerrains(): TerrainDef[] {
    const packs = this.getEnabledTravelPacks();
    return packs.flatMap((p) => p.terrains ?? []);
  }

  getActiveTravelTimePresets(): TravelTimePreset[] {
    const packs = this.getEnabledTravelPacks();
    return packs.flatMap((p) => p.travelTimePresets ?? []);
  }

  getActiveTravelPerDayPresets(): { presets: { id: string; name: string; value: number; unit: string }[]; packName?: string; multipleEnabled?: boolean } | null {
    const packs = this.getEnabledTravelPacks();
    if (packs.length === 0) return null;

    const first = packs[0];
    const presets = (first.travelPerDayPresets ?? []).filter((x) => !!x && typeof x.id === "string");
    return {
      presets,
      packName: first.name,
      multipleEnabled: packs.length > 1,
    };
  }
  
  onunload(): void {
	this.clearGlobalHoverPopoverSettings();
    this.imageCache?.clear();
    this.imageCache = null;
  }

  builtinIcon(): IconProfile {
    return (
      this.settings.icons[0] ?? {
        key: "builtin",
        pathOrDataUrl: svgPinDataUrl("#d23c3c"),
        size: 24,
        anchorX: 0,
        anchorY: 0,
		inCollections: true,
      }
    );
  }

  async loadSettings(): Promise<void> {
    const savedUnknown: unknown = await this.loadData();

    const merged: ZoomMapSettings = { ...DEFAULT_SETTINGS };
    if (isPlainObject(savedUnknown)) {
      Object.assign(merged, savedUnknown);
    }
    this.settings = merged;

    const ext = this.settings as ZoomMapSettingsExtended;
    this.settings.baseCollections ??= [];
    ext.defaultWidthWrapped ??= "50%";
    ext.libraryFilePath ??= "ZoomMap/library.json";
    ext.faFolderPath ??= "ZoomMap/SVGs";
    this.settings.customUnits ??= [];
	this.settings.travelTimePresets ??= [];
    this.settings.travelPerDay ??= { value: 8, unit: "h" };
    this.settings.travelRulesPacks ??= [];
	
    // Normalize travel packs (back-compat + safety defaults)
    if (Array.isArray(this.settings.travelRulesPacks)) {
      for (const p of this.settings.travelRulesPacks) {
        if (typeof p.enabled !== "boolean") {
          p.enabled = true;
        }

        p.customUnits ??= [];
		p.terrains ??= [];
        p.travelTimePresets ??= [];
        p.travelPerDay ??= { value: 8, unit: "h" };

        const perDay = p.travelPerDay;
        if (!Number.isFinite(perDay.value) || perDay.value <= 0) perDay.value = 8;
        perDay.unit = (perDay.unit ?? "").trim() || "h";
      }
    }

    // Migration: move legacy customUnits/travelTimePresets/travelPerDay into a default pack
    if ((this.settings.travelRulesPacks?.length ?? 0) === 0) {
      const legacyUnits = this.settings.customUnits ?? [];
      const legacyPresets = this.settings.travelTimePresets ?? [];
      const legacyPerDay = this.settings.travelPerDay ?? { value: 8, unit: "h" };

      // Only create the default pack if we have legacy content OR we want a default container.
      const shouldCreate = legacyUnits.length > 0 || legacyPresets.length > 0 || !!legacyPerDay;
      if (shouldCreate) {
        const pack: TravelRulesPack = {
          id: `trp-${Math.random().toString(36).slice(2, 8)}`,
          name: "Default travel rules",
          enabled: true,
          customUnits: legacyUnits,
		  terrains: [],
          travelTimePresets: legacyPresets,
          travelPerDay: legacyPerDay,
        };
        this.settings.travelRulesPacks = [pack];
      }
    }
    if (!Number.isFinite(this.settings.travelPerDay.value) || this.settings.travelPerDay.value <= 0) {
      this.settings.travelPerDay.value = 8;
    }
    this.settings.travelPerDay.unit = (this.settings.travelPerDay.unit ?? "").trim() || "h";
		this.settings.enableTextLayers ??= false;
		this.settings.enableMeasurePro ??= false;
		this.settings.drawingOverlaysFolder ??= "ZoomMap/draw-overlays";
		this.settings.showLinkFileNameInTooltip ??= false;
		this.settings.showZoomButtonsHud ??= false;
		this.settings.enableGrid ??= false;
		this.settings.applyHoverPopoverSizeGlobally ??= false;
	
    this.settings.enableSessionImageCache ??= false;
    this.settings.sessionImageCacheMb ??= 512;
    this.settings.keepOverlaysLoaded ??= false;
    this.settings.preferCanvasImagesWhenCaching ??= false;
		this.settings.svgRasterMaxScale ??= 8;
		this.settings.showImageIconPreviewInSettings ??= false;
		this.settings.middleClickOpensLinkInNewTab ??= false;
    this.settings.normalizePinCursors ??= false;
		this.settings.textPinStatesInSubmenu ??= false;
    this.settings.enableSecondScreen ??= false;
    this.settings.secondScreenFolder ??= "ZoomMap/SecondScreen";
		this.settings.openZoomMapNotesInReadingMode ??= false;

    // Icons: collection filter toggle
    for (const ico of (this.settings.icons ?? [])) {
      if (typeof (ico as { inCollections?: unknown }).inCollections !== "boolean") {
        (ico as { inCollections: boolean }).inCollections = true;
      }
    }

    for (const collection of this.settings.baseCollections ?? []) {
      collection.bindings ??= { basePaths: [] };
      collection.bindings.basePaths ??= [];
      collection.include ??= {
        pinKeys: [],
        favorites: [],
        stickers: [],
        swapPins: [],
        pingPins: [],
        textPins: [],
				numberPins: [],
      };
      collection.include.pinKeys ??= [];
      collection.include.favorites ??= [];
      collection.include.stickers ??= [];
      collection.include.swapPins ??= [];
      collection.include.pingPins ??= [];
      collection.include.textPins ??= [];
			collection.include.numberPins ??= [];
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
		this.applyGlobalHoverPopoverSettings();
		this.notifyMapInstancesSettingsChanged();
    this.applyImageCacheSettings();
  }
  
  private applyImageCacheSettings(): void {
    const enabled = !!this.settings.enableSessionImageCache;
    if (!enabled) {
      this.imageCache?.clear();
      this.imageCache = null;
      return;
    }

    const mbRaw = this.settings.sessionImageCacheMb ?? 512;
    const mb = Number.isFinite(mbRaw) && mbRaw > 0 ? mbRaw : 512;
    const bytes = Math.round(mb * 1024 * 1024);

    if (!this.imageCache) {
      this.imageCache = new ImageCache(this.app, bytes);
    } else {
      this.imageCache.setMaxBytes(bytes);
    }
  } 

  /* -------- Library file (icons + collections) -------- */

  private async ensureFolder(path: string): Promise<void> {
    const folder = folderOf(path);
    if (!folder) return;
    if (!this.app.vault.getAbstractFileByPath(folder)) {
      await this.app.vault.createFolder(folder);
    }
  }

  async saveLibraryToPath(path: string): Promise<void> {
    const p = normalizePath(path);
    const ext = this.settings as ZoomMapSettingsExtended;

    const payload: LibraryFileData = {
      version: 1,
      icons: this.settings.icons ?? [],
      baseCollections: this.settings.baseCollections ?? [],
			travelRulesPacks: this.settings.travelRulesPacks ?? [],
      exportedAt: new Date().toISOString(),
    };

    try {
      await this.ensureFolder(p);
      const existing = this.app.vault.getAbstractFileByPath(p);
      const json = JSON.stringify(payload, null, 2);
      if (existing instanceof TFile) {
        await this.app.vault.modify(existing, json);
      } else {
        await this.app.vault.create(p, json);
      }
      ext.libraryFilePath = p;
      await this.saveSettings();
      new Notice(`Library saved to ${p}`, 2000);
    } catch (e) {
      console.error("Save library failed", e);
      new Notice("Failed to save library.", 2500);
    }
  }

  async loadLibraryFromFile(file: TFile): Promise<void> {
    try {
      const raw = await this.app.vault.read(file);
      const obj: unknown = JSON.parse(raw);
      if (!isPlainObject(obj)) {
        new Notice("Invalid library file.", 2500);
        return;
      }

      const hasIcons = (x: unknown): x is { icons: unknown } =>
        isPlainObject(x) && "icons" in x;
      const hasBaseCollections = (x: unknown): x is { baseCollections: unknown } =>
        isPlainObject(x) && "baseCollections" in x;

      let icons: IconProfile[] = [];
      if (hasIcons(obj) && Array.isArray(obj.icons)) {
        icons = obj.icons as IconProfile[];
      }

      let cols: BaseCollection[] = [];
      if (hasBaseCollections(obj) && Array.isArray(obj.baseCollections)) {
        cols = obj.baseCollections as BaseCollection[];
      }

      this.settings.icons = icons;
      this.settings.baseCollections = cols;
      (this.settings as ZoomMapSettingsExtended).libraryFilePath = file.path;

      await this.saveSettings();
      new Notice(`Library loaded from ${file.path}`, 2000);
    } catch (e) {
      console.error("Load library failed", e);
      new Notice("Failed to load library.", 2500);
    }
  }

  async downloadFontAwesomeZip(): Promise<void> {
    const ext = this.settings as ZoomMapSettingsExtended;
    const folder = normalizePath(ext.faFolderPath?.trim() || "ZoomMap/SVGs");
    const zipPath = normalizePath(`${folder}/fontawesome-free.zip`);

    try {
      if (!this.app.vault.getAbstractFileByPath(folder)) {
        await this.app.vault.createFolder(folder);
      }

      new Notice("Downloading font awesome free zip…", 2500);

      const res = await requestUrl({
        url: DEFAULT_FA_ZIP_URL,
        method: "GET",
      });

      await this.app.vault.adapter.writeBinary(zipPath, res.arrayBuffer);

      new Notice(
        `Downloaded Font Awesome ZIP to ${zipPath}. Please unzip it so that SVG files are available in this folder.`,
        6000,
      );
    } catch (e) {
      console.error("Download Font Awesome ZIP failed", e);
      new Notice("Failed to download font awesome zip.", 4000);
    }
  }

  async downloadRpgAwesomeZip(): Promise<void> {
    const ext = this.settings as ZoomMapSettingsExtended;
    const folder = normalizePath(ext.faFolderPath?.trim() || "ZoomMap/SVGs");
    const zipPath = normalizePath(`${folder}/rpg-awesome.zip`);

    try {
      if (!this.app.vault.getAbstractFileByPath(folder)) {
        await this.app.vault.createFolder(folder);
      }

      new Notice("Downloading rpg awesome SVG pack…", 2500);

      const res = await requestUrl({
        url: DEFAULT_RPG_ZIP_URL,
        method: "GET",
      });

      await this.app.vault.adapter.writeBinary(zipPath, res.arrayBuffer);

      new Notice(
        `Downloaded RPG Awesome ZIP to ${zipPath}. Please unzip it so that the SVG files are available in this folder.`,
        6000,
      );
    } catch (e) {
      console.error("Download RPG Awesome ZIP failed", e);
      new Notice("Failed to download rpg awesome zip.", 4000);
    }
  }

  rescanSvgFolder(): number {
    const ext = this.settings as ZoomMapSettingsExtended;
    const folder = normalizePath(ext.faFolderPath?.trim() || "ZoomMap/SVGs");
    const files = this.app.vault.getFiles();
    const prefix = folder.endsWith("/") ? folder : folder + "/";

    const count = files.filter((f) => {
      if (f.extension?.toLowerCase() !== "svg") return false;
      return f.path === folder || f.path.startsWith(prefix);
    }).length;

    new Notice(
      `Found ${count} SVG files under ${folder}. They will be available in the “Add SVG icon” picker.`,
      4000,
    );
    return count;
  }
  
  public buildYamlFromViewConfig(cfg: ViewEditorConfig): string {
    const obj: Record<string, unknown> = {};

    const bases = (cfg.imageBases ?? []).filter(
      (b) => b.path && b.path.trim().length > 0,
    );
    if (bases.length > 0) {
      obj.imageBases = bases.map((b) =>
        b.name ? { path: b.path, name: b.name } : { path: b.path },
      );
    }

    const overlays = (cfg.overlays ?? []).filter(
	  (o) => o.path && o.path.trim().length > 0,
	);
	if (overlays.length > 0) {
	  obj.imageOverlays = overlays.map((o) => {
		const r: { path: string; name?: string; visible?: boolean } = {
		  path: o.path,
		};
		if (o.name) r.name = o.name;
		if (typeof o.visible === "boolean") r.visible = o.visible;
		return r;
	  });
	}

    let markersPath = cfg.markersPath?.trim();
    if ((!markersPath || !markersPath.length) && bases.length > 0) {
      const first = bases[0].path;
      const dot = first.lastIndexOf(".");
      const base = dot >= 0 ? first.slice(0, dot) : first;
      markersPath = `${base}.markers.json`;
    }
    if (markersPath) obj.markers = markersPath;

    if (cfg.markerLayers && cfg.markerLayers.length > 0) {
      obj.markerLayers = cfg.markerLayers
        .map((n) => n.trim())
        .filter((n) => n.length > 0);
    }

    obj.minZoom = cfg.minZoom;
    obj.maxZoom = cfg.maxZoom;
	if (cfg.zoomLocked) obj.zoomLocked = true;
    obj.wrap = !!cfg.wrap;
    obj.responsive = !!cfg.responsive;

    if (cfg.useWidth && cfg.width && cfg.width.trim().length > 0) {
      obj.width = cfg.width;
    }
    if (cfg.useHeight && cfg.height && cfg.height.trim().length > 0) {
      obj.height = cfg.height;
    }

    obj.resizable = !!cfg.resizable;
    obj.resizeHandle = cfg.resizeHandle;
    obj.render = cfg.renderMode;
	obj.imageRendering = cfg.imageRendering ?? "auto";
    if (cfg.align) obj.align = cfg.align;

    if (cfg.id && cfg.id.trim().length > 0) {
      obj.id = cfg.id.trim();
    }

    const frame = cfg.viewportFrame?.trim();
    if (frame) {
      obj.viewportFrame = frame;

      if (cfg.viewportFrameInsets) {
        obj.viewportFrameInsets = {
          unit: cfg.viewportFrameInsets.unit,
          top: cfg.viewportFrameInsets.top,
          right: cfg.viewportFrameInsets.right,
          bottom: cfg.viewportFrameInsets.bottom,
          left: cfg.viewportFrameInsets.left,
        };
      }
    }

    return stringifyYaml(obj).trimEnd();
  }
}

function tintSvgMarkup(svg: string, color: string): string {
  const c = color.trim();
  if (!c) return svg;

  try {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = doc.querySelector("svg");
    if (!root) return svg;

    const inner =
      Array.from(root.children).find((child) => child.id === "zm-inner") ?? root;

    let touched = false;

    const isPaintColor = (value: string | null): boolean => {
      const normalized = (value ?? "").trim().toLowerCase();
      return (
        !!normalized &&
        normalized !== "none" &&
        normalized !== "transparent" &&
        !normalized.startsWith("url(")
      );
    };

    const foregroundElements = [
      inner as SVGElement,
      ...Array.from(inner.querySelectorAll<SVGElement>("*")),
    ];

    for (const el of foregroundElements) {
      const fillAttr = el.getAttribute("fill");
      const strokeAttr = el.getAttribute("stroke");
      const styleFill = el.style.getPropertyValue("fill");
      const styleStroke = el.style.getPropertyValue("stroke");

      if (isPaintColor(fillAttr)) {
        el.setAttribute("fill", c);
        touched = true;
      }
      if (isPaintColor(strokeAttr)) {
        el.setAttribute("stroke", c);
        touched = true;
      }
      if (isPaintColor(styleFill)) {
        el.style.setProperty("fill", c);
        touched = true;
      }
      if (isPaintColor(styleStroke)) {
        el.style.setProperty("stroke", c);
        touched = true;
      }
    }

    if (!touched) {
      (inner as SVGElement).setAttribute("fill", c);
    }

    return new XMLSerializer().serializeToString(root);
  } catch {
    return svg;
  }
}

/* ---------------- Settings Tab ---------------- */

class ZoomMapSettingTab extends PluginSettingTab {
  plugin: ZoomMapPlugin;

  private svgFileCache = new Map<string, string>();
  private iconRecolorChains = new Map<IconProfile, Promise<boolean>>();
  private iconRecolorTokens = new Map<IconProfile, number>();
  private activeTab: ZoomMapSettingsTabId = "general";

  constructor(app: App, plugin: ZoomMapPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  
  /**
   * Obsidian 1.13+ settings entry point.
   *
   * The Maps settings UI contains custom tab navigation, editable grids,
   * collection managers and embedded modal editors. Keeping that UI in a
   * render callback preserves all existing behavior while registering the
   * settings page with Obsidian's declarative settings/search system.
   */
  getSettingDefinitions() {
    return [
      {
        name: "TTRPG Tools - Maps",
        desc: "Configure map interaction, travel rules, collections, icon libraries and preferences.",
        aliases: [
          "maps",
          "general",
          "storage",
          "layout",
          "interaction",
          "travel",
          "ruler",
          "travel rules",
          "collections",
          "svg icons",
          "image icons",
          "marker icons",
          "library",
          "preferences",
          "drawing",
          "text layers",
          "grids",
          "second screen",
          "player screen",
          "image cache",
        ],
        render: (setting: Setting) => {
          setting.settingEl.addClass("zoommap-settings-host");
		  setting.settingEl.empty();
          this.renderSettingsContent(setting.settingEl);
        },
      },
    ];
  }
  
  private setActiveTab(tab: ZoomMapSettingsTabId): void {
    this.activeTab = tab;
    this.update();
  }

  private renderTabs(container: HTMLElement): HTMLElement {
    const tabs: { id: ZoomMapSettingsTabId; label: string }[] = [
      { id: "general", label: "General" },
      { id: "travel", label: "Travel" },
      { id: "collections", label: "Collections" },
      { id: "svg-icons", label: "SVG icons" },
      { id: "image-icons", label: "Image icons" },
      { id: "preferences", label: "Preferences" },
    ];

    const nav = container.createDiv({
      cls: "zoommap-settings__tabs",
      attr: {
        role: "tablist",
      },
    });

    for (const tab of tabs) {
      const button = nav.createEl("button", {
        cls: "zoommap-settings__tab",
        text: tab.label,
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": String(this.activeTab === tab.id),
        },
      });

      if (this.activeTab === tab.id) {
        button.addClass("is-active");
      }

      button.onclick = () => this.setActiveTab(tab.id);
    }

    return container.createDiv({
      cls: "zoommap-settings__tab-content",
      attr: {
        role: "tabpanel",
      },
    });
  }

  private async addFontAwesomeIcon(file: TFile): Promise<void> {
    try {
      const svg = await this.app.vault.read(file);
      const defaultColor = "#b0b0b0";
      const tinted = tintSvgMarkup(svg, defaultColor);
      const dataUrl =
        "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(tinted);

      const icons = this.plugin.settings.icons ?? [];

      let baseKey = file.name.replace(/\.svg$/i, "");
      baseKey = baseKey.replace(/\s+/g, "-");
      let key = baseKey;
      let idx = 1;
      while (icons.some((i) => i.key === key)) {
        key = `${baseKey}-${idx++}`;
      }

      icons.unshift({
        key,
        pathOrDataUrl: dataUrl,
        size: 24,
        anchorX: 0,
        anchorY: 0,
        defaultLink: "",
		inCollections: true,
      });

      this.plugin.settings.icons = icons;
      await this.plugin.saveSettings();
      this.update();
    } catch (e) {
      console.error("Zoom Map: failed to add Font Awesome icon", e);
      new Notice("Failed to add font awesome icon.", 2500);
    }
  }

  private async recolorIconSvg(icon: IconProfile, color: string): Promise<boolean> {
    const c = color.trim();
    if (!c) return false;

    let svg: string | null = null;
    const src = icon.pathOrDataUrl ?? "";

    if (typeof src === "string" && src.startsWith("data:image/svg+xml")) {
      const idx = src.indexOf(",");
      if (idx >= 0) {
        try {
          const payload = src.slice(idx + 1);
          svg = decodeURIComponent(payload);
        } catch {
          svg = null;
        }
      }
    } else if (typeof src === "string" && src.toLowerCase().endsWith(".svg")) {
      const cached = this.svgFileCache.get(src);
      if (cached) {
        svg = cached;
      } else {
        const f = this.app.vault.getAbstractFileByPath(src);
        if (f instanceof TFile) {
          try {
            const text = await this.app.vault.read(f);
            this.svgFileCache.set(src, text);
            svg = text;
          } catch {
            svg = null;
          }
        }
      }
    }

    if (!svg) return false;

    const tinted = tintSvgMarkup(svg, c);
    const dataUrl =
      "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(tinted);

    icon.pathOrDataUrl = dataUrl;
    return true;
  }

  private queueSvgIconRecolor(icon: IconProfile, color: string): Promise<boolean> {
    const token = (this.iconRecolorTokens.get(icon) ?? 0) + 1;
    this.iconRecolorTokens.set(icon, token);

    const previous = this.iconRecolorChains.get(icon) ?? Promise.resolve(false);
    const job = previous
      .catch(() => false)
      .then(async () => {
        if (this.iconRecolorTokens.get(icon) !== token) return false;

        const changed = await this.recolorIconSvg(icon, color);
        if (!changed || this.iconRecolorTokens.get(icon) !== token) return false;

        await this.plugin.saveSettings();
        this.plugin.refreshMapIconVisuals();
        return true;
      });

    this.iconRecolorChains.set(icon, job);
    void job.finally(() => {
      if (this.iconRecolorChains.get(icon) === job) {
        this.iconRecolorChains.delete(icon);
      }
    });

    return job;
  }

  private getSvgColorFromDataUrl(dataUrl: string): string | null {
    if (typeof dataUrl !== "string") return null;
    if (!dataUrl.startsWith("data:image/svg+xml")) return null;
    const idx = dataUrl.indexOf(",");
    if (idx < 0) return null;
    try {
      const payload = dataUrl.slice(idx + 1);
      const svg = decodeURIComponent(payload);
      const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
      const root = doc.querySelector<SVGSVGElement>("svg");
      if (!root) return null;

      const inner =
        Array.from(root.children).find((child) => child.id === "zm-inner") ?? root;

      const usableColor = (value: string | null): string | null => {
        const color = (value ?? "").trim();
        const normalized = color.toLowerCase();
        if (
          !color ||
          normalized === "none" ||
          normalized === "transparent" ||
          normalized === "currentcolor" ||
          normalized.startsWith("url(")
        ) {
          return null;
        }
        return color;
      };

      const foregroundElements = [
        inner as SVGElement,
        ...Array.from(inner.querySelectorAll<SVGElement>("*")),
      ];

      for (const el of foregroundElements) {
        const fill =
          usableColor(el.style.getPropertyValue("fill")) ??
          usableColor(el.getAttribute("fill"));
        if (fill) return fill;

        const stroke =
          usableColor(el.style.getPropertyValue("stroke")) ??
          usableColor(el.getAttribute("stroke"));
        if (stroke) return stroke;
      }

      return (
        usableColor(root.style.getPropertyValue("fill")) ??
        usableColor(root.getAttribute("fill")) ??
        usableColor(root.style.getPropertyValue("stroke")) ??
        usableColor(root.getAttribute("stroke"))
      );

    } catch {
      return null;
    }
  }
  
  private isSvgIcon(icon: IconProfile): boolean {
    const source = icon.pathOrDataUrl ?? "";
    const lower = source.toLowerCase();
    return lower.startsWith("data:image/svg+xml") || lower.endsWith(".svg");
  }

  private buildIconLinkSuggestions(): IconLinkSuggestion[] {
    const files = this.app.vault
      .getFiles()
      .filter((file) => file.extension?.toLowerCase() === "md");

    const active = this.app.workspace.getActiveFile();
    const fromPath = active?.path ?? files[0]?.path ?? "";
    const suggestions: IconLinkSuggestion[] = [];

    for (const file of files) {
      const baseLink = this.app.metadataCache.fileToLinktext(file, fromPath);
      suggestions.push({ label: baseLink, value: baseLink });

      const cache = this.app.metadataCache.getCache(file.path);
      for (const heading of cache?.headings ?? []) {
        suggestions.push({
          label: `${baseLink} › ${heading.heading}`,
          value: `${baseLink}#${heading.heading}`,
        });
      }
    }

    return suggestions;
  }

  private attachIconLinkAutocomplete(
    input: HTMLInputElement,
    suggestions: IconLinkSuggestion[],
    getValue: () => string,
    setValue: (value: string) => void,
  ): void {
    const wrapper = input.parentElement;
    if (!(wrapper instanceof HTMLElement)) return;

    wrapper.addClass("zoommap-link-input-wrapper");

    const listEl = wrapper.createDiv({
      cls: "zoommap-link-suggestions is-hidden",
    });

    const hide = () => {
      listEl.addClass("is-hidden");
      listEl.empty();
    };

    const show = () => listEl.removeClass("is-hidden");

    const update = (rawQuery: string) => {
      const query = rawQuery.trim().toLowerCase();
      listEl.empty();

      if (!query) {
        hide();
        return;
      }

      const matches = suggestions
        .filter((entry) =>
          entry.label.toLowerCase().includes(query) ||
          entry.value.toLowerCase().includes(query),
        )
        .slice(0, 20);

      if (matches.length === 0) {
        hide();
        return;
      }

      show();

      for (const entry of matches) {
        const row = listEl.createDiv({
          cls: "zoommap-link-suggestion-item",
          text: entry.label,
        });

        row.addEventListener("mousedown", (event) => {
          event.preventDefault();
          setValue(entry.value);
          hide();
        });
      }
    };

    input.addEventListener("input", () => update(input.value));
    input.addEventListener("focus", () => update(getValue()));
    input.addEventListener("blur", () => {
      window.setTimeout(hide, 150);
    });
  }

  private renderSettingsContent(containerEl: HTMLElement): void {
    containerEl.empty();
    containerEl.addClass("zoommap-settings");
    containerEl.classList.toggle(
      "zoommap-settings--imgpreview",
      !!this.plugin.settings.showImageIconPreviewInSettings,
    );
	
    const contentEl = this.renderTabs(containerEl);

    switch (this.activeTab) {
      case "general":
        this.renderGeneralTab(contentEl);
        return;
      case "travel":
        this.renderTravelTab(contentEl);
        return;
      case "collections":
        this.renderCollectionsTab(contentEl);
        return;
      case "svg-icons":
        this.renderSvgIconsTab(contentEl);
        return;
      case "image-icons":
        this.renderImageIconsTab(contentEl);
        return;
      case "preferences":
        this.renderPreferencesTab(contentEl);
        return;
    }
  }

  private renderGeneralTab(containerEl: HTMLElement): void {

    // Storage
    new Setting(containerEl).setName("Storage").setHeading();

    new Setting(containerEl)
      .setName("Storage location by default")
      .setDesc("Store marker data in JSON beside image, or inline in the note.")
      .addDropdown((d) => {
        d.addOption("json", "JSON file (beside image)");
        d.addOption("note", "Inside the note (hidden comment)");
        d.setValue(this.plugin.settings.storageDefault ?? "json");
        d.onChange((v) => {
          this.plugin.settings.storageDefault = v === "note" ? "note" : "json";
          void this.plugin.saveSettings();
        });
      });

    // Layout
    new Setting(containerEl).setName("Layout").setHeading();

    new Setting(containerEl)
      .setName("Default width when wrapped")
      .setDesc("Initial width if wrap: true and no width is set in the code block.")
      .addText((t) => {
        const ext = this.plugin.settings as ZoomMapSettingsExtended;
        t.setPlaceholder("50%");
        t.setValue(ext.defaultWidthWrapped ?? "50%");
        t.onChange((v) => {
          ext.defaultWidthWrapped = (v || "50%").trim();
          void this.plugin.saveSettings();
        });
      });

    // Interaction
    new Setting(containerEl).setName("Interaction").setHeading();

    new Setting(containerEl)
      .setName("Mouse wheel zoom factor")
      .setDesc("Multiplier per step. 1.1 = 10% per tick.")
      .addText((t) =>
        t
          .setPlaceholder("1.1")
          .setValue(String(this.plugin.settings.wheelZoomFactor))
          .onChange((v) => {
            const n = Number(v);
            if (!Number.isNaN(n) && n > 1.001 && n < 2.5) {
              this.plugin.settings.wheelZoomFactor = n;
              void this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Panning mouse button")
      .setDesc("Which mouse button pans the map?")
      .addDropdown((d) => {
        d.addOption("left", "Left");
        d.addOption("middle", "Middle");
		d.addOption("right", "Right");
        d.setValue(this.plugin.settings.panMouseButton ?? "left");
        d.onChange((v) => {
          const next =
            v === "left" || v === "middle" || v === "right"
              ? v
              : "left";
          this.plugin.settings.panMouseButton = next;
          void this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Hover popover size")
      .setDesc("Max width and height in pixels.")
	  .setClass("zoommap-setting--hover-popover-size zoommap-setting--wrap-control")
      .addToggle((tg) =>
        tg.setValue(!!this.plugin.settings.applyHoverPopoverSizeGlobally).onChange((v) => {
          this.plugin.settings.applyHoverPopoverSizeGlobally = v;
          void this.plugin.saveSettings();
        }),
      )
      .addText((t) =>
        t
          .setPlaceholder("360")
          .setValue(String(this.plugin.settings.hoverMaxWidth))
          .onChange((v) => {
            const n = Number(v);
            if (!Number.isNaN(n) && n >= 200) {
              this.plugin.settings.hoverMaxWidth = n;
              void this.plugin.saveSettings();
            }
          }),
      )
      .addText((t) =>
        t
          .setPlaceholder("260")
          .setValue(String(this.plugin.settings.hoverMaxHeight))
          .onChange((v) => {
            const n = Number(v);
            if (!Number.isNaN(n) && n >= 120) {
              this.plugin.settings.hoverMaxHeight = n;
              void this.plugin.saveSettings();
            }
          }),
      );

    new Setting(containerEl)
      .setName("Force popovers without ctrl")
      .setDesc("Opens preview popovers on simple hover.")
      .addToggle((t) =>
        t.setValue(!!this.plugin.settings.forcePopoverWithoutModKey).onChange((v) => {
          this.plugin.settings.forcePopoverWithoutModKey = v;
          void this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Open editor when placing pin from menu")
      .setDesc("When enabled, placing a pin from the pins menu opens the marker editor.")
      .addToggle((t) =>
        t.setValue(!!this.plugin.settings.pinPlaceOpensEditor).onChange((v) => {
          this.plugin.settings.pinPlaceOpensEditor = v;
          void this.plugin.saveSettings();
        }),
      );

    this.renderLibrarySettings(containerEl);
  }

  private renderTravelTab(containerEl: HTMLElement): void {
    // Ruler
    new Setting(containerEl).setName("Ruler").setHeading();

    const applyStyleToAll = () => {
      const color = (this.plugin.settings.measureLineColor ?? "var(--text-accent)").trim();
      const widthPx = Math.max(1, this.plugin.settings.measureLineWidth ?? 2);
      const uiDoc = this.plugin.app.workspace.containerEl.ownerDocument;
      const uiWin = uiDoc.defaultView;
      if (!uiWin) return;

      uiDoc.querySelectorAll(".zm-root").forEach((el) => {
        if (isCrossWindowHTMLElement(el, uiWin)) {
          setCssProps(el, {
            "--zm-measure-color": color,
            "--zm-measure-width": `${widthPx}px`,
          });
        }
      });
    };

    const colorRow = new Setting(containerEl)
      .setName("Line color")
      .setDesc("CSS color, e.g. #ff0055.");

    colorRow.addText((t) =>
      t
        .setPlaceholder("Default")
        .setValue(this.plugin.settings.measureLineColor ?? "var(--text-accent)")
        .onChange((v) => {
          this.plugin.settings.measureLineColor = v?.trim() || "var(--text-accent)";
          void this.plugin.saveSettings();
          applyStyleToAll();
        }),
    );

    const picker = colorRow.controlEl.createEl("input", {
      attr: {
        type: "color",
        style: "margin-left:8px; vertical-align: middle;",
      },
    });

    const setPickerFromValue = (val: string) => {
      if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(val)) picker.value = val;
      else picker.value = "#ff0000";
    };
    setPickerFromValue(this.plugin.settings.measureLineColor ?? "");
    picker.oninput = () => {
      this.plugin.settings.measureLineColor = picker.value;
      void this.plugin.saveSettings();
      applyStyleToAll();
    };

    new Setting(containerEl)
      .setName("Line width")
      .setDesc("Stroke width in pixels.")
      .addText((t) =>
        t
          .setPlaceholder("2")
          .setValue(String(this.plugin.settings.measureLineWidth ?? 2))
          .onChange((v) => {
            const n = Number(v);
            if (Number.isFinite(n) && n > 0 && n <= 20) {
              this.plugin.settings.measureLineWidth = n;
              void this.plugin.saveSettings();
              applyStyleToAll();
            }
          }),
      );

    new Setting(containerEl).setName("Travel rules").setHeading();

    const travelRulesContainer = containerEl.createDiv();
	const travelEditor = new TravelRulesManagerModal(
      this.app,
      this.plugin,
      () => this.update(),
    );
    travelEditor.renderEmbedded(travelRulesContainer);
  }

  private renderCollectionsTab(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Collections (base-bound)").setHeading();

    const collectionsWrap = containerEl.createDiv();
    const renderCollections = () => {
      collectionsWrap.empty();

      const hint = collectionsWrap.createDiv({
        text: "Collections bundle pins, favorites and stickers for specific base images. Create a 'global' collection without bindings for items that should be available everywhere.",
      });
      hint.addClass("zoommap-collections-hint");

      const list = collectionsWrap.createDiv();
      const cols = this.plugin.settings.baseCollections ?? [];
      if (cols.length === 0) {
        list.createDiv({ text: "No collections yet." });
      } else {
        cols.forEach((c) => {
          const row = list.createDiv({ cls: "zoommap-collections-row" });
          const left = row.createDiv();

          const name = left.createDiv({ text: c.name || "(unnamed collection)" });
          name.addClass("zoommap-collections-name");

          const meta = left.createDiv({
            text:
              `${c.bindings?.basePaths?.length ?? 0} bases` +
              ` • ${c.include?.pinKeys?.length ?? 0} pins` +
              ` • ${c.include?.favorites?.length ?? 0} favorites` +
              ` • ${c.include?.stickers?.length ?? 0} stickers` +
              ` • ${c.include?.swapPins?.length ?? 0} swap pins` +
              ` • ${c.include?.pingPins?.length ?? 0} party pins` +
              ` • ${c.include?.textPins?.length ?? 0} text pins` +
              ` • ${c.include?.numberPins?.length ?? 0} number pins`,
          });
          meta.addClass("zoommap-collections-meta");

          const edit = row.createEl("button", { text: "Edit" });
          edit.onclick = () => {
            new CollectionEditorModal(this.app, this.plugin, c, ({ updated, deleted }) => {
              if (deleted) {
                const arr = this.plugin.settings.baseCollections ?? [];
                const pos = arr.indexOf(c);
                if (pos >= 0) arr.splice(pos, 1);

                void this.plugin.saveSettings().then(() => {
                  renderCollections();
                });
                return;
              }

              if (updated) {
                void this.plugin.saveSettings().then(() => {
                  renderCollections();
                });
              }
            }).open();
          };

          const del = row.createEl("button", { text: "Delete" });
          del.onclick = () => {
            const arr = this.plugin.settings.baseCollections ?? [];
            const pos = arr.indexOf(c);
            if (pos >= 0) arr.splice(pos, 1);

            void this.plugin.saveSettings().then(() => {
              renderCollections();
            });
          };
        });
      }

      const actions = collectionsWrap.createDiv({ cls: "zoommap-collections-actions" });
      const add = actions.createEl("button", { text: "Add collection" });
      add.onclick = () => {
        const fresh: BaseCollection = {
          id: `col-${Math.random().toString(36).slice(2, 8)}`,
          name: "New Collection",
          bindings: { basePaths: [] },
          include: {
            pinKeys: [],
            favorites: [],
            stickers: [],
            swapPins: [],
            pingPins: [],
            textPins: [],
						numberPins: [],
          },
        };

        new CollectionEditorModal(this.app, this.plugin, fresh, ({ updated, deleted }) => {
          if (deleted) return;
          if (updated) {
            this.plugin.settings.baseCollections = this.plugin.settings.baseCollections ?? [];
            this.plugin.settings.baseCollections.push(fresh);

            void this.plugin.saveSettings().then(() => {
              renderCollections();
            });
          }
        }).open();
      };
    };
    renderCollections();
  }

  private renderLibrarySettings(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Marker icons (library)").setHeading();

    const libRow = new Setting(containerEl)
      .setName("Library file")
      .setDesc("Save/load your icons and collections to/from a JSON file.")
      .setClass("zoommap-setting--desc-below zoommap-setting--wrap-control");
	  
    moveSettingDescriptionBelow(libRow);

    libRow.addText((t) => {
      const ext = this.plugin.settings as ZoomMapSettingsExtended;
      t.setPlaceholder("ZoomMap/library.json");
      t.setValue(ext.libraryFilePath ?? "ZoomMap/library.json");
      t.onChange((v) => {
        (this.plugin.settings as ZoomMapSettingsExtended).libraryFilePath =
          v.trim() || "ZoomMap/library.json";
        void this.plugin.saveSettings();
      });
    });

    libRow.addButton((b) =>
      b.setButtonText("Pick…").onClick(() => {
        new JsonFileSuggestModal(this.app, (file) => {
          (this.plugin.settings as ZoomMapSettingsExtended).libraryFilePath = file.path;
          void this.plugin.saveSettings().then(() => {
            this.update();
          });
        }).open();
      }),
    );

    libRow.addButton((b) =>
      b.setButtonText("Save now").onClick(() => {
        const ext = this.plugin.settings as ZoomMapSettingsExtended;
        const p = ext.libraryFilePath?.trim() ?? "ZoomMap/library.json";
        void this.plugin.saveLibraryToPath(p);
      }),
    );

    libRow.addButton((b) =>
      b.setButtonText("Load…").onClick(() => {
        new JsonFileSuggestModal(this.app, (file) => {
          void this.plugin.loadLibraryFromFile(file).then(() => {
            this.renderGeneralTab(containerEl);
          });
        }).open();
      }),
    );
  }

  private renderSvgIconsTab(containerEl: HTMLElement): void {
    this.renderSvgIconSettings(containerEl);
  }

  private renderImageIconsTab(containerEl: HTMLElement): void {
    this.renderImageIconSettings(containerEl);
  }

  private renderPreferencesTab(containerEl: HTMLElement): void {
    new PreferencesModal(this.app, this.plugin).renderEmbedded(containerEl);
  }

  private renderSvgIconSettings(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("SVG icons").setHeading();

    const addSvgSetting = new Setting(containerEl)
      .setName("Add SVG icon or sort the list")
      .setDesc("Create a pin icon from an SVG file in the configured folder, or sort the SVG icon list alphabetically.");

    const infoIcon = addSvgSetting.controlEl.createDiv({
      cls: "zoommap-info-icon",
    });
    setIcon(infoIcon, "info");
    infoIcon.setAttr(
      "title",
      "Rendering many SVG files in the picker can cause noticeable delays while previews are generated.",
    );

    addSvgSetting.addButton((b) =>
      b.setButtonText("Sort a→z").onClick(() => {
        const icons = this.plugin.settings.icons ?? [];
        const svgIcons = icons.filter((icon) => this.isSvgIcon(icon));

        if (svgIcons.length <= 1) {
          new Notice("No SVG icons to sort.", 2000);
          return;
        }

        const sorted = [...svgIcons]
          .sort((a, b) =>
            String(a.key ?? "").localeCompare(String(b.key ?? ""), undefined, {
              sensitivity: "base",
              numeric: true,
            }),
          );

        let index = 0;
        this.plugin.settings.icons = icons.map((icon) =>
          this.isSvgIcon(icon) ? sorted[index++] : icon,
        );

        void this.plugin.saveSettings().then(() => {
          renderSvgIcons();
          new Notice(`Sorted ${sorted.length} SVG icons.`, 2000);
        });
      }),
    );

    addSvgSetting.addButton((b) =>
      b.setButtonText("Add SVG icon").onClick(() => {
        const ext = this.plugin.settings as ZoomMapSettingsExtended;
        const folder = ext.faFolderPath?.trim() || "ZoomMap/SVGs";

        new FaIconPickerModal(this.app, folder, (file: TFile) => {
          void this.addFontAwesomeIcon(file);
        }).open();
      }),
    );

    const head = containerEl.createDiv({
      cls: "zm-icons-grid-head zm-grid",
    });
    head.createSpan();
    head.createSpan({ text: "Name" });
    head.createSpan({ text: "Preview / color / link" });
    head.createSpan({ text: "Size" });
    head.createSpan({ text: "⚓ X" });
    head.createSpan({ text: "⚓ Y" });
    head.createSpan({ text: "Angle" });
    head.createSpan({ text: "" });

    const grid = containerEl.createDiv({
      cls: "zm-icons-grid zm-grid",
    });
	
    const allLinkSuggestions = this.buildIconLinkSuggestions();

    const renderSvgIcons = () => {
      grid.empty();

      for (const icon of this.plugin.settings.icons ?? []) {
        if (!this.isSvgIcon(icon)) continue;

        const row = grid.createDiv({ cls: "zm-row" });

        const enabled = row.createEl("input", { type: "checkbox" });
        enabled.addClass("zoommap-settings__icon-collections-toggle");
        enabled.checked = icon.inCollections !== false;
        enabled.onchange = () => {
          icon.inCollections = enabled.checked;
          void this.plugin.saveSettings();
        };

        const name = row.createEl("input", { type: "text" });
        name.addClass("zm-name");
        name.value = icon.key;
        name.oninput = () => {
          icon.key = name.value.trim();
          void this.plugin.saveSettings();
        };

        const previewCell = row.createDiv({
          cls: "zoommap-settings__preview-cell",
        });

        const img = previewCell.createEl("img");
        img.addClass("zoommap-settings__icon-preview");
        img.src = icon.pathOrDataUrl ?? "";

        const applyRotationPreview = () => {
          const deg = icon.rotationDeg ?? 0;
          setCssProps(img, {
            transform: deg ? `rotate(${deg}deg)` : null,
          });
        };
        applyRotationPreview();

        const rawSrc = icon.pathOrDataUrl ?? "";
        const currentColor =
          typeof rawSrc === "string" && rawSrc.startsWith("data:image/svg+xml")
            ? this.getSvgColorFromDataUrl(rawSrc) ?? ""
            : "";

        const colorInput = previewCell.createEl("input", { type: "text" });
        colorInput.addClass("zoommap-settings__color-input");
        colorInput.placeholder = "Color";
        colorInput.value = currentColor;

        const colorPicker = previewCell.createEl("input", { type: "color" });
        colorPicker.addClass("zoommap-settings__color-picker");
        if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(currentColor)) {
          const color =
            currentColor.length === 4
              ? `#${currentColor[1]}${currentColor[1]}${currentColor[2]}${currentColor[2]}${currentColor[3]}${currentColor[3]}`
              : currentColor;
          colorPicker.value = color;
        }

        const applyColor = (value: string) => {
          const color = value.trim();
          if (!color) return;

          void this.queueSvgIconRecolor(icon, color).then((changed) => {
            if (!changed) return;
            img.src = icon.pathOrDataUrl ?? "";
          });
        };

        colorInput.addEventListener("change", () => {
          applyColor(colorInput.value);
          if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(colorInput.value)) {
            colorPicker.value =
              colorInput.value.length === 4
                ? `#${colorInput.value[1]}${colorInput.value[1]}${colorInput.value[2]}${colorInput.value[2]}${colorInput.value[3]}${colorInput.value[3]}`
                : colorInput.value;
          }
        });

        colorPicker.addEventListener("change", () => {
          colorInput.value = colorPicker.value;
          applyColor(colorPicker.value);
        });

        const linkInput = previewCell.createEl("input", { type: "text" });
        linkInput.addClass("zoommap-settings__link-input--small");
        linkInput.placeholder = "Default link (optional)";
        linkInput.value = icon.defaultLink ?? "";
        linkInput.oninput = () => {
          icon.defaultLink = linkInput.value.trim() || undefined;
          void this.plugin.saveSettings();
        };

        this.attachIconLinkAutocomplete(
          linkInput,
          allLinkSuggestions,
          () => icon.defaultLink ?? "",
          (value) => {
            icon.defaultLink = value;
            linkInput.value = value;
            void this.plugin.saveSettings();
          },
        );

        const outlineBtn = previewCell.createEl("button", {
          attr: { title: "SVG outline…" },
        });
        outlineBtn.addClass("zm-icon-btn");
        setIcon(outlineBtn, "gear");
        outlineBtn.onclick = () => {
          void (async () => {
            outlineBtn.disabled = true;
            try {
              const pending = this.iconRecolorChains.get(icon);
              if (pending) await pending.catch(() => false);

              const foregroundColor = colorInput.value.trim();
              if (foregroundColor) {
                await this.queueSvgIconRecolor(icon, foregroundColor);
              }

              const svgSourceSnapshot = icon.pathOrDataUrl;
              new IconOutlineModal(
                this.app,
                this.plugin,
                icon,
                (dataUrl) => {
                  img.src = dataUrl;
                  this.plugin.refreshMapIconVisuals();
                },
                {
                  svgSourceOverride: svgSourceSnapshot,
                  foregroundColorOverride: foregroundColor || undefined,
                },
              ).open();
            } finally {
              outlineBtn.disabled = false;
            }
          })();
        };

        const size = row.createEl("input", { type: "number" });
        size.addClass("zm-num");
        size.value = String(icon.size);
        size.oninput = () => {
          const n = Number(size.value);
          if (Number.isFinite(n) && n > 0) {
            icon.size = n;
            void this.plugin.saveSettings();
          }
        };

        const anchorX = row.createEl("input", { type: "number" });
        anchorX.addClass("zm-num");
        anchorX.value = String(icon.anchorX);
        anchorX.oninput = () => {
          const n = Number(anchorX.value);
          if (Number.isFinite(n)) {
            icon.anchorX = n;
            void this.plugin.saveSettings();
          }
        };

        const anchorY = row.createEl("input", { type: "number" });
        anchorY.addClass("zm-num");
        anchorY.value = String(icon.anchorY);
        anchorY.oninput = () => {
          const n = Number(anchorY.value);
          if (Number.isFinite(n)) {
            icon.anchorY = n;
            void this.plugin.saveSettings();
          }
        };

        const angle = row.createEl("input", { type: "number" });
        angle.addClass("zm-num");
        angle.value = String(icon.rotationDeg ?? 0);
        angle.oninput = () => {
          const n = Number(angle.value);
          if (Number.isFinite(n)) {
            icon.rotationDeg = n || 0;
            void this.plugin.saveSettings();
            applyRotationPreview();
          }
        };

        const del = row.createEl("button", { attr: { title: "Delete" } });
        del.addClass("zm-icon-btn");
        setIcon(del, "trash");
        del.onclick = () => {
          this.plugin.settings.icons = (this.plugin.settings.icons ?? [])
            .filter((candidate) => candidate !== icon);
          void this.plugin.saveSettings();
          renderSvgIcons();
        };
      }
    };

    renderSvgIcons();
	
    new Setting(containerEl).setName("SVG icon sources").setHeading();
    const svgFolderRow = new Setting(containerEl)
      .setName("SVG icon folder in vault")
      .setDesc("Folder that contains SVG packs.")
      .setClass("zoommap-setting--desc-below zoommap-setting--wrap-control");
	  
    moveSettingDescriptionBelow(svgFolderRow);

    svgFolderRow.addText((t) => {
      t.inputEl.addClass("zoommap-settings__svg-folder-input");
	  const ext = this.plugin.settings as ZoomMapSettingsExtended;
      t.setPlaceholder("e.g. ZoomMap/SVGs");
      t.setValue(ext.faFolderPath ?? "ZoomMap/SVGs");
      t.onChange((v) => {
        ext.faFolderPath = (v || "ZoomMap/SVGs").trim();
        void this.plugin.saveSettings();
      });
    });

    svgFolderRow.addButton((b) =>
      b.setButtonText("Ensure folder").onClick(() => {
        const ext = this.plugin.settings as ZoomMapSettingsExtended;
        const folder = normalizePath(ext.faFolderPath?.trim() || "ZoomMap/SVGs");
        if (!this.app.vault.getAbstractFileByPath(folder)) {
          void this.app.vault.createFolder(folder).then(() => {
            new Notice(`Created folder: ${folder}`, 2000);
          });
        } else {
          new Notice("Folder already exists.", 1500);
        }
      }),
    );

    svgFolderRow.addButton((b) =>
      b.setButtonText("Rescan icons").onClick(() => {
        this.plugin.rescanSvgFolder();
      }),
    );

    const svgDownloadRow = new Setting(containerEl)
      .setName("Download icon packs")
      .setDesc("Download common SVG packs into the configured folder.")
      .setClass("zoommap-setting--desc-below zoommap-setting--wrap-control");
	  
    moveSettingDescriptionBelow(svgDownloadRow);

    svgDownloadRow.addButton((b) =>
      b.setButtonText("Download font awesome free").onClick(() => {
        void this.plugin.downloadFontAwesomeZip();
      }),
    );

    svgDownloadRow.addButton((b) =>
      b.setButtonText("Download rpg awesome").onClick(() => {
        void this.plugin.downloadRpgAwesomeZip();
      }),
    );
  }

  private renderImageIconSettings(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("Image icons").setHeading();

    const allLinkSuggestions = this.buildIconLinkSuggestions();

    new Setting(containerEl)
      .setName("Add new icon or sort the list")
      .setDesc("Create a new image-based icon entry, or sort the image icon list alphabetically.")
      .addButton((b) =>
        b.setButtonText("Sort a→z").onClick(() => {
          const icons = this.plugin.settings.icons ?? [];
          if (icons.length === 0) return;

          // Only sort "image icons" (non-SVG) and keep SVG icons in place.
          const imgIcons = icons.filter((icon) => !this.isSvgIcon(icon));
          if (imgIcons.length <= 1) {
            new Notice("No image icons to sort.", 2000);
            return;
          }

          const keyOf = (i: IconProfile) => String(i.key ?? "").trim();
          const sorted = [...imgIcons].sort((a, b) =>
            keyOf(a).localeCompare(keyOf(b), undefined, { sensitivity: "base", numeric: true }),
          );

          let j = 0;
          const next = icons.map((icon) =>
            this.isSvgIcon(icon) ? icon : sorted[j++],
          );

          this.plugin.settings.icons = next;
          void this.plugin.saveSettings().then(() => {
            renderIcons?.();
            new Notice(`Sorted ${sorted.length} image icons.`, 2000);
          });
        }),
      )
      .addButton((b) =>
        b.setButtonText("Add").onClick(() => {
          const idx = this.plugin.settings.icons.length + 1;
          this.plugin.settings.icons.unshift({
            key: `pin-${idx}`,
            pathOrDataUrl: "",
            size: 24,
            anchorX: 0,
            anchorY: 0,
			inCollections: true,
          });
          void this.plugin.saveSettings();
          renderIcons?.();
        }),
      );

    const imgIconsHead = containerEl.createDiv({ cls: "zm-icons-grid-head zm-grid zm-icons-grid-head--img" });
	imgIconsHead.createSpan();
    imgIconsHead.createSpan({ text: "Name" });
    if (this.plugin.settings.showImageIconPreviewInSettings) {
      imgIconsHead.createSpan();
    }
    imgIconsHead.createSpan({ text: "Path / data:URL + default link" });
    imgIconsHead.createSpan({ text: "Size" });

    const headImgAX = imgIconsHead.createSpan({ cls: "zm-icohead" });
    const axIco = headImgAX.createSpan();
    setIcon(axIco, "anchor");
    headImgAX.appendText(" X");

    const headImgAY = imgIconsHead.createSpan({ cls: "zm-icohead" });
    const ayIco = headImgAY.createSpan();
    setIcon(ayIco, "anchor");
    headImgAY.appendText(" Y");

    imgIconsHead.createSpan({ text: "Angle" });

    const headImgTrash = imgIconsHead.createSpan();
    setIcon(headImgTrash, "trash");

    const imgIconsGrid = containerEl.createDiv({ cls: "zm-icons-grid zm-grid zm-icons-grid--img" });
	
	let renderIcons: () => void;

    renderIcons = () => {
      imgIconsGrid.empty();

      for (const icon of this.plugin.settings.icons) {
        if (this.isSvgIcon(icon)) continue;

        const row = imgIconsGrid.createDiv({ cls: "zm-row" });
		  
        const enabled = row.createEl("input", { type: "checkbox" });
        enabled.addClass("zoommap-settings__icon-collections-toggle");
        enabled.checked = icon.inCollections !== false;
        enabled.onchange = () => {
          icon.inCollections = enabled.checked;
          void this.plugin.saveSettings();
        };

        const name = row.createEl("input", { type: "text" });
        name.classList.add("zm-name");
        name.value = icon.key;
        name.oninput = () => {
          icon.key = name.value.trim();
          void this.plugin.saveSettings();
        };
		  
        const showPreview = !!this.plugin.settings.showImageIconPreviewInSettings;
        let previewImg: HTMLImageElement | null = null;
        const refreshPreview = () => {
          if (!previewImg) return;
          let src = (icon.pathOrDataUrl ?? "").trim();
          if (!src) {
            previewImg.src = "";
            return;
          }
          if (src.startsWith("data:")) {
            previewImg.src = src;
            return;
          }
          const file = this.app.vault.getAbstractFileByPath(src);
          previewImg.src =
            file instanceof TFile
              ? this.app.vault.getResourcePath(file)
              : src;
        };

        if (showPreview) {
          previewImg = row.createEl("img", {
            cls: "zoommap-settings__icon-preview zoommap-settings__icon-preview--img",
          });
          refreshPreview();
        }

          const pathWrap = row.createDiv({ cls: "zm-path-wrap" });

        const path = pathWrap.createEl("input", { type: "text" });
        path.addClass("zoommap-settings__icon-path-input");
        path.value = icon.pathOrDataUrl ?? "";
        path.oninput = () => {
          icon.pathOrDataUrl = path.value.trim();
          void this.plugin.saveSettings();
          refreshPreview();
        };

        const pick = pathWrap.createEl("button", {
          attr: { title: "Choose file…" },
        });
        pick.classList.add("zm-icon-btn");
        setIcon(pick, "folder-open");
        pick.onclick = () => {
          new ImageFileSuggestModal(this.app, (file: TFile) => {
            icon.pathOrDataUrl = file.path;
            path.value = file.path;
            refreshPreview();
            void this.plugin.saveSettings();
          }).open();
        };

        const linkInput = pathWrap.createEl("input", { type: "text" });
        linkInput.addClass("zoommap-settings__link-input--medium");
        linkInput.placeholder = "Default link (optional)";
        linkInput.value = icon.defaultLink ?? "";
        linkInput.oninput = () => {
          icon.defaultLink = linkInput.value.trim() || undefined;
          void this.plugin.saveSettings();
        };

        this.attachIconLinkAutocomplete(
          linkInput,
          allLinkSuggestions,
          () => icon.defaultLink ?? "",
          (value) => {
            icon.defaultLink = value;
            linkInput.value = value;
            void this.plugin.saveSettings();
          },
        );

        const size = row.createEl("input", { type: "number" });
        size.addClass("zm-num");
        size.value = String(icon.size);
        size.oninput = () => {
          const n = Number(size.value);
          if (Number.isFinite(n) && n > 0) {
            icon.size = n;
            void this.plugin.saveSettings();
          }
        };

        const ax = row.createEl("input", { type: "number" });
        ax.addClass("zm-num");
        ax.value = String(icon.anchorX);
        ax.oninput = () => {
          const n = Number(ax.value);
          if (Number.isFinite(n)) {
            icon.anchorX = n;
            void this.plugin.saveSettings();
          }
        };

        const ay = row.createEl("input", { type: "number" });
        ay.addClass("zm-num");
        ay.value = String(icon.anchorY);
        ay.oninput = () => {
          const n = Number(ay.value);
          if (Number.isFinite(n)) {
            icon.anchorY = n;
            void this.plugin.saveSettings();
          }
        };

        const angle = row.createEl("input", { type: "number" });
        angle.addClass("zm-num");
        angle.value = String(icon.rotationDeg ?? 0);
        angle.oninput = () => {
          const n = Number(angle.value);
          if (Number.isFinite(n)) {
            icon.rotationDeg = n || 0;
            void this.plugin.saveSettings();
          }
        };

        const del = row.createEl("button", { attr: { title: "Delete" } });
        del.addClass("zm-icon-btn");
        setIcon(del, "trash");
        del.onclick = () => {
          this.plugin.settings.icons = this.plugin.settings.icons
            .filter((candidate) => candidate !== icon);
          void this.plugin.saveSettings();
          renderIcons();
        };
      }
    };

    renderIcons();
  }
}