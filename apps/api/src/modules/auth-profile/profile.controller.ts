import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';
import { and, eq } from 'drizzle-orm';
import { AuthUser, CurrentUser, SupabaseJwksGuard } from '../../common/auth.guard.js';
import { normalizeDisplayName } from '../../common/crypto.js';
import { DB_TOKEN } from '../../db/client.js';
import type { Database } from '../../db/client.js';
import { deviceTokens, paymentMethods, profiles } from '../../db/schema.js';
import { SupabaseStorageService } from '../storage/supabase-storage.service.js';

export class RegisterDeviceTokenDto {
  @ApiProperty({ description: 'FCM or Web Push registration token' })
  @IsString()
  @Length(16, 4096)
  token!: string;

  @ApiProperty({ enum: ['android', 'web', 'ios_web'] })
  @IsIn(['android', 'web', 'ios_web'])
  platform!: 'android' | 'web' | 'ios_web';

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(1, 80)
  deviceLabel?: string;
}

export class UnregisterDeviceTokenDto {
  @ApiProperty()
  @IsString()
  @Length(16, 4096)
  token!: string;
}

export class UpdateProfileDto {
  @ApiProperty({ minLength: 2, maxLength: 60 })
  @IsString()
  @Length(2, 60)
  displayName!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  avatarUrl?: string;
}

export class CreatePaymentMethodDto {
  @ApiProperty({ enum: ['bank', 'ewallet', 'qris'] })
  @IsIn(['bank', 'ewallet', 'qris'])
  type!: 'bank' | 'ewallet' | 'qris';

  @ApiProperty({ example: 'BCA' })
  @IsString()
  @Length(1, 60)
  providerName!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(1, 50)
  accountNumber?: string;

  @ApiProperty()
  @IsString()
  @Length(1, 80)
  accountHolder!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  qrisStoragePath?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

@ApiTags('profile')
@ApiBearerAuth()
@UseGuards(SupabaseJwksGuard)
@Controller('me')
export class ProfileController {
  constructor(
    @Inject(DB_TOKEN) private readonly db: Database,
    private readonly storage: SupabaseStorageService,
  ) {}

  private async ensureProfile(user: AuthUser) {
    const [existing] = await this.db
      .select()
      .from(profiles)
      .where(eq(profiles.id, user.id))
      .limit(1);

    if (existing) {
      if (!existing.avatarUrl && user.avatarUrl) {
        const [patched] = await this.db
          .update(profiles)
          .set({ avatarUrl: user.avatarUrl })
          .where(eq(profiles.id, user.id))
          .returning();
        return patched ?? existing;
      }
      return existing;
    }

    const fallbackName = normalizeDisplayName(
      user.displayName ?? user.email?.split('@')[0] ?? 'Pengguna',
    ).slice(0, 60);

    const [created] = await this.db
      .insert(profiles)
      .values({
        id: user.id,
        displayName: fallbackName.length >= 2 ? fallbackName : 'Pengguna',
        email: user.email ?? null,
        avatarUrl: user.avatarUrl ?? null,
      })
      .onConflictDoNothing()
      .returning();

    if (created) return created;

    const [retry] = await this.db
      .select()
      .from(profiles)
      .where(eq(profiles.id, user.id))
      .limit(1);
    return retry;
  }

  @Get()
  async getMe(@CurrentUser() user: AuthUser) {
    const [profile, methods] = await Promise.all([
      this.ensureProfile(user),
      this.db.select().from(paymentMethods).where(eq(paymentMethods.userId, user.id)),
    ]);

    const qrisPaths = methods
      .map((m) => m.qrisStoragePath)
      .filter((p): p is string => Boolean(p));
    const qrisUrlMap = await this.storage.createSignedReadUrls('qris-codes', qrisPaths);

    const methodsWithUrls = methods.map((m) => ({
      ...m,
      qrisUrl: m.qrisStoragePath ? (qrisUrlMap.get(m.qrisStoragePath) ?? null) : null,
    }));

    return { profile, paymentMethods: methodsWithUrls };
  }

