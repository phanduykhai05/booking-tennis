import { randomInt } from 'node:crypto';

/** Không có ký tự dễ đọc nhầm (0/O, 1/I) vì người dùng có thể gõ tay mã này. */
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const randomCode = (length: number) =>
  Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join('');
