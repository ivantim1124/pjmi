// Inspect the encoded dimensions before allocating a decoded bitmap.
export function dimensions(buffer, type) {
  const v = new DataView(buffer);
  const byte = i => v.getUint8(i);
  const word = i => v.getUint16(i);
  const tag = i => v.getUint32(i);
  const little24 = i => v.getUint16(i,true) + byte(i+2)*65536;
  if (type === 'image/png' && tag(0) === 0x89504e47 && tag(12) === 0x49484452)
    return [tag(16),tag(20)];
  if (type === 'image/webp' && tag(0) === 0x52494646 && tag(8) === 0x57454250) {
    switch (tag(12)) {
      case 0x56503858: return [1+little24(24),1+little24(27)]; // VP8X
      case 0x5650384c: { // VP8L
        const bits=v.getUint32(21,true);
        return [1+(bits&16383),1+((bits>>>14)&16383)];
      }
      case 0x56503820: return [v.getUint16(26,true)&16383,v.getUint16(28,true)&16383];
    }
  }
  if (type === 'image/jpeg' && word(0) === 0xffd8) {
    let i=2;
    while (i<v.byteLength && byte(i)===255) {
      while (byte(i)===255) i++;
      const marker=byte(i++);
      if (marker===0xda || marker===0xd9) break;
      if (marker===1 || (marker>=0xd0 && marker<=0xd7)) continue;
      const length=word(i);
      if (length<2 || i+length>v.byteLength) break;
      if (marker>=0xc0 && marker<=0xcf && ![0xc4,0xc8,0xcc].includes(marker))
        return [word(i+5),word(i+3)];
      i+=length;
    }
  }
  throw new Error('Invalid image header');
}

// Ask the decoder for a smaller bitmap before allocating any canvas.
// Specifying only one dimension keeps the other proportional on rotated photos.
export async function traceBitmap(file) {
  const [width,height]=dimensions(await file.slice(0,2*1024*1024).arrayBuffer(),file.type);
  if(!width || !height) throw new Error('Invalid dimensions');
  if(width*height>64_000_000) throw new RangeError('Pixel limit');
  const resized=Math.max(width,height)>768;
  if(typeof createImageBitmap==='function') {
    try {
      const resize=width>=height ? {resizeWidth:768} : {resizeHeight:768};
      const bitmap=resized ? await createImageBitmap(file,{...resize,resizeQuality:'high'})
        : await createImageBitmap(file);
      if(bitmap.width && bitmap.height) return {bitmap,resized};
      bitmap.close?.();
    } catch { /* WebKit may reject bitmap resize options for a supported file. */ }
  }
  // Fall back to the native image decoder. The caller still draws only
  // into a proportional canvas of at most 768 pixels on the long side.
  const url=URL.createObjectURL(file);
  try {
    const bitmap=new Image();
    bitmap.src=url;
    await bitmap.decode();
    return {bitmap,resized};
  } finally { URL.revokeObjectURL(url); }
}
