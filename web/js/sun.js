// The "Earth clock": game time runs the calendar, and the calendar says where the sun is.

const START = Date.UTC(2027, 0, 1);
const DAYS_PER_MINUTE = 1; // days that pass on the globe in each minute of play

export const earthDate = (elapsedMs) => new Date(START + elapsedMs * DAYS_PER_MINUTE * 1440);

// [lon, lat] where the sun is straight overhead, by the Astronomical Almanac's low-precision
// formulas: within about 0.01 degrees from 1950 to 2050.
export function sunAt(date) {
  const r = Math.PI / 180;
  const n = date / 86400000 + 2440587.5 - 2451545; // days since noon on 1 January 2000
  const anomaly = (357.528 + 0.9856003 * n) * r;
  const along = (280.46 + 0.9856474 * n + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * r; // the ecliptic
  const tilt = (23.439 - 4e-7 * n) * r;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along)) / r;
  const sidereal = 280.46062 + 360.98564737 * n; // angle the earth has turned
  const lon = ascension - sidereal;
  return [lon - 360 * Math.round(lon / 360), Math.asin(Math.sin(tilt) * Math.sin(along)) / r];
}
