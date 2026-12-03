import { Notice } from "obsidian";
import type { App } from "obsidian";
import type {
  Drawing,
  TextBaseline,
  TextBox,
  TextLayer,
  TextLayerStyle,
} from "./markerStore";
import { generateId } from "./markerStore";
import { TextBoxConfigModal } from "./textBoxConfigModal";
import {
  buildAutoTextBoxLines,
  clamp,
  clampTextBoxDelta,
  defaultTextBoxAutoConfig,
  drawingToTextBoxRect,
  getTextBoxStyle,
  isTextBoxAllowAngledBaselines,
  isTextBoxAutoFlow,
  isTextBoxLocked,
  isTextLayerVisible,
  normalizeTextLayerStyle,
  normalizeTextLayers,
  polylineToBaselines,
  regenerateAutoTextBoxLines,
  type TextImageSize,
  type TextPoint,
} from "./textLayout";
import {
  TextLayerRenderer,
  type TextInteractionMode,
  type TextLayerRendererHost,
  type TextRenderState,
} from "./textLayerRenderer";

export interface TextLayerControllerHost {
  app: App;

  getWorldEl(): HTMLElement;
  getViewportEl(): HTMLElement;

  getImageSize(): TextImageSize;
  getTransform(): { scale: number; tx: number; ty: number };

  getActiveBasePath(): string;
  getTextLayers(): TextLayer[];
  ensureTextLayers(): TextLayer[];

  isTextFeatureEnabled(): boolean;
  isMeasuring(): boolean;
  isCalibrating(): boolean;
  isDrawing(): boolean;

  stopMeasuring(): void;
  stopCalibrating(): void;
  stopDrawing(): void;

  saveSoon(): Promise<void>;
  requestMapRender?(): void;

  /**
   * Optionales Hook für die bestehende Map-Logik.
   * Wird benutzt, wenn ein Text-Hitbox-Kontextmenü an das darunterliegende
   * Map-/Marker-/Drawing-Kontextmenü weitergereicht werden soll.
   */
  forwardContextMenuPastTextHitbox?(event: MouseEvent): void;

  /**
   * Für den Fall, dass der Map-Controller das aktive Map-Objekt verwaltet.
   */
  activateMap?(): void;
}

interface TextMoveOrigin {
  rect: TextBox["rect"];
  lines: TextBaseline[];
}

export class TextLayerController implements TextLayerRendererHost {
  private readonly host: TextLayerControllerHost;
  private readonly renderer: TextLayerRenderer;

  private mode: TextInteractionMode = null;
  private activeLayerId: string | null = null;
  private activeBoxId: string | null = null;

  private drawBoxMode: "custom" | "auto" = "custom";
  private drawStart: TextPoint | null = null;
  private drawPreview: TextPoint | null = null;

  private lineStart: TextPoint | null = null;
  private linePreview: TextPoint | null = null;

  private moveDragging = false;
  private movePointerId: number | null = null;
  private moveStart: TextPoint | null = null;
  private moveOrigin: TextMoveOrigin | null = null;

  private dirty = false;
  private saveTimer: number | null = null;
  private outsidePointerCleanup: (() => void) | null = null;

  constructor(host: TextLayerControllerHost) {
    this.host = host;
    this.renderer = new TextLayerRenderer(
      host.getWorldEl(),
      host.getViewportEl(),
      this,
    );
  }

  setup(): void {
    this.ensureData();
    this.renderer.setup();
  }

  destroy(): void {
    this.stopTextEdit(false);

    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    this.outsidePointerCleanup?.();
    this.outsidePointerCleanup = null;

    this.renderer.destroy();
  }

  render(): void {
    this.ensureData();
    this.renderer.render();

    if (this.mode === "edit") {
      const found = this.getActiveTextBox();
      if (found) {
        this.renderer.renderEditor(found.layer, found.box);
      }
    }
  }

  getMode(): TextInteractionMode {
    return this.mode;
  }

  isEditing(): boolean {
    return this.mode === "edit";
  }

  isMoving(): boolean {
    return this.mode === "move";
  }

  getActiveLayerId(): string | null {
    return this.activeLayerId;
  }

  getActiveBoxId(): string | null {
    return this.activeBoxId;
  }
  
  isMoveModeFor(layerId: string, boxId: string): boolean {
    return (
      this.mode === "move" &&
      this.activeLayerId === layerId &&
      this.activeBoxId === boxId
    );
  }

  refreshInteractivity(): void {
    this.renderer.updateInteractivity();
  }

  stopEditing(save = true): void {
    this.stopTextEdit(save);
  }

