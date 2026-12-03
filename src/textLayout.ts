import { generateId } from "./markerStore";
import type {
  DrawingKind,
  TextBaseline,
  TextBox,
  TextBoxAutoConfig,
  TextLayer,
  TextLayerStyle,
} from "./markerStore";

export interface TextImageSize {
  width: number;
  height: number;
}

export interface TextPoint {
  x: number;
  y: number;
}

export interface TextBoxRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function defaultTextLayerStyle(): TextLayerStyle {
  return {
    fontFamily: "var(--font-text)",
    fontSize: 14,
    color: "var(--text-normal)",
    fontWeight: "400",
    baselineOffset: 0,
    padLeft: 0,
    padRight: 0,
  };
}

export function normalizeTextLayerStyle(
  style?: Partial<TextLayerStyle>,
): TextLayerStyle {
  const normalized: TextLayerStyle = {
    ...defaultTextLayerStyle(),
    ...(style ?? {}),
  };

  normalized.fontFamily =
    (normalized.fontFamily ?? "").trim() || "var(--font-text)";
  normalized.color =
    (normalized.color ?? "").trim() || "var(--text-normal)";

  if (!Number.isFinite(normalized.fontSize) || normalized.fontSize <= 1) {
    normalized.fontSize = 14;
  }

  if (
    !Number.isFinite(normalized.baselineOffset ?? 0)
  ) {
    normalized.baselineOffset = 0;
  }

  if (
    !Number.isFinite(normalized.padLeft ?? 0) ||
    (normalized.padLeft ?? 0) < 0
  ) {
    normalized.padLeft = 0;
  }

  if (
    !Number.isFinite(normalized.padRight ?? 0) ||
    (normalized.padRight ?? 0) < 0
  ) {
    normalized.padRight = 0;
  }

  if (typeof normalized.italic !== "boolean") {
    delete normalized.italic;
  }

  if (
    typeof normalized.letterSpacing !== "number" ||
    !Number.isFinite(normalized.letterSpacing)
  ) {
    delete normalized.letterSpacing;
  }

  if (normalized.fontWeight != null) {
    const weight = String(normalized.fontWeight).trim();
    normalized.fontWeight = weight || undefined;
  }

  if (
    typeof normalized.lineHeight === "number" &&
    (!Number.isFinite(normalized.lineHeight) ||
      normalized.lineHeight <= 1)
  ) {
    delete normalized.lineHeight;
  }

  return normalized;
}

export function defaultTextBoxAutoConfig(
  style: TextLayerStyle = defaultTextLayerStyle(),
): TextBoxAutoConfig {
  return {
    lineGapPx: Math.round(style.fontSize * 1.35),
    padLeft: 0,
    padRight: 0,
    padTop: 4,
    padBottom: 4,
  };
}

export function isTextLayerVisible(layer: TextLayer): boolean {
  return layer.visible !== false;
}

export function isTextBoxLocked(
  box: TextBox,
  layer?: TextLayer | null,
): boolean {
  if (typeof box.locked === "boolean") return box.locked;
  return !!layer?.locked;
}

export function isTextBoxAutoFlow(
  box: TextBox,
  layer?: TextLayer | null,
): boolean {
  if (typeof box.autoFlow === "boolean") return box.autoFlow;
  return layer?.autoFlow !== false;
}

export function isTextBoxAllowAngledBaselines(
  box: TextBox,
  layer?: TextLayer | null,
): boolean {
  if (typeof box.allowAngledBaselines === "boolean") {
    return box.allowAngledBaselines;
  }

  return !!layer?.allowAngledBaselines;
}

export function getTextBoxStyle(
  box: TextBox,
  layer?: TextLayer | null,
): TextLayerStyle {
  const style = normalizeTextLayerStyle(box.style ?? layer?.style);

  // Die per-Textbox-Style wird materialisiert, damit spätere Änderungen
  // am Layer nicht stillschweigend bereits existierende Textboxen ändern.
  if (!box.style) {
    box.style = { ...style };
  }

  return style;
}

export function normalizeTextBox(
  box: TextBox,
  layer?: TextLayer | null,
): void {
  box.lines ??= [];
  box.style = getTextBoxStyle(box, layer);

  if (typeof box.autoFlow !== "boolean") {
    box.autoFlow = isTextBoxAutoFlow(box, layer);
  }

  if (typeof box.allowAngledBaselines !== "boolean") {
    box.allowAngledBaselines = isTextBoxAllowAngledBaselines(box, layer);
  }

  if (typeof box.locked !== "boolean" && typeof layer?.locked === "boolean") {
    box.locked = layer.locked;
  }

  if (box.mode === "auto") {
    box.auto ??= defaultTextBoxAutoConfig(box.style);
  }
}

export function normalizeTextLayer(layer: TextLayer): void {
  layer.boxes ??= [];

  if (typeof layer.visible !== "boolean") {
    layer.visible = true;
  }

  const legacyStyle = normalizeTextLayerStyle(layer.style);

  for (const box of layer.boxes) {
    if (!box.style) {
      box.style = { ...legacyStyle };
    }

    normalizeTextBox(box, layer);
  }
}

export function normalizeTextLayers(layers: TextLayer[]): void {
  for (const layer of layers) {
    normalizeTextLayer(layer);
  }
}