  @Patch()
  async updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    await this.ensureProfile(user);
    const [updated] = await this.db
      .update(profiles)
      .set({
        displayName: normalizeDisplayName(dto.displayName),
        ...(dto.avatarUrl !== undefined ? { avatarUrl: dto.avatarUrl } : {}),
      })
      .where(eq(profiles.id, user.id))
      .returning();
    return updated;
  }

  @Delete()
  async deleteMe(@CurrentUser() user: AuthUser) {
    const methods = await this.db
      .select({ qrisStoragePath: paymentMethods.qrisStoragePath })
      .from(paymentMethods)
      .where(eq(paymentMethods.userId, user.id));

    const qrisPaths = methods
      .map((m) => m.qrisStoragePath)
      .filter((p): p is string => Boolean(p));

    if (qrisPaths.length > 0) {
      await this.storage.removeObjects('qris-codes', qrisPaths);
    }

    await this.db.delete(paymentMethods).where(eq(paymentMethods.userId, user.id));
    await this.db
      .update(profiles)
      .set({
        displayName: 'Akun Dihapus',
        email: null,
        avatarUrl: null,
        deletedAt: new Date(),
      })
      .where(eq(profiles.id, user.id));

    return { ok: true };
  }

  @Post('payment-methods')
  async addPaymentMethod(@CurrentUser() user: AuthUser, @Body() dto: CreatePaymentMethodDto) {
    await this.ensureProfile(user);
    if (dto.qrisStoragePath) {
      this.storage.assertOwnedPath('qris-codes', dto.qrisStoragePath, `users/${user.id}`);
    }
    if (dto.isDefault) {
      await this.db
        .update(paymentMethods)
        .set({ isDefault: false })
        .where(eq(paymentMethods.userId, user.id));
    }
    const [created] = await this.db
      .insert(paymentMethods)
      .values({
        userId: user.id,
        type: dto.type,
        providerName: dto.providerName.trim(),
        accountNumber: dto.accountNumber?.trim() ?? null,
        accountHolder: dto.accountHolder.trim(),
        qrisStoragePath: dto.qrisStoragePath ?? null,
        isDefault: Boolean(dto.isDefault),
      })
      .returning();
    return created;
  }

  @Delete('payment-methods/:id')
  async removePaymentMethod(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const [deleted] = await this.db
      .delete(paymentMethods)
      .where(and(eq(paymentMethods.id, id), eq(paymentMethods.userId, user.id)))
      .returning();
    if (!deleted) {
      throw new NotFoundException({
        code: 'PAYMENT_METHOD_NOT_FOUND',
        message: 'Metode pembayaran tidak ditemukan.',
      });
    }
    if (deleted.qrisStoragePath) {
      await this.storage.removeObjects('qris-codes', [deleted.qrisStoragePath]);
    }
    return { ok: true };
  }

  @Post('device-tokens')
  async registerDeviceToken(
    @CurrentUser() user: AuthUser,
    @Body() dto: RegisterDeviceTokenDto,
  ) {
    await this.ensureProfile(user);
    const trimmed = dto.token.trim();
    const now = new Date();
    await this.db
      .insert(deviceTokens)
      .values({
        userId: user.id,
        token: trimmed,
        platform: dto.platform,
        deviceLabel: dto.deviceLabel?.trim() ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: deviceTokens.token,
        set: {
          userId: user.id,
          platform: dto.platform,
          deviceLabel: dto.deviceLabel?.trim() ?? null,
          updatedAt: now,
        },
      });
    return { ok: true };
  }

  @Post('device-tokens/unregister')
  async unregisterDeviceToken(
    @CurrentUser() user: AuthUser,
    @Body() dto: UnregisterDeviceTokenDto,
  ) {
    await this.db
      .delete(deviceTokens)
      .where(and(eq(deviceTokens.token, dto.token.trim()), eq(deviceTokens.userId, user.id)));
    return { ok: true };
  }
}
