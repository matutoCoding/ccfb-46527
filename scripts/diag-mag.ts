import { geoToMag, magToGeo } from '../src/core/geo';

function dist(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dp = ((b.lat - a.lat) * Math.PI) / 180;
  const dl = ((b.lon - a.lon) * Math.PI) / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const mohe = { lat: 53.482, lon: 122.347 };
const m = geoToMag(mohe.lat, mohe.lon);
const back = magToGeo(m.lat, m.lon);
console.log('Mohe mag', m);
console.log('roundtrip', back, 'dist km', dist(mohe, back).toFixed(2));

const north = magToGeo(m.lat + 3.5, m.lon);
console.log('magLat+3.5 same magLon ->', north, 'dist from Mohe km', dist(mohe, north).toFixed(1));
console.log('expected roughly (56.9N, 122.7E) heading toward dipole pole (83.75N,-82.25E) bearing 3.9deg');

// 特罗姆瑟往返
const trom = { lat: 69.649, lon: 18.956 };
const mt = geoToMag(trom.lat, trom.lon);
const bt = magToGeo(mt.lat, mt.lon);
console.log('Tromso mag', mt, 'roundtrip dist km', dist(trom, bt).toFixed(2));
