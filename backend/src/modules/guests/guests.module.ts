import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MeetingGuest } from '../meetings/entities/meeting-guest.entity';
import { User } from '../users/entities/user.entity';
import { GuestContact } from './entities/guest-contact.entity';
import { GuestContactsController } from './guest-contacts.controller';
import { GuestContactsService } from './guest-contacts.service';

/** v1.24 part 3: the guest directory "অতিথি তালিকা" (SPEC.md §6.15). */
@Module({
  imports: [TypeOrmModule.forFeature([GuestContact, MeetingGuest, User])],
  controllers: [GuestContactsController],
  providers: [GuestContactsService],
  exports: [GuestContactsService],
})
export class GuestsModule {}
