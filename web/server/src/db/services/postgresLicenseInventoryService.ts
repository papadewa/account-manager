import { PostgresDatabase } from "../postgres.js";
import { v4 as uuidv4 } from "uuid";
import { PostgresAuditRepository } from "../repositories/auditRepository.js";
import { PostgresLicenseRepository } from "../repositories/licenseRepository.js";
import { PostgresPlanRepository } from "../repositories/planRepository.js";
import {
  PostgresLicenseAllocationRepository,
  PostgresLicenseBatchRepository,
  PostgresSalesChannelRepository,
  SalesChannelStatus,
} from "../repositories/licenseInventoryRepository.js";
import { AppError } from "../../middleware/errorHandler.js";
import { parseActivationLimit } from "../../services/licensePolicy.js";
import { findProduct, PUBLIC_PRO_DEVICE_LIMIT } from "../../config/productCatalog.js";
import { parseBatchQuantity, resolveInventoryProduct, InventoryProduct } from "../../services/licenseInventoryService.js";

interface InventoryServiceHooks {
  generateRawKey?: () => string;
  beforeLicenseCreate?: (index: number) => void;
  maxKeyAttempts?: number;
}

export class PostgresLicenseInventoryService {
  readonly channels: PostgresSalesChannelRepository;
  readonly batches: PostgresLicenseBatchRepository;
  readonly allocations: PostgresLicenseAllocationRepository;

  constructor(
    private postgres: PostgresDatabase,
    private licenseRepo: PostgresLicenseRepository,
    private planRepo: PostgresPlanRepository,
    private auditRepo: PostgresAuditRepository,
    private hooks: InventoryServiceHooks = {}
  ) {
    this.channels = new PostgresSalesChannelRepository(postgres);
    this.batches = new PostgresLicenseBatchRepository(postgres);
    this.allocations = new PostgresLicenseAllocationRepository(postgres);
  }

