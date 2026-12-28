import { Module } from '@nestjs/common';
import { IdempotencyService } from './common/idempotency.service.js';
import { DatabaseModule } from './db/database.module.js';
import { AdminController } from './modules/admin/admin.controller.js';
import { ProfileController } from './modules/auth-profile/profile.controller.js';
import { BillsController } from './modules/bills/bills.controller.js';
import { GroupsController } from './modules/groups/groups.controller.js';
import { HealthController } from './modules/health/health.controller.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { PublicShareController } from './modules/public-share/public-share.controller.js';
import { StorageModule } from './modules/storage/storage.module.js';

@Module({
  imports: [DatabaseModule, StorageModule, NotificationsModule],
  controllers: [
    HealthController,
    AdminController,
    ProfileController,
    GroupsController,
    BillsController,
    PublicShareController,
  ],
  providers: [IdempotencyService],
})
export class AppModule {}
