// Mã hoá hồ sơ và mã truy cập Discord: lộ kho dữ liệu mà không có DATA_KEY thì không dùng được.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const LOGIN_MS = 30 * 24 * 3_600_000;
export const hash = (token) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

export function sealer(dataKey) {
  const key = Buffer.from(dataKey ?? '', 'hex');
  if (key.length !== 32) throw new Error('DATA_KEY phải là 64 ký tự hex.');
  return {
    // Gắn ID người dùng vào bản mã, để không thể tráo dữ liệu giữa hai người.
    seal(id, data) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(id));
      const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]);
    },
    unseal(id, blob) {
      try {
        const b = Buffer.from(blob);
        const decipher = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)).setAAD(Buffer.from(id)).setAuthTag(b.subarray(12, 28));
        return JSON.parse(Buffer.concat([decipher.update(b.subarray(28)), decipher.final()]));
      } catch {
        console.error('Không giải mã được dữ liệu của một người dùng. DATA_KEY đã bị đổi? Người dùng đó sẽ phải đăng nhập lại.');
        return null;
      }
    },
  };
}
