import { Global, Module } from '@nestjs/common';
import { StorageController } from './storage.controller.js';
import { SupabaseStorageService } from './supabase-storage.service.js';

@Global()
@Module({
  controllers: [StorageController],
  providers: [SupabaseStorageService],
  exports: [SupabaseStorageService],
})
export class StorageModule {}
