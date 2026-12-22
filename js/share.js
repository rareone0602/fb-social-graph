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

export function captureGraphAsPng(signal) {
  const svg = document.querySelector('#chart-graph svg');
  if (!svg || signal.aborted) return null;
  const clone = svg.cloneNode(true);
  const cs = getComputedStyle(document.documentElement);
  const color = key => cs.getPropertyValue(key).trim();
  const { width, height } = svg.viewBox.baseVal;
  clone.setAttribute('width', width);
  clone.setAttribute('height', height);
  clone.querySelector('.zoom-root').removeAttribute('transform');
  const bg = document.createElementNS(svg.namespaceURI, 'rect');
  bg.setAttribute('width', width);
  bg.setAttribute('height', height);
  bg.setAttribute('fill', color('--paper'));
  clone.prepend(bg);
  function write(text, y, size) {
    const line = document.createElementNS(svg.namespaceURI, 'text');
    line.setAttribute('x', '24');
    line.setAttribute('y', y);
    line.setAttribute('fill', color('--ink'));
    line.setAttribute('font-size', size);
    line.setAttribute('font-family', "'Shantell Sans','Iansui',sans-serif");
    line.textContent = text;
    clone.append(line);
  }
  // The picture travels without the page, so the qualification goes with it.
  write(svg.getAttribute('aria-label'), 32, 22);
  write(t('qualification'), height - 16, 15);
  for (const el of clone.querySelectorAll('*')) {
    el.removeAttribute('style');
    for (const key of ['fill', 'stroke']) {
      const match = el.getAttribute(key)?.match(/^var\((--[\w-]+)\)$/);
      if (match) el.setAttribute(key, color(match[1]));
    }
  }
  for (const el of clone.querySelectorAll('.node-label')) {
    el.setAttribute('fill', color('--ink'));
    el.setAttribute('stroke', color('--paper'));
    el.setAttribute('stroke-width', '3');
    el.setAttribute('paint-order', 'stroke fill');
    el.setAttribute('font-family', "'Shantell Sans','Iansui',sans-serif");
    el.setAttribute('font-size', '12');
  }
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
        canvas.toBlob(blob => { if (!signal.aborted) finish(blob); }, 'image/png');
      } catch { cancel(); }
    };
    image.src = url;
  });
}
