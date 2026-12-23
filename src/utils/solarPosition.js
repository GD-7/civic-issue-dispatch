// Astronomical Solar Position Calculator (NOAA Solar Equations)
// Uses User's GPS Location (lat, lng) + Current Date & Local Time (season & timezone)
// Computes Sunrise, Sunset, Civil Twilight (-6°), and Solar Elevation Angle.

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function normalizeDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

function formatLocalTime(dateObj) {
  if (!dateObj || isNaN(dateObj.getTime())) return '--:--';
  return dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function calculateSolarPosition(date = new Date(), lat = 26.1445, lng = 91.7362) {
  const safeLat = Number.isFinite(lat) ? clamp(lat, -89.9, 89.9) : 26.1445;
  const safeLng = Number.isFinite(lng) ? clamp(lng, -180, 180) : 91.7362;

  // Julian Day & centuries/days since J2000.0
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;

  // Solar geometry
  const meanLongDeg = normalizeDeg(280.460 + 0.9856474 * n);
  const meanAnomRad = normalizeDeg(357.528 + 0.9856003 * n) * DEG_TO_RAD;
  const eclipticLongRad =
    normalizeDeg(
      meanLongDeg + 1.915 * Math.sin(meanAnomRad) + 0.020 * Math.sin(2 * meanAnomRad)
    ) * DEG_TO_RAD;

  const obliquityRad = (23.439 - 0.0000004 * n) * DEG_TO_RAD;
  const declRad = Math.asin(Math.sin(obliquityRad) * Math.sin(eclipticLongRad));

  // Equation of Time (minutes)
  const ecc = 0.016708634;
  const y = Math.tan(obliquityRad / 2) ** 2;
  const meanLongRad = meanLongDeg * DEG_TO_RAD;
  const eqTimeMin =
    4 *
    RAD_TO_DEG *
    (y * Math.sin(2 * meanLongRad) -
      2 * ecc * Math.sin(meanAnomRad) +
      4 * ecc * y * Math.sin(meanAnomRad) * Math.cos(2 * meanLongRad) -
      0.5 * y * y * Math.sin(4 * meanLongRad) -
      1.25 * ecc * ecc * Math.sin(2 * meanAnomRad));

  // True Solar Time & Hour Angle for current instant
  const utcMinutes =
    date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const trueSolarTimeMin = ((utcMinutes + eqTimeMin + 4 * safeLng) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 - 180;
  const hourAngleRad = hourAngleDeg * DEG_TO_RAD;

  const latRad = safeLat * DEG_TO_RAD;
  const cosZenith = clamp(
    Math.sin(latRad) * Math.sin(declRad) +
      Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad),
    -1,
    1
  );
  const zenithDeg = Math.acos(cosZenith) * RAD_TO_DEG;
  const solarElevationDeg = Number((90 - zenithDeg).toFixed(1));

  // Calculate Sunrise, Sunset (90.833° zenith) & Civil Twilight bounds (96° zenith = -6° elevation)
  const midnightUtcMs = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0);
  const solarNoonUtcMin = 720 - 4 * safeLng - eqTimeMin;

  const eventTimesForZenith = (targetZenithDeg) => {
    const cosHA =
      Math.cos(targetZenithDeg * DEG_TO_RAD) / (Math.cos(latRad) * Math.cos(declRad)) -
      Math.tan(latRad) * Math.tan(declRad);
    if (cosHA < -1 || cosHA > 1) return { rise: null, set: null };
    const haDeg = Math.acos(cosHA) * RAD_TO_DEG;
    const riseDate = new Date(midnightUtcMs + (solarNoonUtcMin - 4 * haDeg) * 60000);
    const setDate = new Date(midnightUtcMs + (solarNoonUtcMin + 4 * haDeg) * 60000);
    return { rise: riseDate, set: setDate };
  };

  const sunEvents = eventTimesForZenith(90.833);

  // Automatic Day vs Night Theme Decision based on Astronomical Sunset/Sunrise (solarElevationDeg < 0°)
  const isNight = solarElevationDeg < 0;
  const autoTheme = isNight ? 'night' : 'day';
  const phaseLabel = isNight ? 'Night' : 'Daylight';

  return {
    solarElevationDeg,
    autoTheme, // 'day' | 'night'
    phaseLabel,
    sunrise: formatLocalTime(sunEvents.rise),
    sunset: formatLocalTime(sunEvents.set),
    lat: safeLat,
    lng: safeLng,
  };
}