  cancelInteractionsForLayer(layerId: string, save = true): void {
    if (this.activeLayerId !== layerId) return;

    if (this.mode === "edit") {
      this.stopTextEdit(save);
      return;
    }

    if (this.mode === "move") {
      this.finishTextBoxMove(save);
    }

    this.clearInteractionState();
    this.render();
  }

  handleEscape(): boolean {
    if (this.mode === "move") {
      this.finishTextBoxMove(false);
      this.clearInteractionState();
      this.render();
      return true;
    }

    if (this.mode === "edit") {
      this.stopTextEdit(true);
      return true;
    }

    if (this.mode === "draw-box" || this.mode === "draw-lines") {
      this.clearInteractionState();
      this.render();
      return true;
    }

    return false;
  }

  handlePointerMove(event: PointerEvent): boolean {
    if (!this.host.isTextFeatureEnabled()) return false;

    if (this.moveDragging) {
      event.preventDefault();
      event.stopPropagation();

      this.updateTextBoxMove(this.clientToWorldNorm(event.clientX, event.clientY));
      return true;
    }

    if (this.mode === "draw-box" && this.drawStart) {
      this.drawPreview = this.clientToWorldNorm(event.clientX, event.clientY);
      this.renderer.renderDraft();
      return true;
    }

    if (this.mode === "draw-lines" && this.lineStart) {
      this.linePreview = this.clientToWorldNorm(event.clientX, event.clientY);
      this.renderer.renderDraft();
      return true;
    }

    return false;
  }

  handlePointerUp(event?: PointerEvent): boolean {
    if (!this.moveDragging) return false;

    if (
      event &&
      this.movePointerId !== null &&
      event.pointerId !== this.movePointerId
    ) {
      return false;
    }

    this.finishTextBoxMove(true);
    return true;
  }

  handleViewportClick(event: MouseEvent): boolean {
    if (!this.host.isTextFeatureEnabled()) return false;

    if (this.mode === "draw-box") {
      this.handleTextBoxDrawClick(event);
      return true;
    }

    return false;
  }

  startDrawNewTextBox(
    layerId: string,
    mode: "custom" | "auto",
  ): void {
    if (!this.host.isTextFeatureEnabled()) {
      new Notice("Text layers are disabled in preferences.", 2500);
      return;
    }

    const layer = this.getTextLayerById(layerId);
    if (!layer) return;

    if (layer.locked) {
      new Notice("Text layer is locked.", 1500);
      return;
    }

    this.stopTextEdit(true);
    this.finishTextBoxMove(false);

    this.host.stopMeasuring();
    this.host.stopCalibrating();
    this.host.stopDrawing();

    this.mode = "draw-box";
    this.activeLayerId = layerId;
    this.activeBoxId = null;
    this.drawBoxMode = mode;
    this.drawStart = null;
    this.drawPreview = null;

    new Notice(
      `Draw ${mode} text box: click the first corner, move the mouse, then click the opposite corner. Press esc to cancel.`,
      5500,
    );
  }

  startMoveMode(layerId: string, boxId: string): void {
    const found = this.getTextBoxById(layerId, boxId);
    if (!found) return;

    if (isTextBoxLocked(found.box, found.layer)) {
      new Notice("Text box is locked.", 1500);
      return;
    }

    this.stopTextEdit(true);
    this.finishTextBoxMove(false);

    this.mode = "move";
    this.activeLayerId = layerId;
    this.activeBoxId = boxId;
    this.renderer.renderDraft();
    this.render();

    new Notice(
      "Move mode: drag the text box to move it. Toggle move again to stop.",
      4000,
    );
  }

  stopMoveMode(save = true): void {
    this.finishTextBoxMove(save);

    if (this.mode === "move") {
      this.clearInteractionState();
      this.render();
    }
  }

  openTextBoxConfigModal(layer: TextLayer, box: TextBox): void {
    box.style = getTextBoxStyle(box, layer);

    new TextBoxConfigModal(this.host.app, box, (result) => {
      if (result.action !== "save") return;

      const target = (layer.boxes ?? []).find(
        (candidate) => candidate.id === box.id,
      );

      if (!target) return;

      target.name = result.box.name;
      target.auto = result.box.auto;
      target.style = normalizeTextLayerStyle(
        result.box.style ?? target.style ?? layer.style,
      );
      target.autoFlow = result.box.autoFlow !== false;
      target.allowAngledBaselines = !!result.box.allowAngledBaselines;
      target.locked = !!result.box.locked;

      if (
        target.mode === "auto" &&
        target.sourceDrawingKind !== "polyline"
      ) {
        regenerateAutoTextBoxLines(
          layer,
          target,
          this.host.getImageSize(),
        );
      }

      void this.host.saveSoon();
      this.render();
    }).open();
  }

