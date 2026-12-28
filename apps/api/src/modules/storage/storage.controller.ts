import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { and, eq, isNull } from 'drizzle-orm';
import { AuthUser, CurrentUser, SupabaseJwksGuard } from '../../common/auth.guard.js';
import { DB_TOKEN } from '../../db/client.js';
import type { Database } from '../../db/client.js';
import { bills, groupMembers } from '../../db/schema.js';
import { SupabaseStorageService } from './supabase-storage.service.js';

export class CreateSignedUploadDto {
  @ApiProperty({ enum: ['receipts', 'payment-proofs', 'qris-codes'] })
  @IsIn(['receipts', 'payment-proofs', 'qris-codes'])
  bucket!: 'receipts' | 'payment-proofs' | 'qris-codes';

  @ApiProperty({ enum: ['image/jpeg', 'image/png', 'image/webp'] })
  @IsString()
  mimeType!: string;

  @ApiProperty({ required: false, maximum: 5242880 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5_242_880)
  sizeBytes?: number;

  @ApiProperty({ required: false, description: 'Required for payment-proofs bucket' })
  @IsOptional()
  @IsString()
  billId?: string;
}

@ApiTags('storage')
@ApiBearerAuth()
@UseGuards(SupabaseJwksGuard)
@Controller('storage')
export class StorageController {
  constructor(
    private readonly storage: SupabaseStorageService,
    @Inject(DB_TOKEN) private readonly db: Database,
  ) {}

  @Post('signed-upload-url')
  async createUploadUrl(@CurrentUser() user: AuthUser, @Body() dto: CreateSignedUploadDto) {
    if (dto.bucket === 'payment-proofs') {
      if (!dto.billId) {
        throw new BadRequestException({
          code: 'BILL_ID_REQUIRED',
          message: 'billId wajib diisi untuk bukti bayar.',
        });
      }
      const [memberBill] = await this.db
        .select({ id: bills.id })
        .from(bills)
        .innerJoin(groupMembers, eq(groupMembers.groupId, bills.groupId))
        .where(
          and(
            eq(bills.id, dto.billId),
            eq(groupMembers.userId, user.id),
            isNull(groupMembers.leftAt),
            isNull(bills.deletedAt),
          ),
        )
        .limit(1);

      if (!memberBill) {
        throw new ForbiddenException({
          code: 'BILL_ACCESS_DENIED',
          message: 'Anda tidak memiliki akses ke bill ini.',
        });
      }
      return this.storage.createSignedUploadUrl(
        'payment-proofs',
        `bills/${dto.billId}`,
        dto.mimeType,
        dto.sizeBytes,
      );
    }

    return this.storage.createSignedUploadUrl(
      dto.bucket,
      `users/${user.id}`,
      dto.mimeType,
      dto.sizeBytes,
    );
  }
}
