import {
    Controller,
    Get,
    Header,
    NotFoundException,
    Param,
    Res,
} from '@nestjs/common';
import { Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Prefer ./public (Docker/local), fall back to dist/public (bundled on build). */
function publicPath(...segments: string[]) {
  const candidates = [
    join(process.cwd(), 'public', ...segments),
    join(__dirname, '..', '..', 'public', ...segments),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

@Controller()
export class PublicWebController {
  @Get()
  @Header('Cache-Control', 'no-store')
  home(@Res() response: Response) {
    return response.sendFile(publicPath('trimshim', 'index.html'));
  }

  @Get('trimshim')
  @Header('Cache-Control', 'no-store')
  trimshimLanding(@Res() response: Response) {
    return response.sendFile(publicPath('trimshim', 'index.html'));
  }

  @Get('trimshim/:fileName')
  @Header('Cache-Control', 'no-store')
  trimshimAsset(@Param('fileName') fileName: string, @Res() response: Response) {
    const safeFileName = /^[A-Za-z0-9_.-]+$/.test(fileName) ? fileName : null;
    if (!safeFileName) {
      throw new NotFoundException('Asset not found.');
    }

    return response.sendFile(publicPath('trimshim', safeFileName));
  }
}

@Controller('admin')
export class AdminWebController {
  @Get()
  @Header('Cache-Control', 'no-store')
  dashboard(@Res() response: Response) {
    return response.sendFile(publicPath('admin', 'index.html'));
  }
}
