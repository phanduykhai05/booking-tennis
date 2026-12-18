import {
  ArgumentsHost,
  Catch,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

import { Prisma } from '../../generated/prisma/client';

/** Lỗi ràng buộc của DB trả về 409/404/400 có thông điệp, thay vì 500 "Internal server error". */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaErrorFilter extends BaseExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    super.catch(toHttpException(error) ?? error, host);
  }
}

function toHttpException(error: Prisma.PrismaClientKnownRequestError) {
  // Ràng buộc EXCLUDE chống đặt trùng sân (xem migration 20261217000000).
  if (error.message.includes('Booking_no_overlap')) {
    return new ConflictException(
      'Khung giờ này vừa có người đặt, vui lòng chọn khung khác',
    );
  }

  if (error.code === 'P2002') {
    return new ConflictException('Dữ liệu bị trùng với bản ghi đã có');
  }

  // Khoá ngoại trỏ tới bản ghi không tồn tại (cơ sở/sân đã bị xoá hoặc id sai): lỗi dữ liệu gửi lên, không phải lỗi server.
  if (error.code === 'P2003') {
    return new BadRequestException('Dữ liệu tham chiếu không tồn tại');
  }

  if (error.code === 'P2025') {
    return new NotFoundException('Không tìm thấy dữ liệu');
  }

  return null;
}
