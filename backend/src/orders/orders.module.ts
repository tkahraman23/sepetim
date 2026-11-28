import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { PaymentsService } from './payments.service.js';
import { IyzicoClient } from './iyzico.client.js';
import { IyzicoCheckoutService } from './iyzico-checkout.service.js';
import {
  IyzicoController,
  IyzicoCallbackController,
} from './iyzico.controller.js';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [OrdersController, IyzicoController, IyzicoCallbackController],
  exports: [IyzicoCheckoutService],
  providers: [
    OrdersService,
    PaymentsService,
    IyzicoClient,
    IyzicoCheckoutService,
  ],
})
export class OrdersModule {}
