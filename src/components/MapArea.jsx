import React, { useState, useEffect, useMemo, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { Crosshair, Navigation, Trash2, Layers, Radar, Sun, Moon, ScanSearch, MapPin, X, Loader2, ShieldAlert } from 'lucide-react';
import { fetchAddressFromCoords } from '../services/api';
import { clusterReportsForMap } from '../utils/mapClustering';
import { detectPredictiveHotspots, haversineMeters } from '../utils/hotspotDbscan';
import { calculateSolarPosition } from '../utils/solarPosition';

// Generate customized modern Leaflet DivIcons with status badges and category emojis
const createStatusIcon = (status, category) => {
  let bgColor = '#EF4444'; // Red for Open
  let glowColor = 'rgba(239, 68, 68, 0.4)';
  const borderColor = '#FFFFFF';

  if (status === 'In Progress') {
    bgColor = '#F59E0B'; // Amber / Yellow
    glowColor = 'rgba(245, 158, 11, 0.4)';
  } else if (status === 'Resolved') {
    bgColor = '#10B981'; // Green
    glowColor = 'rgba(16, 185, 129, 0.4)';
  }

  const categoryEmoji = {
    'Pothole': '🕳️',
    'Water Leak': '💧',
    'Streetlight': '💡',
    'Garbage': '🗑️',
    'Drainage': '🌊',
    'Other': '⚠️'
  }[category] || '📍';

  const html = `
    <div class="uber-map-pin" style="
      position: relative;
      width: 40px;
      height: 40px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: ${bgColor};
      border-radius: 50% 50% 50% 4px;
      transform: rotate(-45deg);
      box-shadow: 0 8px 18px ${glowColor}, 0 2px 6px rgba(0,0,0,0.3);
      border: 3px solid ${borderColor};
      transition: transform 0.2s ease;
      cursor: pointer;
    ">
      <span style="
        transform: rotate(45deg);
        font-size: 17px;
        line-height: 1;
        filter: drop-shadow(0 1px 2px rgba(0,0,0,0.4));
      ">${categoryEmoji}</span>
      <div style="
        position: absolute;
        bottom: -6px;
        left: -6px;
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: ${bgColor};
        opacity: 0.6;
      "></div>
    </div>
  `;

  return L.divIcon({
    className: 'custom-live-pin',
    html,
    iconSize: [40, 40],
    iconAnchor: [20, 40],
    popupAnchor: [0, -42],
  });
};

// Smart Cluster Bubble DivIcon reflecting cluster count & worst urgency
const createClusterIcon = (count, worstStatus, maxPriority) => {
  const palette =
    worstStatus === 'Open'
      ? { bg: '#EF4444', ring: 'rgba(239, 68, 68, 0.28)' }
      : worstStatus === 'In Progress'
        ? { bg: '#F59E0B', ring: 'rgba(245, 158, 11, 0.28)' }
        : { bg: '#10B981', ring: 'rgba(16, 185, 129, 0.28)' };

  const size = count >= 10 ? 48 : 42;
  const html = `
    <div class="smart-cluster-pin" style="
      width: ${size}px;
      height: ${size}px;
      border-radius: 50%;
      background: ${palette.bg};
      color: #FFFFFF;
      border: 3px solid #FFFFFF;
      box-shadow: 0 0 0 6px ${palette.ring}, 0 8px 18px rgba(15, 23, 42, 0.28);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      line-height: 1;
      cursor: pointer;
    " title="${count} issues • Peak AI Score ${maxPriority}/100">
      <span style="font-size: 14px;">${count}</span>
      <span style="font-size: 8px; opacity: 0.9; letter-spacing: 0.03em;">ZONE</span>
    </div>
  `;

  return L.divIcon({
    className: 'smart-cluster-wrapper',
    html,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
};

// Uber / Google Maps style live GPS User Beacon with radar pulse
const liveBeaconIcon = L.divIcon({
  className: 'uber-live-beacon',
  html: `
    <div class="uber-gps-pulse-wrapper">
      <div class="uber-pulse-ring"></div>
      <div class="uber-pulse-ring ring-delayed"></div>
      <div class="uber-core-dot"></div>
    </div>
  `,
  iconSize: [36, 36],
  iconAnchor: [18, 18],
});

// Selected Target Pin (Uber pickup style pin)
const selectedTargetIcon = L.divIcon({
  className: 'uber-target-pin',
  html: `
    <div class="uber-pickup-pin">
      <div class="pickup-pin-head">
        <span class="pickup-pin-dot"></span>
      </div>
      <div class="pickup-pin-pulse"></div>
    </div>
  `,
  iconSize: [32, 42],
  iconAnchor: [16, 42],
  popupAnchor: [0, -44],
});

// Component to smoothly center map without tearing zoomed-in tiles
function SmoothFlyTo({ center }) {
  const map = useMap();
  const isFirstMount = useRef(true);
  useEffect(() => {
    if (center && center.length === 2 && !isNaN(center[0]) && !isNaN(center[1])) {
      if (isFirstMount.current) {
        isFirstMount.current = false;
        return;
      }
      const targetZoom = Math.max(map.getZoom(), 14);
      map.flyTo(center, targetZoom, {
        duration: 0.65,
        easeLinearity: 0.35,
      });
    }
  }, [center, map]);
  return null;
}

// Map click listener & zoom state tracker
function MapInteractionController({ onMapClick, onZoomChange }) {
  const map = useMapEvents({
    click(e) {
      if (onMapClick) {
        onMapClick({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    },
    zoomend() {
      if (onZoomChange) {
        onZoomChange(map.getZoom());
      }
    },
  });

  useEffect(() => {
    if (onZoomChange) {
      onZoomChange(map.getZoom());
    }
  }, [map, onZoomChange]);

  return null;
}

// Clickable cluster marker that smoothly zooms into the cluster zone
function ClusterMarker({ cluster }) {
  const map = useMap();
  return (
    <Marker
      position={[cluster.lat, cluster.lng]}
      icon={createClusterIcon(cluster.count, cluster.worstStatus, cluster.maxPriority)}
      eventHandlers={{
        click: () => {
          const nextZoom = Math.min(18, map.getZoom() + 2);
          map.flyTo([cluster.lat, cluster.lng], nextZoom, { duration: 0.85 });
        },
      }}
    >
      <Popup>
        <div className="cluster-summary-popup">
          <strong>{cluster.count} Civic Issues in This Zone</strong>
          <p>Total Citizen Reports: {cluster.totalCitizenReports}</p>
          <p>Avg AI Priority: {cluster.avgPriority}/100 (Peak: {cluster.maxPriority})</p>
          <span className="cluster-zoom-hint">Click cluster to zoom in & expand pins</span>
        </div>
      </Popup>
    </Marker>
  );
}

// Borderless Canvas Color Zones differentiating Dangerous (Red) vs Normal (Green/Teal) areas
// Uses pure radial atmospheric color clouds with zero circle borders, squares, or geometric shapes.
function HotspotColorFieldLayer({ reports, hotspots, enabled }) {
  const map = useMap();
  const canvasRef = useRef(null);

  useEffect(() => {
    const pane = map.getPanes().overlayPane;
    const canvas = document.createElement('canvas');
    canvas.className = 'leaflet-layer hotspot-color-canvas';
    canvas.style.position = 'absolute';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '220';
    pane.appendChild(canvas);
    canvasRef.current = canvas;

    const clearCanvas = () => {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };

    const drawZones = () => {
      const size = map.getSize();
      if (canvas.width !== size.x || canvas.height !== size.y) {
        canvas.width = size.x;
        canvas.height = size.y;
      }

      const topLeft = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(canvas, topLeft);

      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, size.x, size.y);

      if (!enabled) return;

      const zoom = map.getZoom();

      const paintSoftCloud = (lat, lng, radiusMeters, rgb, coreAlpha) => {
        const pt = map.latLngToContainerPoint([lat, lng]);
        const metersPerPixel = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (256 * Math.pow(2, zoom));
        const pxRadius = Math.max(48, Math.min(185, radiusMeters / Math.max(metersPerPixel, 0.25)));

        if (pt.x < -pxRadius || pt.y < -pxRadius || pt.x > size.x + pxRadius || pt.y > size.y + pxRadius) {
          return;
        }

        const [r, g, b] = rgb;
        const grad = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, pxRadius);
        grad.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, ${coreAlpha})`);
        grad.addColorStop(0.4, `rgba(${r}, ${g}, ${b}, ${coreAlpha * 0.62})`);
        grad.addColorStop(0.72, `rgba(${r}, ${g}, ${b}, ${coreAlpha * 0.22})`);
        grad.addColorStop(1.0, `rgba(${r}, ${g}, ${b}, 0)`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pxRadius, 0, Math.PI * 2);
        ctx.fill();
      };

      // 1. Paint DBSCAN Hotspot Clusters (vivid Red for Dangerous/Active vs Emerald for Stabilized/Normal)
      for (const hs of hotspots) {
        const isDangerous = hs.activeCount > 0 && (hs.riskLevel === 'CRITICAL' || hs.riskLevel === 'HIGH' || hs.riskScore >= 58);
        const rgb = isDangerous ? [220, 38, 38] : hs.activeCount > 0 ? [245, 158, 11] : [16, 185, 129];
        const alpha = isDangerous ? 0.62 : hs.activeCount > 0 ? 0.50 : 0.44;
        paintSoftCloud(hs.center.lat, hs.center.lng, hs.radiusMeters * 1.25, rgb, alpha);
      }

      // 2. Paint individual/isolated report zones outside DBSCAN clusters so Normal vs Dangerous zones stay clear everywhere
      for (const rep of reports) {
        const lat = rep.location?.coordinates ? rep.location.coordinates[1] : rep.lat;
        const lng = rep.location?.coordinates ? rep.location.coordinates[0] : rep.lng;
        if (typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng)) continue;

        const insideCluster = hotspots.some(
          (hs) => haversineMeters(lat, lng, hs.center.lat, hs.center.lng) <= hs.radiusMeters
        );
        if (insideCluster) continue;

        const isDangerousSingle =
          rep.status !== 'Resolved' && (rep.urgency === 'HIGH' || (rep.priorityScore ?? 50) >= 68);
        const isModerateSingle = rep.status !== 'Resolved' && rep.urgency === 'MEDIUM';

        const rgb = isDangerousSingle
          ? [239, 68, 68]    // Dangerous Zone: Vivid Red
          : isModerateSingle
            ? [245, 158, 11] // Caution Zone: Warm Amber
            : [16, 185, 129]; // Normal / Safe Zone: Vivid Emerald Green

        const alpha = isDangerousSingle ? 0.52 : isModerateSingle ? 0.40 : 0.42;
        paintSoftCloud(lat, lng, 145, rgb, alpha);
      }
    };

    drawZones();

    map.on('zoomstart', clearCanvas);
    map.on('moveend zoomend resize', drawZones);

    return () => {
      map.off('zoomstart', clearCanvas);
      map.off('moveend zoomend resize', drawZones);
      if (canvas.parentNode) {
        canvas.parentNode.removeChild(canvas);
      }
    };
  }, [map, reports, hotspots, enabled]);

  return null;
}

// Controller to locate user smoothly
function RecenterController({ userLocation, triggerRecenter }) {
  const map = useMap();
  useEffect(() => {
    if (triggerRecenter && userLocation) {
      map.flyTo([userLocation.lat, userLocation.lng], 16, {
        duration: 1.4,
      });
    }
  }, [triggerRecenter, userLocation, map]);
  return null;
}

export default function MapArea({
  reports,
  center,
  onMapClick,
  selectedLocation,
  onUpdateStatus,
  onDeleteReport,
  currentUser,
  pendingCivicPhoto,
  onDismissPendingPhoto
}) {
  const [userLocation, setUserLocation] = useState(null);
  const [triggerRecenter, setTriggerRecenter] = useState(0);
  const [activeAddress, setActiveAddress] = useState('');
  const [loadingAddress, setLoadingAddress] = useState(false);

  // Toggleable Smart Pin Clustering, Hotspot Color Zones & Solar Day/Twilight/Night Map Theme
  const [enableClustering, setEnableClustering] = useState(true);
  const [showHotspots, setShowHotspots] = useState(true);
  const [mapZoom, setMapZoom] = useState(14);
  const [nowTime, setNowTime] = useState(() => new Date());
  const [themeOverride, setThemeOverride] = useState('auto'); // 'auto' | 'day' | 'night'

  // Update local time every minute for automatic astronomical Day/Night transitions
  useEffect(() => {
    const interval = setInterval(() => setNowTime(new Date()), 60000);
    return () => clearInterval(interval);
  }, []);

  // Astronomical Solar Position Calculator using user GPS + date + local timezone
  const solarInfo = useMemo(() => {
    const lat = userLocation?.lat ?? center?.[0] ?? 26.1445;
    const lng = userLocation?.lng ?? center?.[1] ?? 91.7362;
    return calculateSolarPosition(nowTime, lat, lng);
  }, [nowTime, userLocation, center]);

  const activeTheme = themeOverride === 'auto' ? solarInfo.autoTheme : themeOverride;

  const cycleThemeMode = () => {
    const order = ['auto', 'day', 'night'];
    setThemeOverride((prev) => order[(order.indexOf(prev) + 1) % order.length]);
  };

  // Track live user geolocation on mount
  useEffect(() => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        },
        () => {
          setUserLocation({ lat: 26.1445, lng: 91.7362 });
        },
        { enableHighAccuracy: true }
      );
    }
  }, []);

  // When selectedLocation changes, fetch readable street address
  useEffect(() => {
    if (selectedLocation) {
      setLoadingAddress(true);
      fetchAddressFromCoords(selectedLocation.lat, selectedLocation.lng)
        .then((addr) => {
          setActiveAddress(addr);
        })
        .finally(() => {
          setLoadingAddress(false);
        });
    }
  }, [selectedLocation]);

  const clusteredItems = useMemo(
    () => clusterReportsForMap(reports, mapZoom, enableClustering),
    [reports, mapZoom, enableClustering]
  );

  const predictiveHotspots = useMemo(
    () => (showHotspots ? detectPredictiveHotspots(reports, 280, 2) : []),
    [reports, showHotspots]
  );

  const handleLocateMe = () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setUserLocation(coords);
          if (onMapClick) onMapClick(coords);
          setTriggerRecenter((prev) => prev + 1);
        },
        (err) => {
          console.warn('Geolocation failed:', err.message);
          setTriggerRecenter((prev) => prev + 1);
        },
        { enableHighAccuracy: true }
      );
    } else {
      setTriggerRecenter((prev) => prev + 1);
    }
  };

  return (
    <div className={`uber-map-viewport theme-${activeTheme}`}>
      {/* Google Maps / Uber Style Floating Location Banner */}
      <div className="uber-location-banner">
        <div className="location-banner-icon">
          <Navigation size={18} className="text-primary-glow" />
        </div>
        <div className="location-banner-details">
          <span className="banner-label">LIVE MAP TARGET</span>
          <p className="banner-address">
            {loadingAddress ? (
              <span className="address-loading-shimmer">Resolving street address...</span>
            ) : activeAddress ? (
              activeAddress
            ) : (
              'Tap anywhere on road to drop incident pin'
            )}
          </p>
        </div>
      </div>

      {/* Floating Status Legend Pill (Red Open / Yellow In Progress / Green Resolved preserved) */}
      <div className="uber-map-legend">
        <div className="legend-chip open"><span className="chip-dot"></span> Open ({reports.filter(r => r.status === 'Open').length})</div>
        <div className="legend-chip progress"><span className="chip-dot"></span> In Progress ({reports.filter(r => r.status === 'In Progress').length})</div>
        <div className="legend-chip resolved"><span className="chip-dot"></span> Resolved ({reports.filter(r => r.status === 'Resolved').length})</div>
      </div>

      {/* Centered Live Map Computer Vision Popup (Scanning, Themed Error Alert, or Verified Hazard — NO faded backdrop) */}
      {pendingCivicPhoto?.previewUrl && (
        <div
          className={`map-center-cv-popup ${
            pendingCivicPhoto.isError
              ? 'error'
              : pendingCivicPhoto.isScanning
              ? 'scanning'
              : ''
          }`}
        >
          <div className="map-center-cv-header">
            <div className="map-center-cv-title">
              {pendingCivicPhoto.isError ? (
                <ShieldAlert size={17} className="cv-error-icon" />
              ) : pendingCivicPhoto.isScanning ? (
                <Loader2 size={16} className="spin-icon" />
              ) : (
                <ScanSearch size={16} />
              )}
              <span>
                {pendingCivicPhoto.isError
                  ? pendingCivicPhoto.errorTitle || 'UPLOAD REJECTED BY AI VISION'
                  : pendingCivicPhoto.isScanning
                  ? 'AI VISION ANALYZING FEATURES...'
                  : 'AI VISION VERIFIED HAZARD'}
              </span>
            </div>
            <div className="map-center-cv-actions">
              {pendingCivicPhoto.isError ? (
                <span className="cv-error-pill">
                  {pendingCivicPhoto.detectedObject || 'Rejected'}
                </span>
              ) : pendingCivicPhoto.isScanning ? (
                <span className="cv-scanning-pill">Realism & Severity Scan</span>
              ) : (
                pendingCivicPhoto.visionResult?.severity && (
                  <span className={`cv-sev-badge sev-${pendingCivicPhoto.visionResult.severity.toLowerCase()}`}>
                    {pendingCivicPhoto.visionResult.severity} ({pendingCivicPhoto.visionResult.severityScore}/100)
                  </span>
                )
              )}
              {onDismissPendingPhoto && (
                <button
                  type="button"
                  className="map-center-cv-close"
                  onClick={onDismissPendingPhoto}
                  title="Close popup"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          {pendingCivicPhoto.isError ? (
            <div className="map-center-cv-error-body">
              <img
                src={pendingCivicPhoto.previewUrl}
                alt="Rejected upload preview"
                className="map-center-cv-error-thumb"
              />
              <div className="map-center-cv-error-copy">
                <p>{pendingCivicPhoto.errorMessage}</p>
                {onDismissPendingPhoto && (
                  <button
                    type="button"
                    className="cv-error-ok-btn"
                    onClick={onDismissPendingPhoto}
                  >
                    OK, Choose Valid Photo
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="map-center-cv-stage">
                <div className="map-center-cv-img-wrap">
                  <img
                    src={pendingCivicPhoto.previewUrl}
                    alt="Uploaded civic hazard preview"
                    className="map-center-cv-img"
                  />
                  {pendingCivicPhoto.isScanning && <div className="cv-scan-laser" />}
                  {!pendingCivicPhoto.isScanning && pendingCivicPhoto.visionResult?.bbox && (
                    <div
                      className={`cv-bbox-overlay sev-${(pendingCivicPhoto.visionResult.severity || 'MEDIUM').toLowerCase()}`}
                      style={{
                        left: `${pendingCivicPhoto.visionResult.bbox.x * 100}%`,
                        top: `${pendingCivicPhoto.visionResult.bbox.y * 100}%`,
                        width: `${pendingCivicPhoto.visionResult.bbox.w * 100}%`,
                        height: `${pendingCivicPhoto.visionResult.bbox.h * 100}%`,
                      }}
                    >
                      <span className="cv-bbox-tag">
                        {pendingCivicPhoto.visionResult.category} • {pendingCivicPhoto.visionResult.confidence}%
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="map-center-cv-footer">
                {pendingCivicPhoto.isScanning ? (
                  <span>
                    Checking real-vs-fake scene, duplicate hash, defect position & severity...
                  </span>
                ) : (
                  <>
                    <span>
                      Detected: <strong>{pendingCivicPhoto.visionResult?.category || 'Civic Defect'}</strong> ({pendingCivicPhoto.visionResult?.confidence || 0}%) • Area: <strong>{pendingCivicPhoto.visionResult?.areaPercent || 0}%</strong>
                    </span>
                    <span className={`map-center-gps-tag ${pendingCivicPhoto.exifStatus?.found ? 'found' : 'manual'}`}>
                      <MapPin size={12} />
                      {pendingCivicPhoto.exifStatus?.found
                        ? 'GPS Auto-Pinned • Ready to Submit'
                        : 'Pin Location & Press Submit'}
                    </span>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Bottom-Left Hotspot Color Zones & Smart Pin Clustering Toggle Bar */}
      <div className="uber-ai-layer-bar">
        <button
          type="button"
          className={`ai-layer-pill ${showHotspots ? 'active-hotspot' : ''}`}
          onClick={() => setShowHotspots((prev) => !prev)}
          title="Toggle color-coded Dangerous vs Normal zones (DBSCAN)"
        >
          <Radar size={14} />
          <span>Hotspot Zones {showHotspots ? 'ON' : 'OFF'}</span>
        </button>

        {showHotspots && (
          <div className="zone-color-legend">
            <span className="zone-legend-item"><i className="zone-swatch danger"></i> Dangerous</span>
            <span className="zone-legend-item"><i className="zone-swatch caution"></i> Moderate</span>
            <span className="zone-legend-item"><i className="zone-swatch normal"></i> Normal</span>
          </div>
        )}

        <button
          type="button"
          className={`ai-layer-pill ${enableClustering ? 'active-cluster' : ''}`}
          onClick={() => setEnableClustering((prev) => !prev)}
          title="Toggle Smart Pin Clustering when zoomed out"
        >
          <Layers size={14} />
          <span>Smart Clusters {enableClustering ? 'ON' : 'OFF'}</span>
        </button>
      </div>

      {/* Bottom-Right Solar Auto-Theme Pill + Uber "Locate Me" Button */}
      <button
        type="button"
        className={`solar-theme-pill phase-${activeTheme}`}
        onClick={cycleThemeMode}
        title={`Solar Elevation: ${solarInfo.solarElevationDeg}° | Sunrise: ${solarInfo.sunrise} | Sunset: ${solarInfo.sunset} (Click to switch Auto/Day/Night)`}
      >
        {activeTheme === 'night' ? <Moon size={13} /> : <Sun size={13} />}
        <span>
          {activeTheme === 'night' ? 'Night' : 'Day'}
          {' • '}
          {themeOverride === 'auto' ? `Auto (${solarInfo.solarElevationDeg}°)` : 'Manual'}
        </span>
      </button>

      <button 
        type="button" 
        className="uber-locate-fab" 
        onClick={handleLocateMe}
        title="Find My Live Location"
      >
        <Crosshair size={22} />
      </button>

      <MapContainer 
        center={center} 
        zoom={14} 
        style={{ height: '100%', width: '100%' }}
        zoomControl={false}
        preferCanvas={true}
        inertiaDeceleration={2800}
        wheelPxPerZoomLevel={90}
        fadeAnimation={false}
      >
        <SmoothFlyTo center={center} />
        <MapInteractionController onMapClick={onMapClick} onZoomChange={setMapZoom} />
        <RecenterController userLocation={userLocation} triggerRecenter={triggerRecenter} />

        {/* Single HTTP/2 OSM CDN endpoint with large offscreen buffer so panning/zooming stays crisp */}
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
          keepBuffer={8}
          updateWhenZooming={false}
          updateWhenIdle={false}
          updateInterval={100}
          crossOrigin="anonymous"
        />

        {/* Vivid, borderless color-coded Hotspot Zones (Dangerous Red vs Normal Green) */}
        <HotspotColorFieldLayer reports={reports} hotspots={predictiveHotspots} enabled={showHotspots} />

        {/* Live User GPS Beacon (Google Maps / Swiggy Pulsing Dot) */}
        {userLocation && (
          <Marker position={[userLocation.lat, userLocation.lng]} icon={liveBeaconIcon}>
            <Popup>
              <div className="uber-user-popup">
                <strong>📍 You are here</strong>
                <p>Live GPS accuracy active</p>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Selected Location Target Pin (Drop Pin) */}
        {selectedLocation && (
          <Marker 
            position={[selectedLocation.lat, selectedLocation.lng]} 
            icon={selectedTargetIcon}
          >
            <Popup>
              <div className="uber-target-popup">
                <span className="target-tag">DISPATCH TARGET</span>
                <strong>{activeAddress || 'Selected Road Coordinates'}</strong>
                <span className="coords-sub">
                  {selectedLocation.lat.toFixed(5)}° N, {selectedLocation.lng.toFixed(5)}° E
                </span>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Real Civic Issues (Individual Status Pins or Smart Cluster Bubbles) */}
        {clusteredItems.map((entry) => {
          if (entry.type === 'cluster') {
            return <ClusterMarker key={entry.id} cluster={entry} />;
          }

          const report = entry.report;
          const lat = entry.lat;
          const lng = entry.lng;
          const id = report._id || report.id;

          return (
            <Marker 
              key={id} 
              position={[lat, lng]}
              icon={createStatusIcon(report.status, report.category)}
            >
              <Popup>
                <div className="uber-issue-card">
                  {report.photoUrl && (
                    <div className="uber-card-media">
                      <img src={report.photoUrl} alt="Civic defect proof" className="uber-evidence-img" />
                      {report.visionBBox && report.visionCategory && (
                        <div
                          className={`cv-bbox-overlay sev-${(report.visionSeverity || 'medium').toLowerCase()}`}
                          style={{
                            left: `${report.visionBBox.x * 100}%`,
                            top: `${report.visionBBox.y * 100}%`,
                            width: `${report.visionBBox.w * 100}%`,
                            height: `${report.visionBBox.h * 100}%`,
                          }}
                        >
                          <span className="cv-bbox-tag">
                            {report.visionCategory} • {report.visionConfidence}%
                          </span>
                        </div>
                      )}
                      <span className={`status-pill pill-${report.status?.toLowerCase().replace(' ', '-')}`}>
                        {report.status}
                      </span>
                    </div>
                  )}

                  <div className="uber-card-body">
                    <div className="uber-card-top">
                      <span className="uber-card-cat">{report.category}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        {(report.reportCount || 1) > 1 && (
                          <span className="merged-count-chip" title="Merged duplicate citizen reports">
                            <Layers size={10} /> ×{report.reportCount}
                          </span>
                        )}
                        <span className={`uber-urgency-badge ${report.urgency?.toLowerCase()}`}>
                          {report.urgency}
                        </span>
                      </div>
                    </div>

                    <h4 className="uber-card-address">
                      {report.address || `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`}
                    </h4>

                    <p className="uber-card-desc">{report.description}</p>

                    <div className="uber-card-meta">
                      <span>👤 {report.reportedBy?.name || 'Citizen'}</span>
                      <span>
                        📊 Impact: <strong>{report.publicImpactScore ?? report.priorityScore ?? 50}/100</strong> ({report.publicImpactLevel || 'MODERATE'})
                      </span>
                    </div>

                    {Array.isArray(report.mergedReports) && report.mergedReports.length > 0 && (
                      <div className="popup-supporting-box">
                        <div className="popup-supporting-title">
                          <Layers size={11} /> Supporting Citizen Reports (+{report.mergedReports.length})
                        </div>
                        <div className="popup-supporting-list">
                          {report.mergedReports.slice(-3).reverse().map((sup, idx) => (
                            <div key={idx} className="popup-supporting-item">
                              <div className="popup-supporting-meta">
                                <strong>{sup.reporterName || 'Citizen'}</strong>
                                {sup.similarityScore ? <span>{sup.similarityScore}% match</span> : null}
                              </div>
                              <p>{sup.description}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="uber-card-actions">
                      {currentUser?.role === 'admin' && report.status !== 'Resolved' && (
                        <>
                          {report.status === 'Open' && (
                            <button
                              type="button"
                              className="uber-btn in-progress"
                              onClick={() => onUpdateStatus(id, 'In Progress')}
                            >
                              Dispatch Crew
                            </button>
                          )}
                          <button
                            type="button"
                            className="uber-btn resolve"
                            onClick={() => onUpdateStatus(id, 'Resolved')}
                          >
                            Mark Done
                          </button>
                        </>
                      )}
                      {onDeleteReport && (currentUser?.role === 'admin' || (report.reportedBy?._id || report.reportedBy) === currentUser?.id) && (
                        <button
                          type="button"
                          className="uber-btn delete-popup-btn"
                          onClick={() => onDeleteReport(id)}
                          title="Delete this complaint"
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
}
