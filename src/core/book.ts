import { openCsv } from './csv.ts';
import type { Book } from './grid.ts';
import { openXlsx } from './xlsx.ts';

export function openBook(bytes: Uint8Array, fileName: string): Book {
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf;
  return zip || ole ? openXlsx(bytes) : openCsv(bytes, fileName.replace(/\.[^.]*$/, ''));
}
