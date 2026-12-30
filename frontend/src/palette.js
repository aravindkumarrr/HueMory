export function mainColors(colors) {
  return [...colors].sort((left, right) => right.share - left.share);
}

function channels(hex) {
  return [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
}

function linear(hex) {
  return channels(hex).map(channel => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
}

export function colorPoint(hex) {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(.4122214708*r + .5363325363*g + .0514459929*b);
  const m = Math.cbrt(.2119034982*r + .6806995451*g + .1073969566*b);
  const s = Math.cbrt(.0883024619*r + .2817188376*g + .6299787005*b);
  return [.2104542553*l + .793617785*m - .0040720468*s,
    1.9779984951*l - 2.428592205*m + .4505937099*s,
    .0259040371*l + .7827717662*m - .808675766*s];
}

function luminance(hex) {
  const [r, g, b] = linear(hex);
  return .2126*r + .7152*g + .0722*b;
}

export function contrast(first, second) {
  const [low, high] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (high + .05) / (low + .05);
}

function mix(hex, target, amount) {
  return '#' + channels(hex).map(channel => Math.round(channel + (target - channel) * amount)
    .toString(16).padStart(2, '0')).join('');
}

export function accentColors(hex, dark) {
  const backgrounds = dark ? ['#191a19', '#232522', '#30332e'] : ['#ffffff', '#f8f6f2', '#eeebe5'];
  const target = dark ? 255 : 0;
  let color = hex;
  for (let step = 1; step <= 100 && backgrounds.some(bg => contrast(color, bg) < 4.5); step++) {
    color = mix(hex, target, step / 100);
  }
  const hover = mix(color, target, .13);
  const foreground = dark ? '#161616' : '#ffffff';
  return { color, hover, foreground };
}
