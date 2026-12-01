import { GoneException } from '@nestjs/common';

/**
 * v1.23 part 1 (SPEC.md §6.14): a meeting file whose bytes the storage cleanup removed. The row
 * stays (soft delete); its download answers 410 Gone with this message. English in
 * message-catalog.ts (FILE_REMOVED_FOR_STORAGE).
 */
export const FILE_REMOVED_MESSAGE = 'জায়গা খালি করতে ফাইলটি মুছে ফেলা হয়েছে।';

/** Throws 410 Gone when the file was removed to free storage. */
export function assertFileStored(file: { deletedAt: Date | null }): void {
  if (file.deletedAt) throw new GoneException(FILE_REMOVED_MESSAGE);
}
