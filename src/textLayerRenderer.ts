import type {
  TextBaseline,
  TextBox,
  TextLayer,
  TextLayerStyle,
} from "./markerStore";
import {
  getTextBoxStyle,
  isTextBoxLocked,
  isTextLayerVisible,
  rectToAbsolute,
  type TextImageSize,
  type TextPoint,
} from "./textLayout";

export type TextInteractionMode =
  | null
  | "draw-box"
  | "draw-lines"
  | "edit"
  | "move";

export interface TextRenderState {
  mode: TextInteractionMode;
  activeLayerId: string | null;
  activeBoxId: string | null;
  drawStart: TextPoint | null;
  drawPreview: TextPoint | null;
  lineStart: TextPoint | null;
  linePreview: TextPoint | null;
}

export interface TextLayerRendererHost {
  getImageSize(): TextImageSize;
  getActiveBasePath(): string;
  getTextLayers(): TextLayer[];
  getState(): TextRenderState;

  isTextFeatureEnabled(): boolean;
  isInteractionPassive(): boolean;

  onBoxPointerDown(
    event: PointerEvent,
    layer: TextLayer,
    box: TextBox,
    hitbox: HTMLDivElement,
  ): void;

  onBoxClick(
    event: MouseEvent,
    layer: TextLayer,
    box: TextBox,
  ): void;

  onBoxDoubleClick(
    event: MouseEvent,
    layer: TextLayer,
    box: TextBox,
  ): void;

  onBoxContextMenu(
    event: MouseEvent,
    layer: TextLayer,
    box: TextBox,
  ): void;

  onInputKeyDown(
    event: KeyboardEvent,
    layer: TextLayer,
    box: TextBox,
    lineIndex: number,
    input: HTMLInputElement,
  ): void;

  onInputChanged(
    layer: TextLayer,
    box: TextBox,
    lineIndex: number,
    input: HTMLInputElement,
  ): void;
}

/**
 * Verantwortlich ausschließlich für DOM/SVG-Rendering.
 *
 * Der Renderer enthält keine Persistenz, keine Map-Logik und keine
 * Textfluss-Regeln. Solche Dinge gehören in TextLayerController bzw.
 * textLayout.ts.
 */
export class TextLayerRenderer {
  private readonly host: TextLayerRendererHost;
  private readonly worldEl: HTMLElement;
  private readonly viewportEl: HTMLElement;

  private svgWrap: HTMLDivElement | null = null;
  private svg: SVGSVGElement | null = null;
  private guidesLayer: SVGGElement | null = null;
  private draftLayer: SVGGElement | null = null;
  private textLayer: SVGGElement | null = null;

  private hitboxesEl: HTMLDivElement | null = null;
  private editorEl: HTMLDivElement | null = null;
  private measureSpan: HTMLSpanElement | null = null;

  private inputs = new Map<string, HTMLInputElement>();

  constructor(
    worldEl: HTMLElement,
    viewportEl: HTMLElement,
    host: TextLayerRendererHost,
  ) {
    this.worldEl = worldEl;
    this.viewportEl = viewportEl;
    this.host = host;
  }

  setup(): void {
    if (this.svgWrap) return;

    const doc = this.worldEl.ownerDocument;
    const ns = "http://www.w3.org/2000/svg";

    this.svgWrap = this.worldEl.createDiv({
      cls: "zm-text",
    });

    this.svg = doc.createElementNS(ns, "svg");
    this.svg.classList.add("zm-text__svg");
    this.svgWrap.appendChild(this.svg);

    this.guidesLayer = doc.createElementNS(ns, "g");
    this.svg.appendChild(this.guidesLayer);

    this.draftLayer = doc.createElementNS(ns, "g");
    this.svg.appendChild(this.draftLayer);

    this.textLayer = doc.createElementNS(ns, "g");
    this.svg.appendChild(this.textLayer);

    this.hitboxesEl = this.worldEl.createDiv({
      cls: "zm-text-hitboxes",
    });

    this.editorEl = this.worldEl.createDiv({
      cls: "zm-text-edit",
    });

    this.measureSpan = this.viewportEl.createSpan({
      cls: "zm-text-measure",
    });

    this.updateInteractivity();
  }

  destroy(): void {
    this.inputs.clear();

    this.measureSpan?.remove();
    this.editorEl?.remove();
    this.hitboxesEl?.remove();
    this.svgWrap?.remove();

    this.measureSpan = null;
    this.editorEl = null;
    this.hitboxesEl = null;
    this.svgWrap = null;
    this.svg = null;
    this.guidesLayer = null;
    this.draftLayer = null;
    this.textLayer = null;
  }

