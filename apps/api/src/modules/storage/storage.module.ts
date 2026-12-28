import { Global, Module } from '@nestjs/common';
import { StorageController } from './storage.controller';
import { SupabaseStorageService } from './supabase-storage.service';

@Global()
@Module({
  controllers: [StorageController],
  providers: [SupabaseStorageService],
  exports: [SupabaseStorageService],
})
export class StorageModule {}
