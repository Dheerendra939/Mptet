import * as THREE from 'three';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countriesAtlas from 'world-atlas/countries-110m.json';
import { COUNTRIES_DATA, COUNTRY_BY_ISO_NUMERIC, CountryData } from '../data/countriesPopulation';

export interface GeoPolygonFeature {
  id: string;
  name: string;
  rings: number[][][]; // Array of polygon outer/inner rings, each ring is [lng, lat][]
}

let cachedFeatures: GeoPolygonFeature[] | null = null;
let cachedFeatureByIso: Map<string, GeoPolygonFeature> | null = null;

/**
 * Converts geographic (lat, lng) in degrees to a 3D point on a Three.js SphereGeometry of radius `r`.
 */
export function latLngToVector3(lat: number, lng: number, radius = 1, target = new THREE.Vector3()): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  const sinPhi = Math.sin(phi);
  target.set(
    -radius * sinPhi * Math.cos(theta),
    radius * Math.cos(phi),
    radius * sinPhi * Math.sin(theta)
  );
  return target;
}

/**
 * Inverse of latLngToVector3: converts a 3D point on the sphere back to geographic { lat, lng }.
 */
export function vector3ToLatLng(point: THREE.Vector3): { lat: number; lng: number } {
  const len = point.length();
  if (len === 0) return { lat: 0, lng: 0 };
  const nx = point.x / len;
  const ny = THREE.MathUtils.clamp(point.y / len, -1, 1);
  const nz = point.z / len;

  const lat = Math.asin(ny) * (180 / Math.PI);
  let theta = Math.atan2(nz, -nx);
  if (theta < 0) theta += Math.PI * 2;
  const lng = theta * (180 / Math.PI) - 180;
  return { lat, lng };
}

/**
 * Parses world-atlas TopoJSON once and caches clean polygon rings per ISO numeric ID.
 */
export function getWorldGeoFeatures(): {
  features: GeoPolygonFeature[];
  byIso: Map<string, GeoPolygonFeature>;
} {
  if (cachedFeatures && cachedFeatureByIso) {
    return { features: cachedFeatures, byIso: cachedFeatureByIso };
  }

  const topology = countriesAtlas as unknown as Topology<{ countries: GeometryCollection<{ name?: string }> }>;
  const fc = feature(topology, topology.objects.countries);

  const features: GeoPolygonFeature[] = [];
  const byIso = new Map<string, GeoPolygonFeature>();

  for (const f of fc.features) {
    const rawId = f.id !== undefined && f.id !== null ? String(f.id).padStart(3, '0') : '';
    const name = String(f.properties?.name || '');
    const rings: number[][][] = [];

    if (f.geometry?.type === 'Polygon') {
      for (const ring of f.geometry.coordinates) {
        rings.push(ring as number[][]);
      }
    } else if (f.geometry?.type === 'MultiPolygon') {
      for (const poly of f.geometry.coordinates) {
        for (const ring of poly) {
          rings.push(ring as number[][]);
        }
      }
    }

    const item: GeoPolygonFeature = { id: rawId, name, rings };
    features.push(item);
    if (rawId) {
      byIso.set(rawId, item);
    }
  }

  cachedFeatures = features;
  cachedFeatureByIso = byIso;
  return { features, byIso };
}

/**
 * Returns population-tier cartographic fill color (subtle broadcast choropleth).
 */
function getPopulationFillColor(pop: number): string {
  if (pop >= 250_000_000) return '#d97706'; // Amber-gold titans (India, China, USA, Indonesia, Pakistan)
  if (pop >= 100_000_000) return '#b45309'; // Rich warm ochre (Nigeria, Brazil, Bangladesh, Russia, Mexico, Japan, etc.)
  if (pop >= 45_000_000) return '#0f766e';  // Deep luminous teal (UK, France, Germany, Italy, South Korea, etc.)
  if (pop >= 15_000_000) return '#155e75';  // Ocean cyan-slate
  if (pop >= 3_000_000) return '#1e3a5f';   // Cool cartographic slate-blue
  return '#172d47';                         // Quiet deep slate
}

/**
 * Generates paired procedural CanvasTextures (SRGB Albedo + Linear Roughness) directly from real world-atlas borders.
 */