  getInput(lineId: string): HTMLInputElement | null {
    return this.inputs.get(lineId) ?? null;
  }

  getInputByLineIndex(
    box: TextBox,
    index: number,
  ): HTMLInputElement | null {
    const line = box.lines?.[index];
    if (!line) return null;
    return this.getInput(line.id);
  }

  getMeasureSpan(): HTMLSpanElement | null {
    return this.measureSpan;
  }

  clearEditor(): void {
    this.inputs.clear();
    this.editorEl?.replaceChildren();
  }

  updateInteractivity(): void {
    this.hitboxesEl?.classList.toggle(
      "zm-text-hitboxes--passive",
      this.host.isInteractionPassive(),
    );
  }

  render(): void {
    this.setup();

    if (
      !this.svg ||
      !this.svgWrap ||
      !this.guidesLayer ||
      !this.draftLayer ||
      !this.textLayer ||
      !this.hitboxesEl
    ) {
      return;
    }

    const image = this.host.getImageSize();

    this.svg.setAttribute("width", String(image.width));
    this.svg.setAttribute("height", String(image.height));

    this.svgWrap.style.width = `${image.width}px`;
    this.svgWrap.style.height = `${image.height}px`;

    this.hitboxesEl.style.width = `${image.width}px`;
    this.hitboxesEl.style.height = `${image.height}px`;

    this.editorEl?.style.setProperty("width", `${image.width}px`);
    this.editorEl?.style.setProperty("height", `${image.height}px`);

    this.guidesLayer.replaceChildren();
    this.textLayer.replaceChildren();
    this.hitboxesEl.replaceChildren();

    this.updateInteractivity();

    if (!this.host.isTextFeatureEnabled()) {
      this.draftLayer.replaceChildren();
      this.clearEditor();
      return;
    }

    const state = this.host.getState();
    const activeBase = this.host.getActiveBasePath();

    for (const layer of this.host.getTextLayers()) {
      if (!isTextLayerVisible(layer)) continue;
      if (layer.boundBase && layer.boundBase !== activeBase) continue;

      for (const box of layer.boxes ?? []) {
        this.renderBox(layer, box, state, image);
      }
    }

    this.renderDraft();
  }

  renderDraft(): void {
    this.setup();

    if (!this.draftLayer) return;
    this.draftLayer.replaceChildren();

    if (!this.host.isTextFeatureEnabled()) return;

    const state = this.host.getState();
    const image = this.host.getImageSize();
    const doc = this.worldEl.ownerDocument;
    const ns = "http://www.w3.org/2000/svg";

    if (
      state.mode === "draw-box" &&
      state.drawStart &&
      state.drawPreview
    ) {
      const a = this.toAbs(state.drawStart, image);
      const b = this.toAbs(state.drawPreview, image);

      const rect = doc.createElementNS(ns, "rect");
      rect.classList.add("zm-text-guide-rect", "zm-text-guide--active");
      rect.setAttribute("x", String(Math.min(a.x, b.x)));
      rect.setAttribute("y", String(Math.min(a.y, b.y)));
      rect.setAttribute("width", String(Math.abs(a.x - b.x)));
      rect.setAttribute("height", String(Math.abs(a.y - b.y)));
      this.draftLayer.appendChild(rect);
    }

    if (
      state.mode === "draw-lines" &&
      state.lineStart &&
      state.linePreview
    ) {
      const a = this.toAbs(state.lineStart, image);
      const b = this.toAbs(state.linePreview, image);

      const line = doc.createElementNS(ns, "line");
      line.classList.add("zm-text-guide-draft", "zm-text-guide--active");
      line.setAttribute("x1", String(a.x));
      line.setAttribute("y1", String(a.y));
      line.setAttribute("x2", String(b.x));
      line.setAttribute("y2", String(b.y));
      this.draftLayer.appendChild(line);
    }
  }

  renderEditor(
    layer: TextLayer,
    box: TextBox,
    onReady?: () => void,
  ): void {
    this.setup();

    const editorEl = this.editorEl;
    if (!editorEl) return;

    const image = this.host.getImageSize();
    const style = getTextBoxStyle(box, layer);

    this.clearEditor();

    const sorted = [...(box.lines ?? [])].sort((a, b) => {
      const ay = (a.y0 + a.y1) / 2;
      const by = (b.y0 + b.y1) / 2;
      return ay - by || a.x0 - b.x0;
    });

    box.lines = sorted;

    for (let index = 0; index < sorted.length; index += 1) {
      const line = sorted[index];
      this.createInputRow(editorEl, layer, box, line, index, style, image);
    }

    onReady?.();
  }

