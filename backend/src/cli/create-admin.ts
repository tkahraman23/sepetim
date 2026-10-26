import { readFileSync } from 'node:fs';
import { HttpException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module.js';
import { parseRegistration } from '../auth/auth.input.js';
import { AuthService } from '../auth/auth.service.js';

async function main(): Promise<void> {
  const [name, email, password] = readFileSync(0, 'utf8').split('\0');
  const input = parseRegistration({ name, email, password });
  const app = await NestFactory.createApplicationContext(AuthModule, {
    logger: false,
  });
  try {
    const user = await app.get(AuthService).createAdmin(input);
    console.log(`Yönetici hesabı oluşturuldu: ${user.email}`);
  } finally {
    await app.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof HttpException
      ? error.message
      : 'Yönetici hesabı oluşturulamadı. Veritabanı bağlantısını kontrol et.',
  );
  process.exitCode = 1;
}
