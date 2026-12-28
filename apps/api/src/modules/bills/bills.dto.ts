import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

const MINOR_STR_REGEX = /^\d+$/;
export const BILL_CATEGORIES = ['makan', 'transport', 'akomodasi', 'belanja', 'lainnya'] as const;
export type BillCategory = (typeof BILL_CATEGORIES)[number];

export class BillItemDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({ example: 'Pizza Margherita' })
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(999)
  quantity!: number;

  @ApiProperty({ example: '120000' })
  @IsString()
  @Matches(MINOR_STR_REGEX)
  unitPriceMinor!: string;

  @ApiProperty({ example: '120000' })
  @IsString()
  @Matches(MINOR_STR_REGEX)
  totalPriceMinor!: string;

  @ApiProperty({ enum: ['shared', 'per_unit'] })
  @IsIn(['shared', 'per_unit'])
  claimMode!: 'shared' | 'per_unit';

  @ApiProperty({ required: false, type: () => [ItemAssignmentDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ItemAssignmentDto)
  assignments?: ItemAssignmentDto[];
}

export class ItemAssignmentDto {
  @ApiProperty()
  @IsString()
  groupMemberId!: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(999)
  sharesCount!: number;
}

export class ExactShareDto {
  @ApiProperty()
  @IsString()
  groupMemberId!: string;

  @ApiProperty({ example: '50000' })
  @IsString()
  @Matches(MINOR_STR_REGEX)
  amountMinor!: string;
}

export class PercentageShareDto {
  @ApiProperty()
  @IsString()
  groupMemberId!: string;

  @ApiProperty({ example: 5000, description: 'Basis points (10000 = 100%)' })
  @IsInt()
  @Min(0)
  @Max(10000)
  bps!: number;
}

export class CreateBillDto {
  @ApiProperty()
  @IsString()
  groupId!: string;

  @ApiProperty()
  @IsString()
  payerMemberId!: string;

  @ApiProperty({ example: 'Makan Siang Sate' })
  @IsString()
  @Length(1, 120)
  title!: string;

  @ApiProperty({ example: '2026-12-28' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  billDate!: string;

  @ApiProperty({ required: false, enum: BILL_CATEGORIES })
  @IsOptional()
  @IsIn(BILL_CATEGORIES)
  category?: BillCategory;

  @ApiProperty({ required: false, maxLength: 300 })
  @IsOptional()
  @IsString()
  @Length(0, 300)
  note?: string;

  @ApiProperty({ enum: ['equal', 'exact', 'percentage', 'itemized'] })
  @IsIn(['equal', 'exact', 'percentage', 'itemized'])
  splitMode!: 'equal' | 'exact' | 'percentage' | 'itemized';

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  participantMemberIds!: string[];

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  allowSelfClaim?: boolean;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  allowGuestJoin?: boolean;

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  publishImmediately?: boolean;

  @ApiProperty({ required: false, example: '100000' })
  @IsOptional()
  @IsString()
  @Matches(MINOR_STR_REGEX)
  subtotalMinor?: string;

  @ApiProperty({ required: false, example: '0' })
  @IsOptional()
  @IsString()
  @Matches(MINOR_STR_REGEX)
  discountMinor?: string;

  @ApiProperty({ required: false, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  discountBps?: number;

  @ApiProperty({ required: false, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  serviceBps?: number;

  @ApiProperty({ required: false, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  taxBps?: number;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  taxIncludesService?: boolean;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  discountBeforeTax?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  receiptStoragePath?: string;

  @ApiProperty({ required: false, type: () => [BillItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => BillItemDto)
  items?: BillItemDto[];

  @ApiProperty({ required: false, type: () => [ExactShareDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ExactShareDto)
  exactShares?: ExactShareDto[];

  @ApiProperty({ required: false, type: () => [PercentageShareDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PercentageShareDto)
  percentageShares?: PercentageShareDto[];
}

export class LockClaimsDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiProperty({ required: false, enum: ['split_even', 'assign_payer'] })
  @IsOptional()
  @IsIn(['split_even', 'assign_payer'])
  unclaimedResolution?: 'split_even' | 'assign_payer';
}

export class ReopenClaimingDto {
  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class RejectPaymentDto {
  @ApiProperty({ example: 'Nominal kurang Rp5.000' })
  @IsString()
  @Length(3, 240)
  reason!: string;
}

export class RotateShareLinkDto {
  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  allowGuestClaimItems?: boolean;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  allowGuestClaimPayment?: boolean;
}

export class UpdateBillDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  title?: string;

  @ApiProperty({ required: false, example: '2026-12-28' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  billDate?: string;

  @ApiProperty({ required: false, enum: BILL_CATEGORIES, nullable: true })
  @IsOptional()
  @IsIn(BILL_CATEGORIES)
  category?: BillCategory | null;

  @ApiProperty({ required: false, maxLength: 300, nullable: true })
  @IsOptional()
  @IsString()
  @Length(0, 300)
  note?: string | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @Matches(MINOR_STR_REGEX)
  discountMinor?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  serviceBps?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  taxBps?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  taxIncludesService?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  discountBeforeTax?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  receiptStoragePath?: string;
}
