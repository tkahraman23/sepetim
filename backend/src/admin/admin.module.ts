import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { ProductImagesService } from './product-images.service.js';
import {
  ProductImagesController,
  ProductMediaController,
} from './product-images.controller.js';

@Module({
  imports: [AuthModule, PrismaModule, OrdersModule],
  controllers: [
    AdminController,
    ProductImagesController,
    ProductMediaController,
  ],
  providers: [AdminService, ProductImagesService],
})
export class AdminModule {}