  applyDrawingAsTextBox(
    drawing: Drawing,
    mode: "custom" | "auto",
  ): void {
    const layer = this.getPreferredTextLayer();

    if (!layer) {
      new Notice("Create a visible text layer first.", 2500);
      return;
    }

    const image = this.host.getImageSize();
    const rect = drawingToTextBoxRect(
      drawing.kind,
      {
        rect: drawing.rect,
        polyline: drawing.polyline,
      },
      image,
    );

    if (!rect) {
      new Notice("This drawing cannot be converted to a text box.", 2500);
      return;
    }
	
	const boxStyle = normalizeTextLayerStyle(layer.style);

    const box: TextBox = {
      id: generateId("tbox"),
      name: `${drawing.kind} text box`,
      mode,
      rect,
      lines: [],
      style: boxStyle,
      autoFlow: true,
      allowAngledBaselines: false,
      locked: false,
      sourceDrawingId: drawing.id,
      sourceDrawingKind: drawing.kind,
    };

    if (drawing.kind === "polyline" && drawing.polyline) {
      box.lines = polylineToBaselines(drawing.polyline, image);
    } else if (mode === "auto") {
      box.auto = defaultTextBoxAutoConfig(boxStyle);
      box.lines = buildAutoTextBoxLines(
        rect,
        boxStyle,
        box.auto,
        image,
      );
    }

    layer.boxes ??= [];
    layer.boxes.push(box);

    void this.host.saveSoon();
    this.render();
  }

  deleteTextBox(layerId: string, boxId: string): boolean {
    const layer = this.getTextLayerById(layerId);
    if (!layer) return false;

    const index = (layer.boxes ?? []).findIndex((box) => box.id === boxId);
    if (index < 0) return false;

    layer.boxes.splice(index, 1);

    if (
      this.activeLayerId === layerId &&
      this.activeBoxId === boxId
    ) {
      this.stopTextEdit(false);
      this.stopMoveMode(false);
      this.clearInteractionState();
    }

    void this.host.saveSoon();
    this.render();
    return true;
  }

  /* ---------------------------------------------------------------------- */
  /* Renderer host implementation                                           */
  /* ---------------------------------------------------------------------- */

  getImageSize(): TextImageSize {
    return this.host.getImageSize();
  }

  getActiveBasePath(): string {
    return this.host.getActiveBasePath();
  }

  getTextLayers(): TextLayer[] {
    return this.host.getTextLayers();
  }

  getState(): TextRenderState {
    return {
      mode: this.mode,
      activeLayerId: this.activeLayerId,
      activeBoxId: this.activeBoxId,
      drawStart: this.drawStart,
      drawPreview: this.drawPreview,
      lineStart: this.lineStart,
      linePreview: this.linePreview,
    };
  }

  isTextFeatureEnabled(): boolean {
    return this.host.isTextFeatureEnabled();
  }

  isInteractionPassive(): boolean {
    return this.host.isMeasuring() || this.host.isCalibrating();
  }

  onBoxPointerDown(
    event: PointerEvent,
    layer: TextLayer,
    box: TextBox,
    hitbox: HTMLDivElement,
  ): void {
    if (!this.host.isTextFeatureEnabled()) return;
    if (event.button !== 0) return;
    if (isTextBoxLocked(box, layer)) return;

    const isMoveTarget =
      this.mode === "move" &&
      this.activeLayerId === layer.id &&
      this.activeBoxId === box.id;

    if (!isMoveTarget) return;

    event.preventDefault();
    event.stopPropagation();

    this.host.activateMap?.();

    this.startTextBoxMove(
      layer.id,
      box.id,
      this.clientToWorldNorm(event.clientX, event.clientY),
      event.pointerId,
      hitbox,
    );
  }

  onBoxClick(
    event: MouseEvent,
    layer: TextLayer,
    box: TextBox,
  ): void {
    if (!this.host.isTextFeatureEnabled()) return;

    if (this.mode === "draw-box") {
      event.preventDefault();
      event.stopPropagation();
      this.handleTextBoxDrawClick(event);
      return;
    }

    if (this.host.isDrawing()) {
      // Das Event soll die Map-Zeichenlogik erreichen können.
      return;
    }

    event.stopPropagation();

    if (
      this.mode === "move" &&
      this.activeLayerId === layer.id &&
      this.activeBoxId === box.id
    ) {
      return;
    }

    if (
      this.mode === "draw-lines" &&
      this.activeLayerId === layer.id &&
      this.activeBoxId === box.id
    ) {
      this.onTextDrawLineClick(layer, box, event);
      return;
    }

    this.onTextBoxClick(layer, box, event);
  }

