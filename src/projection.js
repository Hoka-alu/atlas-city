// Origin-rebased local metric projection (+X East, -Z North, +Z South, +Y Up)
const R_EARTH = 6378137;

export function makeProjection(centerLat, centerLon) {
  const latRad = centerLat * Math.PI / 180;
  const mPerDegLat = (Math.PI / 180) * R_EARTH;
  const mPerDegLon = mPerDegLat * Math.cos(latRad);
  return {
    centerLat,
    centerLon,
    toLocal(lat, lon) {
      return {
        x: (lon - centerLon) * mPerDegLon,
        z: -(lat - centerLat) * mPerDegLat
      };
    },
    bbox(halfMeters) {
      const dLat = halfMeters / mPerDegLat;
      const dLon = halfMeters / mPerDegLon;
      return {
        south: centerLat - dLat,
        north: centerLat + dLat,
        west: centerLon - dLon,
        east: centerLon + dLon
      };
    }
  };
}

export function lonLatToTile(lat, lon, zoom) {
  const n = Math.pow(2, zoom);
  const x = (lon + 180) / 360 * n;
  const latRad = lat * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n;
  return { x, y };
}

export function hashStr(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
