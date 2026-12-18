import { ValidationPipe } from '@nestjs/common';

/**
 * Pipe toàn cục, dùng chung cho main.ts và test. `forbidNonWhitelisted` trả 400 cho mọi trường
 * không khai báo trong DTO, nên DTO nhận payload từ bên ngoài (webhook SePay) phải khai đủ trường.
 */
export const validationPipe = new ValidationPipe({
  forbidNonWhitelisted: true,
  transform: true,
  whitelist: true,
});
