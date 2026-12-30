const uploadLimit = 12 * 1024 * 1024;
export const entryNotePrompt = "Say it. It doesn't have to sound nice.";

export function localDateInput(value) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export async function preparePhoto(file) {
  let takenAt = null;
  try {
    const { parse } = await import('exifr');
    const data = await parse(file, { reviveValues: false, gps: false });
    const original = data?.DateTimeOriginal || data?.[36867];
    const stamp = original || data?.CreateDate || data?.[36868] || data?.ModifyDate || data?.[306];
    const parts = typeof stamp === 'string' && stamp.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}:\d{2})/);
    if (parts) {
      const offset = original ? data.OffsetTimeOriginal || data[36881] : data.OffsetTimeDigitized || data[36882];
      const zone = typeof offset === 'string' && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : '';
      const date = new Date(`${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}${zone}`);
      if (Number.isFinite(date.getTime())) takenAt = date.toISOString();
    }
  } catch {
    // The file may not have readable capture metadata.
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (file.size <= uploadLimit && image.naturalWidth * image.naturalHeight <= 32_000_000) {
      return { file, takenAt };
    }
    const scale = Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const compressed = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!compressed) throw new Error('The photo could not be resized.');
    return { file: compressed, takenAt };
  } catch {
    throw new Error('Couldn’t read this photo. Try a JPEG, PNG or WebP.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
