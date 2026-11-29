import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  PayloadTooLargeException,
} from '@nestjs/common';
import { lastValueFrom, throwError } from 'rxjs';
import { DecisionUploadErrorsInterceptor } from './decision-upload-errors.interceptor';
import { DECISION_MESSAGES as MSG } from './decisions.messages';

/** v1.22.1: multer's English errors become the minutes messages (one file per request). */
describe('DecisionUploadErrorsInterceptor', () => {
  const run = (err: Error) =>
    lastValueFrom(
      new DecisionUploadErrorsInterceptor().intercept(
        {} as ExecutionContext,
        { handle: () => throwError(() => err) } as CallHandler,
      ),
    );

  it('more than one file in the request → 400 "one file per request"', async () => {
    await expect(
      run(new BadRequestException('Too many files')),
    ).rejects.toThrow(MSG.onePerRequest);
  });

  it('a wrong field name → 400 "choose a file"', async () => {
    await expect(
      run(new BadRequestException('Unexpected field')),
    ).rejects.toThrow(MSG.fileMissing);
  });

  it('a file over the limit → 413 with the size message', async () => {
    await expect(
      run(new PayloadTooLargeException('File too large')),
    ).rejects.toThrow(MSG.tooLarge);
  });
});
