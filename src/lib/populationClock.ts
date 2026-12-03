import { COUNTRIES_DATA, CountryData } from '../data/countriesPopulation';

// Anchor timestamp: Jan 1, 2026 00:00:00 UTC
const BASELINE_MS = Date.UTC(2026, 0, 1, 0, 0, 0);
const MS_PER_YEAR = 365.2425 * 24 * 60 * 60 * 1000;
const SECONDS_PER_YEAR = 365.2425 * 24 * 60 * 60;

export interface LiveCountrySnapshot {
  currentPopulation: number;
  netPerSecond: number;
  birthsToday: number;
  deathsToday: number;
  netToday: number;
  worldSharePct: number;
  densityPerKm2: number;
}

export interface LiveWorldSnapshot {
  totalPopulation: number;
  birthsToday: number;
  deathsToday: number;
  netToday: number;
  netPerSecond: number;
}

/**
 * Computes exact live interpolated population for a single country at timestamp `nowMs`.
 */
export function getCountryPopulationAt(country: CountryData, nowMs: number): number {
  const yearsElapsed = (nowMs - BASELINE_MS) / MS_PER_YEAR;
  const r = country.growthRatePct / 100;
  // Continuous exponential growth formula: P(t) = P0 * (1 + r)^t
  const pop = country.pop2026 * Math.pow(1 + r, yearsElapsed);
  return Math.max(0, Math.round(pop));
}

/**
 * Computes exact live global population and daily vital stats at timestamp `nowMs`.
 */
export function getWorldSnapshotAt(nowMs: number): LiveWorldSnapshot {
  const startOfUtcDay = new Date(nowMs);
  startOfUtcDay.setUTCHours(0, 0, 0, 0);
  const secondsToday = Math.max(0, (nowMs - startOfUtcDay.getTime()) / 1000);
  const dayFractionOfYear = secondsToday / SECONDS_PER_YEAR;

  let totalPopulation = 0;
  let birthsToday = 0;
  let deathsToday = 0;
  let netPerSecond = 0;

  for (let i = 0; i < COUNTRIES_DATA.length; i++) {
    const c = COUNTRIES_DATA[i];
    const p = getCountryPopulationAt(c, nowMs);
    totalPopulation += p;

    const annualBirths = (p * c.birthRate) / 1000;
    const annualDeaths = (p * c.deathRate) / 1000;
    birthsToday += annualBirths * dayFractionOfYear;
    deathsToday += annualDeaths * dayFractionOfYear;
    netPerSecond += (p * (c.growthRatePct / 100)) / SECONDS_PER_YEAR;
  }

  return {
    totalPopulation: Math.round(totalPopulation),
    birthsToday: Math.round(birthsToday),
    deathsToday: Math.round(deathsToday),
    netToday: Math.round(birthsToday - deathsToday),
    netPerSecond,
  };
}

/**
 * Computes detailed live demographic snapshot for a country.
 */
export function getCountrySnapshotAt(
  country: CountryData,
  nowMs: number,
  worldPop?: number
): LiveCountrySnapshot {
  const currentPopulation = getCountryPopulationAt(country, nowMs);
  const totalWorld = worldPop ?? getWorldSnapshotAt(nowMs).totalPopulation;

  const startOfUtcDay = new Date(nowMs);
  startOfUtcDay.setUTCHours(0, 0, 0, 0);
  const secondsToday = Math.max(0, (nowMs - startOfUtcDay.getTime()) / 1000);
  const dayFractionOfYear = secondsToday / SECONDS_PER_YEAR;

  const annualBirths = (currentPopulation * country.birthRate) / 1000;
  const annualDeaths = (currentPopulation * country.deathRate) / 1000;

  const birthsToday = Math.round(annualBirths * dayFractionOfYear);
  const deathsToday = Math.round(annualDeaths * dayFractionOfYear);
  const netPerSecond = (currentPopulation * (country.growthRatePct / 100)) / SECONDS_PER_YEAR;
  const netToday = Math.round(netPerSecond * secondsToday);
  const worldSharePct = totalWorld > 0 ? (currentPopulation / totalWorld) * 100 : 0;
  const densityPerKm2 = country.areaKm2 > 0 ? currentPopulation / country.areaKm2 : 0;

  return {
    currentPopulation,
    netPerSecond,
    birthsToday,
    deathsToday,
    netToday,
    worldSharePct,
    densityPerKm2,
  };
}

/**
 * Computes optimal Three.js camera orbit distance for a country based on its land area.
 * Globe radius = 1.0; overview distance ~ 3.1; zoomed distance ~ 1.42 to 2.25.
 */
export function getOptimalCameraDistance(country: CountryData): number {
  const area = Math.max(country.areaKm2, 10);
  if (area > 8_000_000) return 2.22; // Russia, Canada, USA, China, Brazil
  if (area > 2_500_000) return 1.98; // Australia, India, Argentina, Kazakhstan
  if (area > 900_000) return 1.82;   // Indonesia, Mexico, Saudi Arabia, Egypt, Nigeria
  if (area > 250_000) return 1.66;   // France, Japan, Germany, UK, Pakistan, Thailand
  if (area > 40_000) return 1.54;    // South Korea, Nepal, Netherlands, Switzerland
  return 1.44;                       // Singapore, Israel, UAE, Hong Kong, small islands
}
