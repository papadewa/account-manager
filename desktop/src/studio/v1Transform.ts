/**
 * Canonical V1 picture transform.
 *
 * The preview applies these values as CSS (offset, scale, rotate, opacity) and
 * the FFmpeg export applies them as scale/pad/crop/rotate/colorchannelmixer.
 * They must use one clamp/geometry function; otherwise a transform can look
 * correct in the monitor and crop differently in the master.
 */

export interface V1Transform {
  /** Horizontal offset as a fraction of canvas width (-1..1). */
  x: number;
  /** Vertical offset as a fraction of canvas height (-1..1). */
  y: number;
  scale: number;
  /** Degrees. */
  rotation: number;
  /** 0..1 */
  opacity: number;
}

export const DEFAULT_V1_TRANSFORM: V1Transform = {
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
  opacity: 1,
};

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  return Math.max(min, Math.min(max, Number.isFinite(n) ? n : fallback));
}

export function normalizeV1Transform(value?: Partial<V1Transform> | null): V1Transform {
  return {
    x: clamp(value?.x, -1, 1, 0),
    y: clamp(value?.y, -1, 1, 0),
    scale: clamp(value?.scale, 0.02, 2, 1),
    rotation: Number.isFinite(Number(value?.rotation)) ? Number(value?.rotation) : 0,
    opacity: clamp(value?.opacity, 0, 1, 1),
  };
}

export interface V1TransformGeometry {
  /** Scaled picture size before it is placed on the canvas. */
  scaledWidth: number;
  scaledHeight: number;
  /** Offsets inside a padded intermediate canvas (FFmpeg filter space). */
  padX: number;
  padY: number;
  /** Canvas-space centre of the picture, in composition pixels. */
  centerX: number;
  centerY: number;
  rotation: number;
  opacity: number;
}

/** Shared geometry for preview parity checks and the FFmpeg filter builder. */
export function v1TransformGeometry(
  value: Partial<V1Transform> | null | undefined,
  width: number,
  height: number
): V1TransformGeometry {
  const transform = normalizeV1Transform(value);
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const scaledWidth = even(width * transform.scale);
  const scaledHeight = even(height * transform.scale);
  const canvasWidth = Math.max(width, scaledWidth) * 3;
  const canvasHeight = Math.max(height, scaledHeight) * 3;
  return {
    scaledWidth,
    scaledHeight,
    padX: Math.round((canvasWidth - scaledWidth) / 2 + transform.x * width),
    padY: Math.round((canvasHeight - scaledHeight) / 2 + transform.y * height),
    centerX: width / 2 + transform.x * width,
    centerY: height / 2 + transform.y * height,
    rotation: transform.rotation,
    opacity: transform.opacity,
  };
}

/**
 * FFmpeg filter chain for a V1 transform. Returns an empty string for the
 * identity transform so the fast path is unchanged.
 */
export function v1TransformFilters(
  value: Partial<V1Transform> | null | undefined,
  width: number,
  height: number
): string {
  if (!value) return "";
  const transform = normalizeV1Transform(value);
  const filters: string[] = [];
  if (transform.scale !== 1 || transform.x !== 0 || transform.y !== 0) {
    const geometry = v1TransformGeometry(transform, width, height);
    const canvasWidth = Math.max(width, geometry.scaledWidth) * 3;
    const canvasHeight = Math.max(height, geometry.scaledHeight) * 3;
    filters.push(`scale=${geometry.scaledWidth}:${geometry.scaledHeight}`);
    filters.push(
      `pad=${canvasWidth}:${canvasHeight}:${Math.max(0, geometry.padX)}:${Math.max(0, geometry.padY)}:black`
    );
    // Crop the canvas centre, not the top-left: the padded canvas is 3x the
    // output size, so `width/2` cropped a corner of the picture and the master
    // drifted away from the preview.
    const cropX = Math.round((canvasWidth - width) / 2);
    const cropY = Math.round((canvasHeight - height) / 2);
    filters.push(`crop=${width}:${height}:${cropX}:${cropY}`);
  }
  if (Math.abs(transform.rotation) > 0.01) {
    filters.push(`rotate=${transform.rotation}*PI/180:ow=iw:oh=ih:fillcolor=black`);
  }
  if (transform.opacity < 1) {
    filters.push(
      `colorchannelmixer=rr=${transform.opacity}:gg=${transform.opacity}:bb=${transform.opacity}`
    );
  }
  return filters.join(",");
}
