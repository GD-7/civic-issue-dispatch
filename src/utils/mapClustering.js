// Zoom-aware Spatial Pin Clustering (Web Mercator pixel distance)

function latLngToWorldPixel(lat, lng, zoom) {
  const scale = 256 * Math.pow(2, zoom);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function clusterReportsForMap(reports = [], zoom = 14, enabled = true, radiusPx = 48) {
  const valid = reports
    .map((report) => {
      const lat = report.location?.coordinates ? report.location.coordinates[1] : report.lat;
      const lng = report.location?.coordinates ? report.location.coordinates[0] : report.lng;
      if (typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng)) {
        return null;
      }
      return { report, lat, lng };
    })
    .filter(Boolean);

  // When clustering is toggled OFF or zoomed deep in (>= 17), show every individual pin
  if (!enabled || zoom >= 17) {
    return valid.map((item) => ({
      type: 'single',
      lat: item.lat,
      lng: item.lng,
      report: item.report,
    }));
  }

  const points = valid.map((item) => ({
    ...item,
    px: latLngToWorldPixel(item.lat, item.lng, zoom),
    visited: false,
  }));

  const radiusSq = radiusPx * radiusPx;
  const result = [];

  for (let i = 0; i < points.length; i++) {
    if (points[i].visited) continue;
    points[i].visited = true;

    const group = [points[i]];
    for (let j = i + 1; j < points.length; j++) {
      if (points[j].visited) continue;
      const dx = points[i].px.x - points[j].px.x;
      const dy = points[i].px.y - points[j].px.y;
      if (dx * dx + dy * dy <= radiusSq) {
        points[j].visited = true;
        group.push(points[j]);
      }
    }

    if (group.length === 1) {
      result.push({
        type: 'single',
        lat: group[0].lat,
        lng: group[0].lng,
        report: group[0].report,
      });
    } else {
      let sumLat = 0;
      let sumLng = 0;
      let totalCitizenReports = 0;
      let sumPriority = 0;
      let maxPriority = 0;
      let hasOpen = false;
      let hasInProgress = false;

      for (const g of group) {
        sumLat += g.lat;
        sumLng += g.lng;
        totalCitizenReports += g.report.reportCount || 1;
        const prio = g.report.priorityScore ?? 50;
        sumPriority += prio;
        if (prio > maxPriority) maxPriority = prio;
        if (g.report.status === 'Open') hasOpen = true;
        else if (g.report.status === 'In Progress') hasInProgress = true;
      }

      const worstStatus = hasOpen ? 'Open' : hasInProgress ? 'In Progress' : 'Resolved';
      result.push({
        type: 'cluster',
        id: `cluster-${group.map((g) => g.report._id || g.report.id).join('-')}`,
        lat: sumLat / group.length,
        lng: sumLng / group.length,
        count: group.length,
        totalCitizenReports,
        avgPriority: Math.round(sumPriority / group.length),
        maxPriority,
        worstStatus,
        items: group.map((g) => g.report),
      });
    }
  }

  return result;
}