  onBoxDoubleClick(
    event: MouseEvent,
    _layer: TextLayer,
    _box: TextBox,
  ): void {
    if (!this.host.isDrawing()) {
      event.stopPropagation();
    }
  }

  onBoxContextMenu(
    event: MouseEvent,
    _layer: TextLayer,
    _box: TextBox,
  ): void {
    if (this.host.isMeasuring() || this.host.isCalibrating()) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    this.host.forwardContextMenuPastTextHitbox?.(event);
  }

  onInputKeyDown(
    event: KeyboardEvent,
    layer: TextLayer,
    box: TextBox,
    lineIndex: number,
    input: HTMLInputElement,
  ): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.stopTextEdit(true);
      return;
    }

    if (
      event.key === "Backspace" &&
      isTextBoxAutoFlow(box, layer)
    ) {
      const selectionStart = input.selectionStart ?? 0;
      const selectionEnd = input.selectionEnd ?? selectionStart;

      if (selectionStart === 0 && selectionEnd === 0 && lineIndex > 0) {
        event.preventDefault();
        event.stopPropagation();

        const previous = this.renderer.getInputByLineIndex(
          box,
          lineIndex - 1,
        );

        if (!previous) return;

        const joinPosition = previous.value.length;

        previous.focus();
        previous.setSelectionRange(joinPosition, joinPosition);

        this.dirty = true;
        this.reflowTextBox(box, getTextBoxStyle(box, layer), lineIndex - 1);
        this.scheduleSave();

        window.setTimeout(() => {
          const position = Math.min(joinPosition, previous.value.length);
          previous.focus();
          previous.setSelectionRange(position, position);
        }, 0);

        return;
      }
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      this.renderer.getInputByLineIndex(box, lineIndex + 1)?.focus();
      return;
    }

    if (event.key === "ArrowDown") {
      const next = this.renderer.getInputByLineIndex(box, lineIndex + 1);
      if (!next) return;

      event.preventDefault();
      next.focus();
      return;
    }

    if (event.key === "ArrowUp") {
      const previous = this.renderer.getInputByLineIndex(box, lineIndex - 1);
      if (!previous) return;

      event.preventDefault();
      previous.focus();
    }
  }

  onInputChanged(
    layer: TextLayer,
    box: TextBox,
    lineIndex: number,
    input: HTMLInputElement,
  ): void {
    if (isTextBoxLocked(box, layer)) {
      const line = box.lines?.[lineIndex];
      input.value = line?.text ?? "";
      new Notice("Text box is locked.", 1200);
      return;
    }

    const line = box.lines?.[lineIndex];
    if (!line) return;

    if (!isTextBoxAutoFlow(box, layer)) {
      line.text = input.value;
      this.dirty = true;
      this.scheduleSave();
      return;
    }

    const selectionStart = input.selectionStart ?? input.value.length;
    const selectionEnd = input.selectionEnd ?? selectionStart;
    const atEnd = selectionStart === selectionEnd &&
      selectionStart === input.value.length;

    line.text = input.value;
    this.dirty = true;

    const movement = this.reflowTextBox(
      box,
      getTextBoxStyle(box, layer),
      lineIndex,
      { advanceFocus: atEnd },
    );

    this.scheduleSave();

    if (movement.advance) {
      const advance = movement.advance;

      window.setTimeout(() => {
        if (this.mode !== "edit") return;

        const next = this.renderer.getInputByLineIndex(
          box,
          advance.toIndex,
        );

        if (!next) return;

        next.focus();

        const caret = Math.min(
          advance.caret,
          next.value.length,
        );

        next.setSelectionRange(caret, caret);
      }, 0);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Daten / Auswahl                                                        */
  /* ---------------------------------------------------------------------- */

  private ensureData(): void {
    const layers = this.host.ensureTextLayers();
    normalizeTextLayers(layers);
  }

  private getTextLayerById(id: string | null): TextLayer | null {
    if (!id) return null;
    return this.host.getTextLayers().find((layer) => layer.id === id) ?? null;
  }

  private getTextBoxById(
    layerId: string | null,
    boxId: string | null,
  ): { layer: TextLayer; box: TextBox } | null {
    const layer = this.getTextLayerById(layerId);
    if (!layer || !boxId) return null;

    const box = (layer.boxes ?? []).find((candidate) => candidate.id === boxId);
    return box ? { layer, box } : null;
  }

  private getActiveTextBox(): { layer: TextLayer; box: TextBox } | null {
    return this.getTextBoxById(this.activeLayerId, this.activeBoxId);
  }

  private getPreferredTextLayer(): TextLayer | null {
    const activeBase = this.host.getActiveBasePath();

    const current = this.getTextLayerById(this.activeLayerId);
    if (
      current &&
      isTextLayerVisible(current) &&
      (!current.boundBase || current.boundBase === activeBase)
    ) {
      return current;
    }

    return (
      this.host.getTextLayers().find(
        (layer) =>
          isTextLayerVisible(layer) &&
          (!layer.boundBase || layer.boundBase === activeBase),
      ) ?? null
    );
  }

  private clearInteractionState(): void {
    this.mode = null;
    this.activeLayerId = null;
    this.activeBoxId = null;

    this.drawStart = null;
    this.drawPreview = null;
    this.lineStart = null;
    this.linePreview = null;
  }

  /* ---------------------------------------------------------------------- */
  /* Zeichnen von Textboxen / Baselines                                     */
  /* ---------------------------------------------------------------------- */

  private handleTextBoxDrawClick(event: MouseEvent): void {
    if (this.mode !== "draw-box") return;

    const layer = this.getTextLayerById(this.activeLayerId);
    if (!layer) {
      this.clearInteractionState();
      this.renderer.renderDraft();
      return;
    }

    if (layer.locked) {
      new Notice("Text layer is locked.", 1500);
      return;
    }

    const point = this.clientToWorldNorm(event.clientX, event.clientY);

    if (!this.drawStart) {
      this.drawStart = point;
      this.drawPreview = point;
      this.renderer.renderDraft();
      return;
    }

    this.drawPreview = point;
    this.finishDrawNewTextBox();
  }

  private finishDrawNewTextBox(): void {
    if (!this.drawStart || !this.drawPreview) return;

    const layer = this.getTextLayerById(this.activeLayerId);
    if (!layer) return;

    const image = this.host.getImageSize();

    const rect: TextBox["rect"] = {
      x0: this.drawStart.x,
      y0: this.drawStart.y,
      x1: this.drawPreview.x,
      y1: this.drawPreview.y,
    };

    const width = Math.abs(rect.x1 - rect.x0) * image.width;
    const height = Math.abs(rect.y1 - rect.y0) * image.height;

    if (width < 12 || height < 12) {
      new Notice("Text box too small.", 1500);
      return;
    }
	
	const boxStyle = normalizeTextLayerStyle(layer.style);

    const box: TextBox = {
      id: generateId("tbox"),
      name: `Text box ${(layer.boxes?.length ?? 0) + 1}`,
      mode: this.drawBoxMode,
      rect,
      lines: [],
      style: boxStyle,
      autoFlow: true,
      allowAngledBaselines: false,
      locked: false,
    };

    if (box.mode === "auto") {
      box.auto = defaultTextBoxAutoConfig(boxStyle);
      box.lines = buildAutoTextBoxLines(
        box.rect,
        boxStyle,
        box.auto,
        image,
      );
    }

    layer.boxes ??= [];
    layer.boxes.push(box);

    this.mode = null;
    this.drawStart = null;
    this.drawPreview = null;

    void this.host.saveSoon();
    this.render();

    if (box.mode === "custom") {
      this.mode = "draw-lines";
      this.activeLayerId = layer.id;
      this.activeBoxId = box.id;

      this.render();

      new Notice(
        "Draw baselines: click start + end. Hold ctrl for free angle (if enabled). Esc to exit.",
        6000,
      );
      return;
    }

    this.openTextBoxConfigModal(layer, box);
  }

  private onTextDrawLineClick(
    layer: TextLayer,
    box: TextBox,
    event: MouseEvent,
  ): void {
    if (isTextBoxLocked(box, layer)) {
      new Notice("Text box is locked.", 1500);
      return;
    }

    const point = this.clientToWorldNorm(event.clientX, event.clientY);

    if (!this.lineStart) {
      this.lineStart = point;
      this.linePreview = point;
      this.renderer.renderDraft();
      return;
    }

    const a = this.lineStart;
    const b = point;

    const minX = Math.min(box.rect.x0, box.rect.x1);
    const maxX = Math.max(box.rect.x0, box.rect.x1);
    const minY = Math.min(box.rect.y0, box.rect.y1);
    const maxY = Math.max(box.rect.y0, box.rect.y1);

    let x0 = a.x;
    let y0 = a.y;
    let x1 = b.x;
    let y1 = b.y;

    const allowAngle = isTextBoxAllowAngledBaselines(box, layer);
    const freeAngle = allowAngle && event.ctrlKey;

    if (!freeAngle) {
      const y = (y0 + y1) / 2;
      y0 = y;
      y1 = y;
    }

    if (x1 < x0) {
      [x0, x1] = [x1, x0];
      [y0, y1] = [y1, y0];
    }

    x0 = clamp(x0, minX, maxX);
    x1 = clamp(x1, minX, maxX);
    y0 = clamp(y0, minY, maxY);
    y1 = clamp(y1, minY, maxY);

    const image = this.host.getImageSize();
    const pixelLength = Math.hypot(
      (x1 - x0) * image.width,
      (y1 - y0) * image.height,
    );

    if (pixelLength < 6) {
      new Notice("Baseline too short.", 1200);
      this.lineStart = null;
      this.linePreview = null;
      this.renderer.renderDraft();
      return;
    }

    box.lines ??= [];
    box.lines.push({
      id: generateId("tln"),
      x0,
      y0,
      x1,
      y1,
      text: "",
    });

    box.lines.sort((left, right) => {
      const leftY = (left.y0 + left.y1) / 2;
      const rightY = (right.y0 + right.y1) / 2;
      return leftY - rightY || left.x0 - right.x0;
    });

    this.lineStart = null;
    this.linePreview = null;

    void this.host.saveSoon();
    this.render();
  }

  /* ---------------------------------------------------------------------- */
  /* Verschieben                                                            */
  /* ---------------------------------------------------------------------- */

  private startTextBoxMove(
    layerId: string,
    boxId: string,
    start: TextPoint,
    pointerId: number,
    hitbox: HTMLElement,
  ): void {
    const found = this.getTextBoxById(layerId, boxId);
    if (!found) return;

    const { layer, box } = found;

    if (layer.visible === false) {
      layer.visible = true;
    }

    this.stopTextEdit(true);
    this.finishTextBoxMove(false);

    this.host.stopMeasuring();
    this.host.stopCalibrating();
    this.host.stopDrawing();

    this.mode = "move";
    this.activeLayerId = layerId;
    this.activeBoxId = boxId;

    this.moveDragging = true;
    this.movePointerId = pointerId;
    this.moveStart = start;

    this.moveOrigin = {
      rect: { ...box.rect },
      lines: (box.lines ?? []).map((line) => ({ ...line })),
    };

    hitbox.classList.add("zm-text-hitbox--dragging");
    hitbox.setPointerCapture?.(pointerId);
    this.host.getViewportEl().ownerDocument.body.classList.add(
      "zm-cursor-move-grabbing",
    );
  }

  private updateTextBoxMove(current: TextPoint): void {
    if (
      !this.moveDragging ||
      !this.moveStart ||
      !this.moveOrigin ||
      !this.activeLayerId ||
      !this.activeBoxId
    ) {
      return;
    }

    const found = this.getTextBoxById(
      this.activeLayerId,
      this.activeBoxId,
    );

    if (!found) return;

    const { layer, box } = found;

    if (isTextBoxLocked(box, layer)) return;

    const rawDx = current.x - this.moveStart.x;
    const rawDy = current.y - this.moveStart.y;

    const { dx, dy } = clampTextBoxDelta(
      this.moveOrigin.rect,
      rawDx,
      rawDy,
    );

    box.rect = {
      x0: this.moveOrigin.rect.x0 + dx,
      y0: this.moveOrigin.rect.y0 + dy,
      x1: this.moveOrigin.rect.x1 + dx,
      y1: this.moveOrigin.rect.y1 + dy,
    };

    const sourceLines = this.moveOrigin.lines;

    if ((box.lines ?? []).length !== sourceLines.length) {
      const byId = new Map(
        (box.lines ?? []).map((line) => [line.id, line]),
      );

      box.lines = sourceLines.map(
        (source) => byId.get(source.id) ?? { ...source },
      );
    }

    for (let index = 0; index < sourceLines.length; index += 1) {
      const source = sourceLines[index];
      const target = box.lines[index];

      target.x0 = source.x0 + dx;
      target.y0 = source.y0 + dy;
      target.x1 = source.x1 + dx;
      target.y1 = source.y1 + dy;
    }

    this.render();
  }

  private finishTextBoxMove(commit: boolean): void {
    if (!this.moveDragging) return;

    this.moveDragging = false;
    this.movePointerId = null;
    this.moveStart = null;
    this.moveOrigin = null;

    const doc = this.host.getViewportEl().ownerDocument;
    doc.body.classList.remove("zm-cursor-move-grabbing");

    this.host
      .getWorldEl()
      .querySelectorAll(".zm-text-hitbox--dragging")
      .forEach((element) => {
        element.classList.remove("zm-text-hitbox--dragging");
      });

    if (commit) {
      void this.host.saveSoon();
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Inline-Editor                                                          */
  /* ---------------------------------------------------------------------- */

  private onTextBoxClick(
    layer: TextLayer,
    box: TextBox,
    event: MouseEvent,
  ): void {
    if (isTextBoxLocked(box, layer)) {
      new Notice("Text box is locked.", 1500);
      return;
    }

    if ((box.lines ?? []).length === 0) {
      new Notice(
        "No baselines in this text box yet. Use 'draw lines' first.",
        3000,
      );
      return;
    }

    this.startTextEdit(
      layer.id,
      box.id,
      this.clientToWorldNorm(event.clientX, event.clientY),
    );
  }

  private startTextEdit(
    layerId: string,
    boxId: string,
    focus?: TextPoint,
  ): void {
    const found = this.getTextBoxById(layerId, boxId);
    if (!found) return;

    const { layer, box } = found;

    if (isTextBoxLocked(box, layer)) return;

    this.host.stopMeasuring();
    this.host.stopCalibrating();
    this.host.stopDrawing();

    this.finishTextBoxMove(false);
    this.stopTextEdit(true);

    this.mode = "edit";
    this.activeLayerId = layerId;
    this.activeBoxId = boxId;
    this.dirty = false;

    box.lines ??= [];
    box.style = getTextBoxStyle(box, layer);

    this.renderer.render();
    this.renderer.renderEditor(layer, box, () => {
      if (focus) {
        this.focusNearestBaseline(box, focus);
      } else {
        this.renderer.getInputByLineIndex(box, 0)?.focus();
      }
    });

    this.installOutsideClickHandler();
  }

  private stopTextEdit(save: boolean): void {
    if (this.mode !== "edit") return;

    this.mode = null;
    this.activeLayerId = null;
    this.activeBoxId = null;

    this.renderer.clearEditor();

    this.outsidePointerCleanup?.();
    this.outsidePointerCleanup = null;

    if (save) {
      this.flushSaveNow();
    } else {
      if (this.saveTimer !== null) {
        window.clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      this.dirty = false;
    }

    this.render();
  }

  private installOutsideClickHandler(): void {
    this.outsidePointerCleanup?.();

    const doc = this.host.getViewportEl().ownerDocument;

    const handler = (event: PointerEvent): void => {
      if (this.mode !== "edit") return;

      const target = event.target;
      if (!(target instanceof Node)) return;

      const world = this.host.getWorldEl();

      if (world.querySelector(".zm-text-edit")?.contains(target)) return;
      const targetEl =
        target && typeof target === "object"
          ? (target as Element)
          : null;

      if (targetEl?.instanceOf(Element) && targetEl.closest(".zm-text-hitbox")) {
        return;
      }

      this.stopTextEdit(true);
    };

    doc.addEventListener("pointerdown", handler, { capture: true });

    this.outsidePointerCleanup = () => {
      doc.removeEventListener("pointerdown", handler, true);
    };
  }

  private focusNearestBaseline(box: TextBox, point: TextPoint): void {
    if (!(box.lines?.length)) return;

    let bestIndex = 0;
    let bestDistance = Infinity;

    for (let index = 0; index < box.lines.length; index += 1) {
      const line = box.lines[index];
      const y = (line.y0 + line.y1) / 2;
      const distance = Math.abs(y - point.y);

      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }

    this.renderer.getInputByLineIndex(box, bestIndex)?.focus();
  }

  /* ---------------------------------------------------------------------- */
  /* Textfluss                                                              */
  /* ---------------------------------------------------------------------- */

  private scheduleSave(delayMs = 900): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
    }

    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;

      if (!this.dirty) return;

      void this.host.saveSoon().then(() => {
        this.dirty = false;
      });
    }, delayMs);
  }

  private flushSaveNow(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    if (!this.dirty) return;

    void this.host.saveSoon().then(() => {
      this.dirty = false;
    });
  }

  private measureTextWidth(
    style: TextLayerStyle,
    text: string,
  ): number {
    const span = this.renderer.getMeasureSpan();

    if (!span) {
      return text.length * (style.fontSize ?? 14);
    }

    span.style.fontFamily = style.fontFamily;
    span.style.fontSize = `${style.fontSize}px`;
    span.style.fontWeight = style.fontWeight ?? "400";
    span.style.letterSpacing =
      typeof style.letterSpacing === "number"
        ? `${style.letterSpacing}px`
        : "normal";

    span.textContent = text || "";
    return span.getBoundingClientRect().width;
  }

  private lineCapacity(
    style: TextLayerStyle,
    line: TextBaseline,
  ): number {
    const image = this.host.getImageSize();

    const x0 = line.x0 * image.width;
    const y0 = line.y0 * image.height;
    const x1 = line.x1 * image.width;
    const y1 = line.y1 * image.height;

    const length = Math.hypot(x1 - x0, y1 - y0);

    return Math.max(
      10,
      length - (style.padLeft ?? 0) - (style.padRight ?? 0),
    );
  }

  private splitToFit(
    style: TextLayerStyle,
    line: TextBaseline,
    text: string,
  ): {
    fit: string;
    rest: string;
    overflowed: boolean;
    boundaryOnly: boolean;
  } {
    const capacity = this.lineCapacity(style, line);

    if (this.measureTextWidth(style, text) <= capacity) {
      return {
        fit: text,
        rest: "",
        overflowed: false,
        boundaryOnly: false,
      };
    }

    for (let index = text.length - 1; index >= 0; index -= 1) {
      if (text[index] !== " ") continue;

      const left = text.slice(0, index).trimEnd();
      const right = text.slice(index + 1).trimStart();

      if (!left) continue;

      if (this.measureTextWidth(style, left) <= capacity) {
        return {
          fit: left,
          rest: right,
          overflowed: true,
          boundaryOnly: right.length === 0,
        };
      }
    }

    let low = 0;
    let high = text.length;

    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const left = text.slice(0, middle);

      if (this.measureTextWidth(style, left) <= capacity) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }

    return {
      fit: text.slice(0, low).trimEnd(),
      rest: text.slice(low).trimStart(),
      overflowed: true,
      boundaryOnly: false,
    };
  }

  private pullWord(
    text: string,
  ): { word: string; rest: string } | null {
    const trimmed = text.trimStart();
    if (!trimmed) return null;

    const match = /^(\S+)\s*(.*)$/.exec(trimmed);
    if (!match) return null;

    return {
      word: match[1] ?? "",
      rest: match[2] ?? "",
    };
  }

  private reflowTextBox(
    box: TextBox,
    style: TextLayerStyle,
    startIndex: number,
    options?: { advanceFocus?: boolean },
  ): {
    advance?: {
      toIndex: number;
      caret: number;
    };
  } {
    if (!(box.lines?.length)) return {};

    let advance:
      | {
          toIndex: number;
          caret: number;
        }
      | undefined;

    // 1. Überlauf von der aktuellen Zeile nach vorne schieben.
    for (
      let index = startIndex;
      index < box.lines.length;
      index += 1
    ) {
      const line = box.lines[index];
      const result = this.splitToFit(style, line, line.text ?? "");

      if (!result.overflowed) {
        line.text = result.fit;
        continue;
      }

      line.text = result.fit;

      const next = box.lines[index + 1];
      if (!next) {
        new Notice("No more baselines in this text box.", 1500);
        continue;
      }

      if (result.rest) {
        const nextText = (next.text ?? "").trimStart();
        next.text = (
          result.rest + (nextText ? ` ${nextText}` : "")
        ).trimEnd();
      }

      if (
        !advance &&
        index === startIndex &&
        options?.advanceFocus
      ) {
        advance = {
          toIndex: index + 1,
          caret: result.boundaryOnly ? 0 : result.rest.length,
        };
      }
    }

    // 2. Freien Platz wieder mit Wörtern aus Folgelinien auffüllen.
    for (
      let index = startIndex;
      index < box.lines.length - 1;
      index += 1
    ) {
      const current = box.lines[index];
      const next = box.lines[index + 1];

      while (true) {
        const picked = this.pullWord(next.text ?? "");
        if (!picked) break;

        const currentText = (current.text ?? "").trimEnd();
        const combined = currentText
          ? `${currentText} ${picked.word}`
          : picked.word;

        if (
          this.measureTextWidth(style, combined) <=
          this.lineCapacity(style, current)
        ) {
          current.text = combined;
          next.text = picked.rest.trimStart();
        } else {
          break;
        }
      }
    }

    this.renderer.syncInputsFromBox(box);

    return { advance };
  }

  /* ---------------------------------------------------------------------- */
  /* Koordinaten                                                            */
  /* ---------------------------------------------------------------------- */

  private clientToWorldNorm(
    clientX: number,
    clientY: number,
  ): TextPoint {
    const viewport = this.host.getViewportEl().getBoundingClientRect();
    const transform = this.host.getTransform();
    const image = this.host.getImageSize();

    const viewportX = clientX - viewport.left;
    const viewportY = clientY - viewport.top;

    const worldX = (viewportX - transform.tx) / transform.scale;
    const worldY = (viewportY - transform.ty) / transform.scale;

    return {
      x: clamp(worldX / image.width, 0, 1),
      y: clamp(worldY / image.height, 0, 1),
    };
  }
}