export function rectToAbsolute(
  rect: TextBoxRect,
  image: TextImageSize,
): { x: number; y: number; width: number; height: number } {
  const x0 = Math.min(rect.x0, rect.x1) * image.width;
  const x1 = Math.max(rect.x0, rect.x1) * image.width;
  const y0 = Math.min(rect.y0, rect.y1) * image.height;
  const y1 = Math.max(rect.y0, rect.y1) * image.height;

  return {
    x: x0,
    y: y0,
    width: x1 - x0,
    height: y1 - y0,
  };
}

export function clampTextBoxDelta(
  rect: TextBoxRect,
  dx: number,
  dy: number,
): { dx: number; dy: number } {
  const minX = Math.min(rect.x0, rect.x1);
  const maxX = Math.max(rect.x0, rect.x1);
  const minY = Math.min(rect.y0, rect.y1);
  const maxY = Math.max(rect.y0, rect.y1);

  return {
    dx: clamp(dx, -minX, 1 - maxX),
    dy: clamp(dy, -minY, 1 - maxY),
  };
}

export function buildAutoTextBoxLines(
  rect: TextBoxRect,
  style: TextLayerStyle,
  autoConfig: TextBoxAutoConfig,
  image: TextImageSize,
  existing?: TextBaseline[],
): TextBaseline[] {
  const minX = Math.min(rect.x0, rect.x1) * image.width;
  const maxX = Math.max(rect.x0, rect.x1) * image.width;
  const minY = Math.min(rect.y0, rect.y1) * image.height;
  const maxY = Math.max(rect.y0, rect.y1) * image.height;

  const padLeft = Math.max(0, autoConfig.padLeft ?? 0);
  const padRight = Math.max(0, autoConfig.padRight ?? 0);
  const padTop = Math.max(0, autoConfig.padTop ?? 0);
  const padBottom = Math.max(0, autoConfig.padBottom ?? 0);

  const x0 = minX + padLeft;
  const x1 = maxX - padRight;
  const usableTop = minY + padTop;
  const usableBottom = maxY - padBottom;

  const fontSize = style.fontSize;
  const lineHeight =
    Number.isFinite(autoConfig.lineGapPx) && autoConfig.lineGapPx > 1
      ? autoConfig.lineGapPx
      : typeof style.lineHeight === "number" && style.lineHeight > 1
        ? style.lineHeight
        : Math.round(fontSize * 1.35);

  const leading = Math.max(0, lineHeight - fontSize);
  const ascent = Math.round(fontSize * 0.8);
  const baselineRise = ascent + Math.round(leading / 2);

  const lines: TextBaseline[] = [];
  let y = usableTop + baselineRise;
  let index = 0;

  while (y <= usableBottom) {
    lines.push({
      id: existing?.[index]?.id ?? generateId("tln"),
      x0: x0 / image.width,
      y0: y / image.height,
      x1: x1 / image.width,
      y1: y / image.height,
      text: existing?.[index]?.text ?? "",
    });

    y += lineHeight;
    index += 1;
  }

  if (lines.length === 0) {
    const fallbackY = (minY + maxY) / 2;

    lines.push({
      id: existing?.[0]?.id ?? generateId("tln"),
      x0: x0 / image.width,
      y0: fallbackY / image.height,
      x1: x1 / image.width,
      y1: fallbackY / image.height,
      text: existing?.[0]?.text ?? "",
    });
  }

  return lines;
}

export function regenerateAutoTextBoxLines(
  layer: TextLayer,
  box: TextBox,
  image: TextImageSize,
): void {
  if (box.mode !== "auto") return;

  // Eine aus einer Polyline erzeugte Box besitzt bewusst manuelle,
  // gerichtete Baselines und darf deshalb nicht automatisch ersetzt werden.
  if (box.sourceDrawingKind === "polyline") return;

  const style = getTextBoxStyle(box, layer);
  box.auto ??= defaultTextBoxAutoConfig(style);

  box.lines = buildAutoTextBoxLines(
    box.rect,
    style,
    box.auto,
    image,
    box.lines,
  );
}

export function polylineToBaselines(
  points: TextPoint[],
  image: TextImageSize,
): TextBaseline[] {
  const lines: TextBaseline[] = [];

  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];

    const dx = (b.x - a.x) * image.width;
    const dy = (b.y - a.y) * image.height;
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

    // Text soll stets grob von links nach rechts lesbar bleiben.
    const start = angleDeg > 90 || angleDeg < -90 ? b : a;
    const end = angleDeg > 90 || angleDeg < -90 ? a : b;

    lines.push({
      id: generateId("tln"),
      x0: start.x,
      y0: start.y,
      x1: end.x,
      y1: end.y,
      text: "",
    });
  }

  return lines;
}

export function drawingToTextBoxRect(
  kind: DrawingKind,
  drawing: {
    rect?: TextBoxRect;
    polyline?: TextPoint[];
  },
  image: TextImageSize,
): TextBoxRect | null {
  if (kind === "rect" && drawing.rect) {
    return { ...drawing.rect };
  }

  if (
    kind === "polyline" &&
    Array.isArray(drawing.polyline) &&
    drawing.polyline.length >= 2
  ) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const point of drawing.polyline) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }

    const padX = 8 / Math.max(1, image.width);
    const padY = 8 / Math.max(1, image.height);

    return {
      x0: clamp(minX - padX, 0, 1),
      y0: clamp(minY - padY, 0, 1),
      x1: clamp(maxX + padX, 0, 1),
      y1: clamp(maxY + padY, 0, 1),
    };
  }

  return null;
}