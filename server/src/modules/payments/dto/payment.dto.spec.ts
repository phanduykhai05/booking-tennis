import { validationPipe } from '../../../common/validation-pipe';
import { SepayWebhookDto } from './payment.dto';

/** Đúng hình dạng SePay gửi (https://docs.sepay.vn), kể cả các trường ta không dùng. */
const sepayPayload = {
  accountNumber: '0123499999',
  accumulated: 19077000,
  code: null,
  content: 'SPABCDEFGH chuyen tien',
  description: '',
  gateway: 'Vietcombank',
  id: 92704,
  referenceCode: 'MBVCB.3278907687',
  subAccount: null,
  transactionDate: '2023-03-25 14:02:37',
  transferAmount: 150000,
  transferType: 'in',
};

describe('SepayWebhookDto', () => {
  it('nhận payload thật của SePay qua pipe toàn cục', async () => {
    const dto = (await validationPipe.transform(sepayPayload, {
      metatype: SepayWebhookDto,
      type: 'body',
    })) as SepayWebhookDto;

    expect(dto.transferAmount).toBe(150000);
    expect(dto.id).toBe(92704);
  });
});
