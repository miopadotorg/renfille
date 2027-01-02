// Choosing how much to draw: where "Auto" starts on this machine, and how it
// answers slow frames.

// True when the browser draws with the processor alone, which no setting here can
// make fast: hardware acceleration is off, or the driver is not trusted.
export const isSoftware = (gpu = '') => /swiftshader|llvmpipe|software|basic render/i.test(gpu);

// A first guess from the graphics card's name. Ultra is never guessed.
export function startLevel(gpu = '') {
  // 0 low, 1 medium, 2 high
  if (isSoftware(gpu)) return 0;
  // Intel's built-in chips of old laptops.
  if (/intel.*\b(u?hd) graphics/i.test(gpu)) return 0;
  if (/nvidia|geforce|quadro|rtx|gtx|radeon (rx|pro)|\brx ?\d{3,4}|\barc\b|apple m\d (pro|max|ultra)/i.test(gpu)) return 2;
  // Phones, laptop chips and anything unknown.
  return 1;
}

export function gpuName(gl) {
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
  } catch {
    return '';
  }
}

export const MIN_SCALE = 0.5;

// What to change after a stretch at `fps`: {scale} is the share of full
// resolution, and {drop} asks for the next graphics level down.
export function retune(fps, scale, { dynamic = true, canDrop = false } = {}) {
  if (fps < 50) {
    // The further behind, the bigger the step: pixels go with the square of the scale.
    if (dynamic && scale > MIN_SCALE && !(canDrop && scale <= 0.75 && fps < 42)) {
      const step = Math.max(0.75, Math.min(0.92, Math.sqrt(fps / 55)));
      return { scale: Math.max(MIN_SCALE, scale * step), drop: false };
    }
    if (canDrop) return { scale: dynamic ? Math.max(scale, 0.85) : scale, drop: true };
  } else if (dynamic && fps > 57 && scale < 1) {
    return { scale: Math.min(1, scale + 0.05), drop: false };
  }
  return { scale, drop: false };
}
