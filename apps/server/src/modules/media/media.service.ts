import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as mime from 'mime-types';
import { Attachment } from '../../database/entities';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIME = [/^image\//, /^video\//, /^audio\//, /^application\/pdf$/, /^text\/plain$/, /^application\/zip$/,
  /^application\/(msword|vnd\.openxmlformats-officedocument\..+|vnd\.ms-excel|vnd\.ms-powerpoint)$/];

export function attachmentTypeOf(mimeType: string): Attachment['type'] {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'file';
}

/** Local-disk storage. Swap for S3 by re-implementing save/read. spec: FR-2.6, FR-2.7 */
@Injectable()
export class MediaService {
  private readonly log = new Logger(MediaService.name);
  readonly root: string;
  constructor(config: ConfigService) {
    this.root = path.resolve(config.get<string>('storageDir') ?? './storage');
  }

  isAllowed(mimeType: string) {
    return ALLOWED_MIME.some((r) => r.test(mimeType));
  }

  async save(buffer: Buffer, mimeType: string, originalName?: string): Promise<Attachment> {
    const now = new Date();
    const ext = (originalName && path.extname(originalName)) || (mime.extension(mimeType) ? '.' + mime.extension(mimeType) : '');
    const rel = path.posix.join(String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), randomUUID() + ext.toLowerCase());
    const abs = path.join(this.root, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, buffer);
    return { type: attachmentTypeOf(mimeType), url: `/api/media/${rel}`, mime: mimeType, name: originalName ?? path.basename(rel), size: buffer.length };
  }

  /** Download a Meta CDN url (expires) into our storage. Falls back to the remote url on failure. */
  async ingestRemote(url: string, type: Attachment['type'], name?: string): Promise<Attachment> {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const ct = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0];
      const fileName = name ?? decodeURIComponent(new URL(url).pathname.split('/').pop() ?? 'file');
      const att = await this.save(buf, ct, fileName);
      return { ...att, type };
    } catch (e) {
      this.log.warn(`ingest failed for ${url}: ${e.message}`);
      return { type, url, name };
    }
  }

  resolve(rel: string): string {
    const abs = path.resolve(this.root, rel);
    if (!abs.startsWith(this.root + path.sep)) throw new BadRequestException('Bad path');
    return abs;
  }

  /** Best-effort delete of a stored file (e.g. a replaced profile picture). */
  async remove(url: string | null | undefined) {
    if (!url?.startsWith('/api/media/')) return;
    await fs.unlink(this.resolve(url.replace(/^\/api\/media\//, ''))).catch(() => undefined);
  }

  async read(url: string): Promise<Buffer> {
    return fs.readFile(this.resolve(url.replace(/^\/api\/media\//, '')));
  }
}