  async generateBatch(input: {
    adminUserId: string;
    product: unknown;
    quantity: unknown;
    activationLimit: unknown;
    salesChannelCode?: unknown;
  }) {
    const variant = resolveInventoryProduct(input.product);
    const quantity = parseBatchQuantity(input.quantity);
    const channelCode = String(input.salesChannelCode || "TOKOTELEGRAM").trim().toUpperCase();
    const activationLimit = parseActivationLimit(input.activationLimit, channelCode === "TOKOTELEGRAM" ? PUBLIC_PRO_DEVICE_LIMIT : 1);
    const plan = await this.planRepo.findByCode("PRO");
    if (!plan) throw new AppError(404, "PLAN_NOT_FOUND", "PRO plan not found.");
    const channel = await this.channels.findByCode(channelCode);
    if (!channel) throw new AppError(404, "SALES_CHANNEL_NOT_FOUND", "Sales channel not found.");
    if (channel.status !== "ACTIVE") {
      throw new AppError(409, "SALES_CHANNEL_DISABLED", "Disabled sales channels cannot receive new license batches.");
    }

    return await this.postgres.transaction(async (tx) => {
      const now = Date.now();
      const batchId = `batch_${uuidv4().replace(/-/g, "").slice(0, 20)}`;
      await this.batches.create({
        id: batchId,
        plan_id: plan.id,
        license_type: variant.licenseType,
        billing_cycle: variant.billingCycle,
        quantity,
        activation_limit: activationLimit,
        sales_channel_id: channel.id,
        created_by_admin_user_id: input.adminUserId,
        created_at: now,
        completed_at: null,
      }, tx);

      const seen = new Set<string>();
      const keys: { license_id: string; key_prefix: string; raw_key: string }[] = [];
      const maxAttempts = this.hooks.maxKeyAttempts ?? 8;

      for (let index = 0; index < quantity; index += 1) {
        let rawKey: string | null = null;
        let keyHash: string | null = null;

        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          const candidate = this.hooks.generateRawKey?.() ?? PostgresLicenseRepository.generateRawKey("PRO");
          const candidateHash = PostgresLicenseRepository.hashKey(candidate);
          if (!seen.has(candidateHash) && !(await this.licenseRepo.findByKeyHash(candidateHash, tx))) {
            seen.add(candidateHash);
            rawKey = candidate;
            keyHash = candidateHash;
            break;
          }
        }

        if (!rawKey || !keyHash) {
          throw new AppError(503, "LICENSE_KEY_COLLISION_LIMIT", "Could not generate a unique license key.");
        }
        this.hooks.beforeLicenseCreate?.(index);

        const licenseId = `lic_${uuidv4().replace(/-/g, "").slice(0, 20)}`;
        const keyPrefix = PostgresLicenseRepository.makePrefix(rawKey);

        const license = await this.licenseRepo.create({
          id: licenseId,
          keyHash,
          keyPrefix,
          rawKey,
          user_id: null,
          plan_id: plan.id,
          license_type: variant.licenseType,
          billing_cycle: variant.billingCycle,
          activation_limit: activationLimit,
          status: "INACTIVE",
          generation_batch_id: batchId,
        }, tx);

        const allocationId = `alloc_${uuidv4().replace(/-/g, "").slice(0, 20)}`;
        await this.allocations.create({
          id: allocationId,
          license_id: licenseId,
          sales_channel_id: channel.id,
          batch_id: batchId,
          status: "ALLOCATED",
          allocated_by_admin_user_id: input.adminUserId,
          allocated_at: now,
          released_by_admin_user_id: null,
          released_at: null,
          release_note: null,
          created_at: now,
          updated_at: now,
        }, tx);

        await this.auditRepo.log({
          admin_user_id: input.adminUserId,
          action: "CREATE_LICENSE",
          target_type: "LICENSE",
          target_id: licenseId,
          metadata: {
            key_prefix: license.key_prefix,
            plan_code: "PRO",
            license_type: variant.licenseType,
            billing_cycle: variant.billingCycle,
            activation_limit: activationLimit,
            batch_id: batchId,
          },
        }, tx);

        await this.auditRepo.log({
          admin_user_id: input.adminUserId,
          action: "LICENSE_ALLOCATED_TO_CHANNEL",
          target_type: "LICENSE_ALLOCATION",
          target_id: allocationId,
          metadata: { license_id: licenseId, batch_id: batchId, channel_code: channel.code },
        }, tx);

        // Retain raw key in memory only to return to admin
        keys.push({ license_id: licenseId, key_prefix: license.key_prefix, raw_key: rawKey });
      }

      const completedAt = Date.now();
      await this.batches.complete(batchId, completedAt, tx);

      await this.auditRepo.log({
        admin_user_id: input.adminUserId,
        action: "LICENSE_BATCH_CREATED",
        target_type: "LICENSE_BATCH",
        target_id: batchId,
        metadata: {
          product: variant.product,
          quantity,
          activation_limit: activationLimit,
          channel_code: channel.code,
        },
      }, tx);

      const batch = (await this.batches.findById(batchId, tx))!;
      return {
        batch,
        product: variant.product,
        keys,
        warning: "Plaintext license keys are shown once and cannot be recovered after this response is closed.",
      };
    });
  }

  async getBatch(id: string) {
    const batch = await this.batches.findById(id);
    if (!batch) throw new AppError(404, "LICENSE_BATCH_NOT_FOUND", "License batch not found.");
    const licenses = await this.allocations.listByBatch(id);
    return { batch, licenses };
  }

  async releaseAllocation(input: { allocationId: string; adminUserId: string; acknowledged: unknown; note?: unknown }) {
    if (input.acknowledged !== true) {
      throw new AppError(400, "RELEASE_ACKNOWLEDGEMENT_REQUIRED", "Explicit acknowledgement is required before release.");
    }
    const note = input.note == null || String(input.note).trim() === "" ? null : String(input.note).trim();
    if (note && note.length > 500) {
      throw new AppError(400, "RELEASE_NOTE_TOO_LONG", "Release note cannot exceed 500 characters.");
    }

    return await this.postgres.transaction(async (tx) => {
      // Level 2: Lock allocation row
      const allocation = await this.allocations.findById(input.allocationId, tx);
      if (!allocation) throw new AppError(404, "LICENSE_ALLOCATION_NOT_FOUND", "License allocation not found.");
      if (allocation.status !== "ALLOCATED") {
        throw new AppError(409, "LICENSE_ALLOCATION_NOT_RELEASABLE", "Only ALLOCATED inventory can be released.");
      }

      // Level 1: Check license status
      const license = await this.licenseRepo.findById(allocation.license_id, tx);
      if (!license) throw new AppError(404, "LICENSE_NOT_FOUND", "License not found.");
      if (license.status === "ACTIVE") {
        throw new AppError(409, "ACTIVE_LICENSE_NOT_RELEASABLE", "An active license allocation cannot be released.");
      }

      const released = await this.allocations.release(allocation.id, input.adminUserId, note, tx);
      if (!released) {
        throw new AppError(409, "LICENSE_ALLOCATION_CHANGED", "Allocation state changed before it could be released.");
      }

      await this.auditRepo.log({
        admin_user_id: input.adminUserId,
        action: "LICENSE_ALLOCATION_RELEASED",
        target_type: "LICENSE_ALLOCATION",
        target_id: allocation.id,
        metadata: { license_id: allocation.license_id, batch_id: allocation.batch_id, release_note: note },
      }, tx);

      return (await this.allocations.findById(allocation.id, tx))!;
    });
  }

  async updateChannelStatus(input: { channelId: string; status: unknown; adminUserId: string }) {
    const status = String(input.status || "").toUpperCase() as SalesChannelStatus;
    if (status !== "ACTIVE" && status !== "DISABLED") {
      throw new AppError(400, "INVALID_SALES_CHANNEL_STATUS", "status must be ACTIVE or DISABLED.");
    }

    return await this.postgres.transaction(async (tx) => {
      const existing = await this.channels.findById(input.channelId, tx);
      if (!existing) throw new AppError(404, "SALES_CHANNEL_NOT_FOUND", "Sales channel not found.");
      const channel = (await this.channels.updateStatus(input.channelId, status, tx))!;

      await this.auditRepo.log({
        admin_user_id: input.adminUserId,
        action: "SALES_CHANNEL_STATUS_CHANGED",
        target_type: "SALES_CHANNEL",
        target_id: channel.id,
        metadata: { channel_code: channel.code, previous_status: existing.status, new_status: channel.status },
      }, tx);

      return channel;
    });
  }
}
