export interface CompressedImage {
  file: File;
  previewUrl: string;
  width: number;
  height: number;
  sizeKB: number;
}

const MAX_DIMENSION = 1024;
const MAX_SIZE_BYTES = 5 * 1024 * 1024;

/**
 * 前端图片压缩：限制单张 ≤ 5MB，并自动等比缩放至最大边 1024px，
 * 既不损失 3D 重建精度，又能大幅加快手机端上传速度。
 */
export async function compressImageFor3D(rawFile: File): Promise<CompressedImage> {
  if (rawFile.size > MAX_SIZE_BYTES) {
    throw new Error('单张图片不能超过 5MB，请换一张小一点的图片');
  }

  const bitmapUrl = URL.createObjectURL(rawFile);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片读取失败，请确认是有效的图片文件'));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持 Canvas 压缩');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('图片压缩失败'))),
        'image/jpeg',
        0.88
      );
    });

    const compressedFile = new File(
      [blob],
      rawFile.name.replace(/\.[^.]+$/, '') + '.jpg',
      { type: 'image/jpeg' }
    );

    return {
      file: compressedFile,
      previewUrl: URL.createObjectURL(compressedFile),
      width: targetW,
      height: targetH,
      sizeKB: Math.max(1, Math.round(compressedFile.size / 1024)),
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

/**
 * 方便小白一键体验：在前端直接绘制一张带视角标识的测试图
 */
export async function createSampleViewImage(
  viewKey: 'front' | 'left' | 'back',
  label: string,
  accentColor: string
): Promise<CompressedImage> {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // 干净浅灰背景（模拟无杂乱阴影的棚拍底图）
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, 512, 512);

  // 画一个简化的菱形晶体剪影，不同视角宽度略有区别
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  const halfW = viewKey === 'left' ? 95 : 135;
  ctx.moveTo(256, 75);
  ctx.lineTo(256 + halfW, 256);
  ctx.lineTo(256, 437);
  ctx.lineTo(256 - halfW, 256);
  ctx.closePath();
  ctx.fill();

  // 中心高光棱线
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(256, 75);
  ctx.lineTo(256, 437);
  ctx.stroke();

  // 底部视角标识文字
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, 256, 488);

  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((b) => resolve(b!), 'image/png')
  );
  const file = new File([blob], `sample_${viewKey}.png`, { type: 'image/png' });

  return {
    file,
    previewUrl: URL.createObjectURL(file),
    width: 512,
    height: 512,
    sizeKB: Math.max(1, Math.round(file.size / 1024)),
  };
}
