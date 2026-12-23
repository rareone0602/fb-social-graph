import { t } from './i18n.js';

export async function shareGraph({ capture, signal, title, download, platform = navigator, Item = globalThis.ClipboardItem }) {
  if (signal.aborted) return;
  const blob = await capture(signal);
  if (signal.aborted) return;
  if (!blob) return 'toastFailed';

  if (platform.share && platform.canShare) {
    const files = [new File([blob], 'affinity_orbit.png', { type: 'image/png' })];
    try {
      if (platform.canShare({ files })) {
        await platform.share({ title, files });
        return;
      }
    } catch (error) {
      if (error.name === 'AbortError' || signal.aborted) return;
    }
  }

  if (signal.aborted) return;
  try {
    if (Item && platform.clipboard?.write) {
      await platform.clipboard.write([new Item({ 'image/png': blob })]);
      return signal.aborted ? undefined : 'toastCopied';
    }
  } catch {
    // Clipboard permissions or PNG support may differ from API availability.
  }
  if (signal.aborted) return;
  download(blob, 'affinity_orbit.png');
  return 'toastSaved';
}

// An image cannot use the page's fonts, and the CSP forbids fetching them to embed. A canvas can use them.
// The image therefore holds the shapes, and the canvas writes the words in the styles computed for the live graph.
function readWords(svg) {
  const toGraph = svg.querySelector('.zoom-root').getCTM().inverse();
  return Array.from(svg.querySelectorAll('text'), el => {
    const style = getComputedStyle(el);
    return {
      text: el.textContent,
      x: Number(el.getAttribute('x')),
      y: Number(el.getAttribute('y')),
      matrix: toGraph.multiply(el.getCTM()),
      font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
      fill: style.fill,
      halo: style.stroke === 'none' ? null : style.stroke,
      central: el.getAttribute('dominant-baseline') === 'central',
      align: 'center',
    };
  });
}

function writeWords(ctx, words) {
  for (const { text, x, y, matrix, font, fill, halo, central, align } of words) {
    ctx.save();
    if (matrix) ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    ctx.font = font;
    ctx.textAlign = align;
    const { fontBoundingBoxAscent, fontBoundingBoxDescent } = ctx.measureText(text);
    const baseline = central ? y + (fontBoundingBoxAscent - fontBoundingBoxDescent) / 2 : y;
    if (halo) {
      ctx.strokeStyle = halo;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeText(text, x, baseline);
    }
    ctx.fillStyle = fill;
    ctx.fillText(text, x, baseline);
    ctx.restore();
  }
}

export async function captureGraphAsPng(signal) {
  const svg = document.querySelector('#chart-graph svg');
  if (!svg || signal.aborted) return null;
  const clone = svg.cloneNode(true);
  const cs = getComputedStyle(document.documentElement);
  const color = key => cs.getPropertyValue(key).trim();
  const { width, height } = svg.viewBox.baseVal;
  const words = readWords(svg);
  const write = (text, y, size) => words.push({
    text, x: 24, y, font: `300 ${size}px ${getComputedStyle(document.body).fontFamily}`, fill: color('--ink'), align: 'left',
  });
  // The picture travels without the page, so the qualification goes with it.
  write(svg.getAttribute('aria-label'), 32, 22);
  write(t('qualification'), height - 16, 15);
  clone.setAttribute('width', width);
  clone.setAttribute('height', height);
  clone.querySelector('.zoom-root').removeAttribute('transform');
  const bg = document.createElementNS(svg.namespaceURI, 'rect');
  bg.setAttribute('width', width);
  bg.setAttribute('height', height);
  bg.setAttribute('fill', color('--paper'));
  clone.prepend(bg);
  for (const el of clone.querySelectorAll('text')) el.remove();
  for (const el of clone.querySelectorAll('*')) {
    el.removeAttribute('style');
    for (const key of ['fill', 'stroke']) {
      const match = el.getAttribute(key)?.match(/^var\((--[\w-]+)\)$/);
      if (match) el.setAttribute(key, color(match[1]));
    }
  }
  // Every word is also on the page, so its font is loaded or on its way.
  await document.fonts.ready;
  if (signal.aborted) return null;
  const xml = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  return new Promise(resolve => {
    const image = new Image();
    const cancel = () => finish(null);
    function finish(blob) {
      signal.removeEventListener('abort', cancel);
      image.onload = image.onerror = null;
      image.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(blob);
    }
    signal.addEventListener('abort', cancel, { once: true });
    image.onerror = cancel;
    image.onload = () => {
      if (signal.aborted) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = width * 2;
        canvas.height = height * 2;
        const ctx = canvas.getContext('2d');
        ctx.scale(2, 2);
        ctx.drawImage(image, 0, 0);
        writeWords(ctx, words);
        canvas.toBlob(blob => { if (!signal.aborted) finish(blob); }, 'image/png');
      } catch { cancel(); }
    };
    image.src = url;
  });
}
