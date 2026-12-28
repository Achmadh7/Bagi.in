import { Module } from '@nestjs/common';
import { IdempotencyService } from './common/idempotency.service';
import { DatabaseModule } from './db/database.module';
import { ProfileController } from './modules/auth-profile/profile.controller';
import { BillsController } from './modules/bills/bills.controller';
import { GroupsController } from './modules/groups/groups.controller';
import { HealthController } from './modules/health/health.controller';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PublicShareController } from './modules/public-share/public-share.controller';
import { StorageModule } from './modules/storage/storage.module';

@Module({
  imports: [DatabaseModule, StorageModule, NotificationsModule],
  controllers: [
    HealthController,
    ProfileController,
    GroupsController,
    BillsController,
    PublicShareController,
  ],
  providers: [IdempotencyService],
})
export class AppModule {}
