import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AdminGuard } from '../auth/admin.guard.js';
import { AuthGuard } from '../auth/auth.guard.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { parseAdminId } from './admin.input.js';
import { ProductImagesService } from './product-images.service.js';
import type { ProductImageUpload } from './product-images.service.js';

function actor(request: AuthenticatedRequest): number {
  if (!request.user) throw new UnauthorizedException('Oturum açman gerekiyor.');
  return request.user.id;
}

@Controller('admin/products')
@UseGuards(AuthGuard, AdminGuard)
export class ProductImagesController {
  constructor(
    @Inject(ProductImagesService) private readonly images: ProductImagesService,
  ) {}

  @Post(':id/image')
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
    }),
  )
  upload(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @UploadedFile() file: ProductImageUpload | undefined,
  ) {
    return this.images.upload(actor(request), parseAdminId(id), file);
  }

  @Delete(':id/image')
  @HttpCode(204)
  async remove(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    await this.images.remove(actor(request), parseAdminId(id));
  }
}

@Controller('media/products')
export class ProductMediaController {
  constructor(
    @Inject(ProductImagesService) private readonly images: ProductImagesService,
  ) {}

  @Get(':filename')
  async image(
    @Param('filename') filename: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const image = await this.images.getImage(filename);
    response.setHeader('Content-Type', 'image/webp');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return image;
  }
}