export function createEarthTextures(maxAnisotropy: number): {
  albedoMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const width = 2048;
  const height = 1024;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = width;
  albedoCanvas.height = height;
  const ctx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = width;
  roughCanvas.height = height;
  const rCtx = roughCanvas.getContext('2d')!;

  // 1. Ocean bathymetry gradient
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0, '#09182c');
  oceanGrad.addColorStop(0.22, '#071528');
  oceanGrad.addColorStop(0.5, '#0a1f3b');
  oceanGrad.addColorStop(0.78, '#071528');
  oceanGrad.addColorStop(1, '#09182c');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, width, height);

  // Smooth specular ocean in roughness map (darker = smoother / glossier)
  rCtx.fillStyle = '#484848';
  rCtx.fillRect(0, 0, width, height);

  // 2. Cartographic latitude/longitude graticule
  ctx.strokeStyle = 'rgba(148, 197, 255, 0.08)';
  ctx.lineWidth = 1;
  for (let lng = -180; lng <= 180; lng += 15) {
    const x = ((lng + 180) / 360) * width;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = ((90 - lat) / 180) * height;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Equator subtle emphasis
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.16)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, height / 2);
  ctx.lineTo(width, height / 2);
  ctx.stroke();

  // 3. Paint every real country polygon
  const { features } = getWorldGeoFeatures();

  const drawRing = (targetCtx: CanvasRenderingContext2D, ring: number[][]) => {
    if (ring.length < 3) return;
    targetCtx.moveTo(((ring[0][0] + 180) / 360) * width, ((90 - ring[0][1]) / 180) * height);
    for (let i = 1; i < ring.length; i++) {
      const prevLng = ring[i - 1][0];
      const lng = ring[i][0];
      const lat = ring[i][1];
      const x = ((lng + 180) / 360) * width;
      const y = ((90 - lat) / 180) * height;
      // Avoid horizontal artifact lines across the antimeridian
      if (Math.abs(lng - prevLng) > 180) {
        targetCtx.moveTo(x, y);
      } else {
        targetCtx.lineTo(x, y);
      }
    }
    targetCtx.closePath();
  };

  for (const f of features) {
    const country = COUNTRY_BY_ISO_NUMERIC.get(f.id);
    const fill = country ? getPopulationFillColor(country.pop2026) : '#16283d';

    ctx.beginPath();
    rCtx.beginPath();
    for (const ring of f.rings) {
      drawRing(ctx, ring);
      drawRing(rCtx, ring);
    }

    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.28)';
    ctx.lineWidth = 0.85;
    ctx.stroke();

    // Matte landmasses in roughness map (brighter = rougher)
    rCtx.fillStyle = '#cfcfcf';
    rCtx.fill();
  }

  const albedoMap = new THREE.CanvasTexture(albedoCanvas);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.anisotropy = Math.min(8, maxAnisotropy);
  albedoMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = Math.min(8, maxAnisotropy);
  roughnessMap.needsUpdate = true;

  return { albedoMap, roughnessMap };
}

/**
 * Builds crisp 3D border LineSegments for all countries lifted slightly above the sphere surface.
 */
export function createAllCountryBordersGeometry(radius = 1.0022): THREE.BufferGeometry {
  const { features } = getWorldGeoFeatures();
  const positions: number[] = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();

  for (const f of features) {
    for (const ring of f.rings) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [lng1, lat1] = ring[i];
        const [lng2, lat2] = ring[i + 1];
        if (Math.abs(lng2 - lng1) > 180) continue;
        latLngToVector3(lat1, lng1, radius, pA);
        latLngToVector3(lat2, lng2, radius, pB);
        positions.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Builds highlighted 3D border LineSegments for a single focused country.
 */
export function createCountryHighlightBorderGeometry(isoNumeric: string, radius = 1.0065): THREE.BufferGeometry | null {
  const { byIso } = getWorldGeoFeatures();
  const feat = byIso.get(isoNumeric);
  if (!feat) return null;

  const positions: number[] = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();

  for (const ring of feat.rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [lng1, lat1] = ring[i];
      const [lng2, lat2] = ring[i + 1];
      if (Math.abs(lng2 - lng1) > 180) continue;
      latLngToVector3(lat1, lng1, radius, pA);
      latLngToVector3(lat2, lng2, radius, pB);
      positions.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
    }
  }

  if (positions.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Ray-casting point-in-ring test in (lng, lat) space.
 */
function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (Math.abs(xi - xj) > 180) continue;

    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Finds the exact country at geographic (lat, lng) for direct click interaction on the 3D globe.
 */
export function findCountryAtLatLng(lat: number, lng: number): CountryData | null {
  const { features } = getWorldGeoFeatures();
  for (const f of features) {
    let hit = false;
    for (const ring of f.rings) {
      if (pointInRing(lng, lat, ring)) {
        hit = !hit;
      }
    }
    if (hit) {
      const match = COUNTRY_BY_ISO_NUMERIC.get(f.id);
      if (match) return match;
    }
  }

  // Fallback for microstates / small islands not drawn in 110m polygons: nearest centroid within 3.2 degrees
  let nearest: CountryData | null = null;
  let minDistSq = 3.2 * 3.2;
  for (const c of COUNTRIES_DATA) {
    const dLat = c.lat - lat;
    const dLng = c.lng - lng;
    const dSq = dLat * dLat + dLng * dLng;
    if (dSq < minDistSq) {
      minDistSq = dSq;
      nearest = c;
    }
  }
  return nearest;
}
