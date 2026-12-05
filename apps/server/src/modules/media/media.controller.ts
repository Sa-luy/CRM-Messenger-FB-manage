import { Controller, Get, NotFoundException, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { existsSync } from 'fs';
import { MediaService } from './media.service';

@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** Auth via global guard (Bearer or ?t=). spec: design §6 */
  @Get('*path')
  serve(@Req() req: Request, @Res() res: Response) {
    const rel = decodeURIComponent(req.path.replace(/^\/api\/media\//, ''));
    const abs = this.media.resolve(rel);
    if (!existsSync(abs)) throw new NotFoundException();
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(abs);
  }
}