  syncInputsFromBox(box: TextBox): void {
    const active = this.editorEl?.ownerDocument.activeElement;

    for (const line of box.lines ?? []) {
      const input = this.inputs.get(line.id);
      if (!input) continue;

      const nextValue = line.text ?? "";
      if (input.value === nextValue) continue;

      if (active === input) {
        const start = input.selectionStart ?? nextValue.length;
        const end = input.selectionEnd ?? nextValue.length;

        input.value = nextValue;
        input.setSelectionRange(
          Math.min(start, nextValue.length),
          Math.min(end, nextValue.length),
        );
      } else {
        input.value = nextValue;
      }
    }
  }

  private renderBox(
    layer: TextLayer,
    box: TextBox,
    state: TextRenderState,
    image: TextImageSize,
  ): void {
    if (!this.guidesLayer || !this.textLayer || !this.hitboxesEl) return;

    const doc = this.worldEl.ownerDocument;
    const ns = "http://www.w3.org/2000/svg";
    const rect = rectToAbsolute(box.rect, image);

    const hitbox = this.hitboxesEl.createDiv({
      cls: "zm-text-hitbox",
    });

    hitbox.dataset.layerId = layer.id;
    hitbox.dataset.boxId = box.id;
    hitbox.style.left = `${rect.x}px`;
    hitbox.style.top = `${rect.y}px`;
    hitbox.style.width = `${rect.width}px`;
    hitbox.style.height = `${rect.height}px`;
    hitbox.ondragstart = (event) => event.preventDefault();

    const moveActive =
      state.mode === "move" &&
      state.activeLayerId === layer.id &&
      state.activeBoxId === box.id;

    hitbox.classList.toggle("zm-text-hitbox--move", moveActive);

    hitbox.addEventListener("pointerdown", (event) => {
      this.host.onBoxPointerDown(event, layer, box, hitbox);
    });

    hitbox.addEventListener("click", (event) => {
      this.host.onBoxClick(event, layer, box);
    });

    hitbox.addEventListener("dblclick", (event) => {
      this.host.onBoxDoubleClick(event, layer, box);
    });

    hitbox.addEventListener("contextmenu", (event) => {
      this.host.onBoxContextMenu(event, layer, box);
    });

    this.hitboxesEl.appendChild(hitbox);

    const selected =
      (state.mode === "draw-lines" || state.mode === "move") &&
      state.activeLayerId === layer.id &&
      state.activeBoxId === box.id;

    if (selected) {
      this.renderGuides(box, rect, image, doc, ns);
    }

    const editing =
      state.mode === "edit" &&
      state.activeLayerId === layer.id &&
      state.activeBoxId === box.id;

    if (editing) return;

    const style = getTextBoxStyle(box, layer);

    for (const line of box.lines ?? []) {
      const text = (line.text ?? "").trimEnd();
      if (!text) continue;

      this.renderStaticLine(line, text, style, image, doc, ns);
    }
  }

  private renderGuides(
    box: TextBox,
    rect: { x: number; y: number; width: number; height: number },
    image: TextImageSize,
    doc: Document,
    ns: string,
  ): void {
    if (!this.guidesLayer) return;

    const boxRect = doc.createElementNS(ns, "rect");
    boxRect.classList.add("zm-text-guide-rect", "zm-text-guide--active");
    boxRect.setAttribute("x", String(rect.x));
    boxRect.setAttribute("y", String(rect.y));
    boxRect.setAttribute("width", String(rect.width));
    boxRect.setAttribute("height", String(rect.height));
    this.guidesLayer.appendChild(boxRect);

    for (const line of box.lines ?? []) {
      const a = this.toAbs({ x: line.x0, y: line.y0 }, image);
      const b = this.toAbs({ x: line.x1, y: line.y1 }, image);

      const guide = doc.createElementNS(ns, "line");
      guide.classList.add("zm-text-guide-line", "zm-text-guide--active");
      guide.setAttribute("x1", String(a.x));
      guide.setAttribute("y1", String(a.y));
      guide.setAttribute("x2", String(b.x));
      guide.setAttribute("y2", String(b.y));
      this.guidesLayer.appendChild(guide);
    }
  }

