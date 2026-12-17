import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Min, ValidateIf } from 'class-validator';

export class CreateSepayCheckoutDto {
  @ApiPropertyOptional({
    description: 'Trả tiền cho lịch đặt sân. Không đi cùng ticketId.',
  })
  @ValidateIf((dto: CreateSepayCheckoutDto) => !dto.ticketId)
  @IsString({ message: 'Cần bookingId hoặc ticketId để tạo giao dịch' })
  bookingId?: string;

  @ApiPropertyOptional({
    description: 'Trả tiền cho vé sự kiện. Không đi cùng bookingId.',
  })
  @IsOptional()
  @IsString()
  ticketId?: string;
}

/**
 * Payload SePay POST sang khi có tiền vào tài khoản. Phải khai báo ĐỦ mọi trường SePay gửi,
 * kể cả trường không dùng: ValidationPipe toàn cục bật `forbidNonWhitelisted` nên thiếu một
 * trường là webhook bị trả 400 và không giao dịch nào được ghi nhận.
 */
export class SepayWebhookDto {
  /** Mã giao dịch phía SePay, dùng để bỏ qua webhook gửi lặp. */
  @ApiProperty({ example: 92704 })
  @IsOptional()
  id?: number | string;

  @ApiPropertyOptional({ example: '2023-03-25 14:02:37' })
  @IsOptional()
  transactionDate?: string;

  @ApiPropertyOptional({ example: '0123499999' })
  @IsOptional()
  accountNumber?: string;

  @ApiPropertyOptional({ example: null })
  @IsOptional()
  code?: string | null;

  @ApiPropertyOptional({ example: 19077000 })
  @IsOptional()
  accumulated?: number;

  @ApiPropertyOptional({ example: null })
  @IsOptional()
  subAccount?: string | null;

  @ApiPropertyOptional({ example: 'Vietcombank' })
  @IsOptional()
  @IsString()
  gateway?: string;

  @ApiPropertyOptional({ example: 'TH26081601' })
  @IsOptional()
  @IsString()
  content?: string;

  @ApiPropertyOptional({ example: '' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: 150000 })
  @IsInt({ message: 'transferAmount phải là số nguyên' })
  @Min(0)
  transferAmount: number;

  @ApiPropertyOptional({ example: 'in', description: '"in" là tiền vào' })
  @IsOptional()
  @IsString()
  transferType?: string;

  @ApiPropertyOptional({ example: 'MBVCB.3278907687' })
  @IsOptional()
  @IsString()
  referenceCode?: string;
}
