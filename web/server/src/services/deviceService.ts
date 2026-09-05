import Database from "better-sqlite3";
import { DeviceEntity } from "../../../../shared/api-types.js";
import { DeviceRepository } from "../repositories/deviceRepository.js";
import { LicenseRepository } from "../repositories/licenseRepository.js";

export interface DeviceReleaseResult {
  device: DeviceEntity;
  alreadyReleased: boolean;
}

export class DeviceService {
  constructor(
    private db: Database.Database,
    private devices: DeviceRepository,
    private licenses: LicenseRepository,
  ) {}

  release(deviceId: string, ownerUserId?: string, now = Date.now()): DeviceReleaseResult | null {
    return this.db.transaction(() => {
      const device = ownerUserId
        ? this.devices.findByIdForUser(deviceId, ownerUserId)
        : this.devices.findById(deviceId);
      if (!device) return null;
      if (device.status === "DEACTIVATED") {
        return { device, alreadyReleased: true };
      }
      const previousLicenseId = device.license_id;
      this.devices.markReleased(device.id, now);
      if (previousLicenseId) {
        this.licenses.setActivatedDevices(previousLicenseId, this.devices.countActiveByLicense(previousLicenseId));
      }
      return { device: this.devices.findById(device.id)!, alreadyReleased: false };
    }).immediate();
  }
}
