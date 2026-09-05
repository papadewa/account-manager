import { PostgresDatabase } from "../postgres.js";
import { DeviceEntity } from "../../../../../shared/api-types.js";
import { PostgresDeviceRepository } from "../repositories/deviceRepository.js";
import { PostgresLicenseRepository } from "../repositories/licenseRepository.js";

export class PostgresDeviceService {
  constructor(
    private postgres: PostgresDatabase,
    private devices: PostgresDeviceRepository,
    private licenses: PostgresLicenseRepository
  ) {}

  async release(deviceId: string, userId: string): Promise<{ device: DeviceEntity; alreadyReleased: boolean } | null> {
    return await this.postgres.transaction(async (tx) => {
      const device = await this.devices.findByIdForUser(deviceId, userId, tx);
      if (!device) return null;
      if (device.status === "DEACTIVATED") {
        return { device, alreadyReleased: true };
      }

      const deactivated = (await this.devices.deactivate(device.id, tx))!;
      if (device.license_id) {
        const activeCount = await this.devices.countActiveByLicense(device.license_id, tx);
        await this.licenses.setActivatedDevices(device.license_id, activeCount, tx);
      }

      return { device: deactivated, alreadyReleased: false };
    });
  }
}
