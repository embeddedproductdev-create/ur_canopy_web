import { InjectionToken, Provider } from "@angular/core";
import { environment } from "../../../environments/environment";
import type { EnergyDataPort } from "./energy-data.port";
import { HttpEnergyDataService } from "./http-energy-data.service";
import { MockEnergyDataService } from "./mock-energy-data.service";

export const ENERGY_DATA = new InjectionToken<EnergyDataPort>("ENERGY_DATA");

export function provideEnergyData(): Provider {
  return environment.dataSource === "mock"
    ? { provide: ENERGY_DATA, useClass: MockEnergyDataService }
    : { provide: ENERGY_DATA, useClass: HttpEnergyDataService };
}
