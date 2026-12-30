import { api } from './api';

function nameFor(photo, color) {
  return photo.color_names?.[color.hex] || 'color';
}

function filename(photo) {
  return photo.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'huemory-palette';
}

function download(blob, name) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function tokens(photo) {
  const used = new Set();
  return photo.colors.map((color, index) => {
    const base = nameFor(photo, color).replaceAll(' ', '-');
    let key = used.has(base) ? base + '-' + (index + 1) : base;
    while (used.has(key)) key += '-swatch';
    used.add(key);
    return [key, color.hex];
  });
}

export async function exportPalette(photo, format) {
  const base = filename(photo);
  if (format === 'css') {
    const content = ':root {\n' + tokens(photo).map(([key, value]) => `  --${key}: ${value};`).join('\n') + '\n}\n';
    download(new Blob([content], { type: 'text/css' }), base + '.css');
    return;
  }
  if (format === 'figma') {
    const colors = Object.fromEntries(tokens(photo).map(([key, hex]) => [key, {
      $type: 'color',
      $value: { colorSpace: 'srgb', components: [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255), alpha: 1 },
    }]));
    download(new Blob([JSON.stringify({ palette: colors }, null, 2)], { type: 'application/json' }), base + '.tokens.json');
    return;
  }
  let img;
  if (photo.image_url) {
    img = new Image();
    const photoBlob = await api(photo.image_url.slice('/api'.length));
    const imageUrl = URL.createObjectURL(photoBlob);
    try {
      img.src = imageUrl;
      await img.decode();
    } finally {
      URL.revokeObjectURL(imageUrl);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 980;
  const context = canvas.getContext('2d');
  context.fillStyle = '#f8f6f2';
  context.fillRect(0, 0, 1200, 980);
  context.fillStyle = '#1c1c1c';
  context.font = '48px Georgia';
  const title = Array.from(photo.title);
  while (context.measureText(title.join('') + '…').width > 1080) title.pop();
  context.fillText(title.join('') + (title.length < Array.from(photo.title).length ? '…' : ''), 60, 100);
  if (img) {
    const scale = Math.min(1080 / img.width, 600 / img.height);
    const width = img.width * scale;
    const height = img.height * scale;
    context.drawImage(img, (1200 - width) / 2, 140 + (600 - height) / 2, width, height);
  } else {
    let x = 60;
    for (const color of photo.colors) {
      const width = 1080 * color.share;
      context.fillStyle = color.hex;
      context.fillRect(x, 140, width, 600);
      x += width;
    }
  }
  const cellWidth = 1080 / photo.colors.length;
  for (const [index, color] of photo.colors.entries()) {
    const x = 60 + index * cellWidth;
    context.fillStyle = color.hex;
    context.fillRect(x, 766, cellWidth - 6, 82);
    context.fillStyle = '#1c1c1c';
    context.font = '20px sans-serif';
    context.fillText(nameFor(photo, color), x, 880, cellWidth - 6);
    context.font = '18px monospace';
    context.fillText(color.hex, x, 907);
  }
  context.font = '22px Georgia';
  context.fillText('HueMory', 60, 950);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The palette image could not be created.');
  download(blob, base + '.png');
}