  private renderStaticLine(
    line: TextBaseline,
    content: string,
    style: TextLayerStyle,
    image: TextImageSize,
    doc: Document,
    ns: string,
  ): void {
    if (!this.textLayer) return;

    const a = this.toAbs({ x: line.x0, y: line.y0 }, image);
    const b = this.toAbs({ x: line.x1, y: line.y1 }, image);

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

    const x = a.x + (style.padLeft ?? 0);
    const y = a.y + (style.baselineOffset ?? 0);

    const text = doc.createElementNS(
      ns,
      "text",
    ) as SVGTextElement;
    text.setAttribute("x", String(x));
    text.setAttribute("y", String(y));
    text.textContent = content;

    text.style.fill = style.color;
    text.style.fontFamily = style.fontFamily;
    text.style.fontSize = `${style.fontSize}px`;

    if (style.fontWeight) {
      text.style.fontWeight = style.fontWeight;
    }

    if (style.italic) {
      text.classList.add("zm-text-italic");
    }

    if (typeof style.letterSpacing === "number") {
      text.style.letterSpacing = `${style.letterSpacing}px`;
    }

    if (Math.abs(angle) > 0.01) {
      text.setAttribute("transform", `rotate(${angle} ${x} ${y})`);
    }

    this.textLayer.appendChild(text);
  }

  private createInputRow(
    parent: HTMLDivElement,
	layer: TextLayer,
    box: TextBox,
    line: TextBaseline,
    lineIndex: number,
    style: TextLayerStyle,
    image: TextImageSize,
  ): void {

    const x0 = line.x0 * image.width;
    const y0 = line.y0 * image.height;
    const x1 = line.x1 * image.width;
    const y1 = line.y1 * image.height;

    const dx = x1 - x0;
    const dy = y1 - y0;
    const length = Math.max(1, Math.hypot(dx, dy));
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

    const fontSize = style.fontSize;
    const lineHeight =
      typeof style.lineHeight === "number" && style.lineHeight > 1
        ? style.lineHeight
        : Math.round(fontSize * 1.35);

    const leading = Math.max(0, lineHeight - fontSize);
    const ascent = Math.round(fontSize * 0.8);
    const baselineRise = ascent + Math.round(leading / 2);

    const unitX = dx / length;
    const unitY = dy / length;
    const normalX = -unitY;
    const normalY = unitX;

    const row = parent.createDiv({
      cls: "zm-text-line",
    });

    row.style.left = `${x0 - normalX * baselineRise}px`;
    row.style.top = `${y0 - normalY * baselineRise}px`;
    row.style.width = `${length}px`;
    row.style.height = `${lineHeight}px`;
    row.style.transform = `rotate(${angle}deg)`;

    const input = row.createEl("input", {
      cls: "zm-text-input",
    });

    input.type = "text";
    input.value = line.text ?? "";
    input.disabled = isTextBoxLocked(box, layer);

    input.style.height = `${lineHeight}px`;
    input.style.lineHeight = `${lineHeight}px`;
    input.style.fontFamily = style.fontFamily;
    input.style.fontSize = `${style.fontSize}px`;
    input.style.color = style.color;
    input.style.paddingLeft = `${style.padLeft ?? 0}px`;
    input.style.paddingRight = `${style.padRight ?? 0}px`;

    if (style.fontWeight) {
      input.style.fontWeight = style.fontWeight;
    }

    if (style.italic) {
      input.classList.add("zm-text-italic");
    }

    if (typeof style.letterSpacing === "number") {
      input.style.letterSpacing = `${style.letterSpacing}px`;
    }

    const stop = (event: Event) => event.stopPropagation();
    input.addEventListener("pointerdown", stop);
    input.addEventListener("click", stop);
    input.addEventListener("dblclick", stop);
    input.addEventListener("contextmenu", stop);

    input.addEventListener("keydown", (event) => {
      this.host.onInputKeyDown(event, layer, box, lineIndex, input);
    });

    input.addEventListener("input", () => {
      this.host.onInputChanged(layer, box, lineIndex, input);
    });

    this.inputs.set(line.id, input);
    row.appendChild(input);
  }

  private toAbs(
    point: TextPoint,
    image: TextImageSize,
  ): { x: number; y: number } {
    return {
      x: point.x * image.width,
      y: point.y * image.height,
    };
  }
}