import { colorPoint, mainColors } from './palette.js';

export const wheelSize = 440;
const center = wheelSize / 2;
export const wheelRadius = 174;
const turn = 2 * Math.PI;
export const sectors = ['Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Blue', 'Purple', 'Pink'];
const sector = turn / sectors.length;
const hueStops = [25, 55, 95, 142, 205, 258, 300, 345, 385];

export function polar(angle, distance) {
  return [center + Math.cos(angle) * distance, center - Math.sin(angle) * distance];
}

export function sectorAngle(index) {
  return index * sector;
}

function wheelAngle(a, b) {
  const degrees = Math.atan2(b, a) * 180 / Math.PI;
  const hue = ((degrees - hueStops[0] + 360) % 360) + hueStops[0];
  const stop = hueStops.findIndex(value => value > hue) - 1;
  return sectorAngle(stop + (hue - hueStops[stop]) / (hueStops[stop + 1] - hueStops[stop]));
}

function clearance(nearby, position, step) {
  if (!nearby.length) return step;
  return Math.min(step, ...nearby.map(node => Math.hypot(node.x - position[0], node.y - position[1])));
}

export function chartNodes(photos) {
  const count = photos.length;
  const dotSize = Math.max(8, Math.min(22, 28 - 3 * Math.log2(count + 1)));
  const spacing = dotSize + Math.max(3, 20 / Math.sqrt(count + 1));
  const chromaScale = count <= 20 ? .2 + .003 * count : .26;
  const arranged = photos.map(photo => {
    const swatches = mainColors(photo.colors).map(color => ({ ...color, lab: colorPoint(color.hex) }));
    const [, a, b] = swatches[0].lab;
    return { photo, swatches, chroma: Math.hypot(a, b), angle: wheelAngle(a, b) };
  }).sort((a, b) => a.chroma - b.chroma);
  const grid = new Map();
  const nodes = new Map();

  for (const item of arranged) {
    const { chroma, angle } = item;
    const neutral = chroma < .023;
    const ratio = Math.min(chroma / chromaScale, 1);
    const distance = Math.min(wheelRadius - dotSize, wheelRadius * (neutral ? ratio : ratio ** .73));
    const [x, y] = polar(angle, distance);
    let position = [x, y];
    let best = -1;
    // Keep similar colors close to their hue and vividness while leaving space for their rings.
    const attempts = count <= 30 ? 125 : 480;
    for (let step = 0; step < attempts && best < spacing; step++) {
      const drift = spacing * .32 * Math.sqrt(step);
      const offset = step * 2.39996;
      const test = [x + Math.cos(offset) * drift, y + Math.sin(offset) * drift];
      const dx = test[0] - center;
      const dy = center - test[1];
      const radial = Math.hypot(dx, dy);
      if (step && (radial > wheelRadius - dotSize / 2 || (neutral && radial > Math.min(88, 18 + spacing * Math.sqrt(count) / 2)))) continue;
      if (step && !neutral) {
        const deviation = Math.atan2(dy * Math.cos(angle) - dx * Math.sin(angle), dx * Math.cos(angle) + dy * Math.sin(angle));
        if (Math.abs(deviation) > sector * .54 || Math.abs(radial - distance) > 46) continue;
      }
      const col = Math.floor(test[0] / spacing);
      const row = Math.floor(test[1] / spacing);
      const neighbors = [];
      for (let i = col - 1; i <= col + 1; i++) {
        for (let j = row - 1; j <= row + 1; j++) neighbors.push(...(grid.get(i + ':' + j) || []));
      }
      const available = clearance(neighbors, test, spacing);
      if (available > best) {
        best = available;
        position = test;
      }
    }
    const node = { ...item, dotSize, x: position[0], y: position[1] };
    const cell = Math.floor(node.x / spacing) + ':' + Math.floor(node.y / spacing);
    if (!grid.has(cell)) grid.set(cell, []);
    grid.get(cell).push(node);
    nodes.set(item.photo.id, node);
  }

  return photos.map(photo => nodes.get(photo.id));
}
