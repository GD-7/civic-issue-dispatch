// Predictive Civic Hotspot Intelligence using DBSCAN (Density-Based Spatial Clustering)
// Analyzes ALL historical & open reports to identify recurring failure corridors & high-risk zones.

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const MAINTENANCE_RECOMMENDATIONS = {
  Pothole: 'Schedule full asphalt resurfacing & sub-base inspection',
  'Water Leak': 'Audit underground water main joints & valve pressure',
  Streetlight: 'Inspect feeder circuit wiring & upgrade LED pole fixtures',
  Garbage: 'Increase collection frequency & install larger smart bins',
  Drainage: 'Desilt storm-water culvert & clear recurring choke points',
  Other: 'Dispatch municipal safety engineering team for site audit',
};

export function detectPredictiveHotspots(reports = [], epsMeters = 280, minPts = 2) {
  const points = reports
    .map((r) => {
      const lat = r.location?.coordinates ? r.location.coordinates[1] : r.lat;
      const lng = r.location?.coordinates ? r.location.coordinates[0] : r.lng;
      if (typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng)) {
        return null;
      }
      return { report: r, lat, lng, visited: false, clusterId: -1 };
    })
    .filter(Boolean);

  if (points.length < minPts) return [];

  const regionQuery = (idx) => {
    const p = points[idx];
    const neighbors = [];
    for (let j = 0; j < points.length; j++) {
      if (haversineMeters(p.lat, p.lng, points[j].lat, points[j].lng) <= epsMeters) {
        neighbors.push(j);
      }
    }
    return neighbors;
  };

  let clusterId = 0;
  const clusters = [];

  for (let i = 0; i < points.length; i++) {
    if (points[i].visited) continue;
    points[i].visited = true;

    const neighbors = regionQuery(i);
    if (neighbors.length < minPts) {
      points[i].clusterId = -2; // Noise (isolated single incident)
      continue;
    }

    const currentCluster = [];
    points[i].clusterId = clusterId;
    currentCluster.push(points[i]);

    const seedQueue = [...neighbors];
    const inQueue = new Set(neighbors);

    while (seedQueue.length > 0) {
      const currIdx = seedQueue.shift();
      if (!points[currIdx].visited) {
        points[currIdx].visited = true;
        const currNeighbors = regionQuery(currIdx);
        if (currNeighbors.length >= minPts) {
          for (const nIdx of currNeighbors) {
            if (!inQueue.has(nIdx)) {
              inQueue.add(nIdx);
              seedQueue.push(nIdx);
            }
          }
        }
      }

      if (points[currIdx].clusterId < 0) {
        points[currIdx].clusterId = clusterId;
        currentCluster.push(points[currIdx]);
      }
    }

    clusters.push({ id: clusterId, members: currentCluster });
    clusterId++;
  }

  return clusters
    .map((cluster) => {
      const members = cluster.members;
      const lat = members.reduce((s, m) => s + m.lat, 0) / members.length;
      const lng = members.reduce((s, m) => s + m.lng, 0) / members.length;

      let maxDist = 0;
      let totalReports = 0;
      let activeCount = 0;
      let resolvedCount = 0;
      let sumPriority = 0;
      let maxPriority = 0;
      const categoryCounts = {};
      let sampleAddress = '';

      for (const m of members) {
        const d = haversineMeters(lat, lng, m.lat, m.lng);
        if (d > maxDist) maxDist = d;

        const r = m.report;
        totalReports += r.reportCount || 1;
        if (r.status === 'Resolved') resolvedCount++;
        else activeCount++;

        const prio = r.priorityScore ?? 50;
        sumPriority += prio;
        if (prio > maxPriority) maxPriority = prio;

        const cat = r.category || 'Other';
        categoryCounts[cat] = (categoryCounts[cat] || 0) + (r.reportCount || 1);

        if (!sampleAddress && r.address) {
          sampleAddress = r.address;
        }
      }

      const dominantCategory = Object.entries(categoryCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Other';
      const avgPriority = Math.round(sumPriority / members.length);

      // Predictive Recurrence Risk combines spatial density, crowd volume, AI priority & repeat failures after past fixes
      const densityBoost = Math.min(30, members.length * 9 + (totalReports - members.length) * 5);
      const recurrenceBoost = resolvedCount > 0 && activeCount > 0 ? 15 : 0;
      const riskScore = Math.min(99, Math.max(35, Math.round(avgPriority * 0.6 + densityBoost + recurrenceBoost)));

      const riskLevel = riskScore >= 72 ? 'CRITICAL' : riskScore >= 54 ? 'HIGH' : 'WATCH';
      const radiusMeters = Math.max(120, Math.min(460, Math.round(maxDist + 75)));

      return {
        id: `hotspot-${cluster.id}`,
        center: { lat, lng },
        radiusMeters,
        issueCount: members.length,
        totalReports,
        activeCount,
        resolvedCount,
        dominantCategory,
        avgPriority,
        maxPriority,
        riskScore,
        riskLevel,
        sampleAddress: sampleAddress || `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`,
        recommendation: MAINTENANCE_RECOMMENDATIONS[dominantCategory] || MAINTENANCE_RECOMMENDATIONS.Other,
      };
    })
    .sort((a, b) => b.riskScore - a.riskScore);
}
