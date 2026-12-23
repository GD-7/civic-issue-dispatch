import React, { useState, useEffect } from 'react';
import {
  Camera,
  MapPin,
  Loader2,
  X,
  CheckCircle2,
  Navigation2,
  Sparkles,
  Layers,
  ScanSearch,
  ShieldAlert
} from 'lucide-react';
import { uploadImageToCloud, fetchAddressFromCoords, analyzeIssueDescription } from '../services/api';
import { extractGpsFromImage } from '../utils/exifGps';
import { analyzeCivicPhoto, preloadVisionModel, compressImageForUpload } from '../utils/civicVisionDetector';

const CATEGORIES = [
  { id: 'Pothole', label: 'Pothole', icon: '🕳️' },
  { id: 'Water Leak', label: 'Water Leak', icon: '💧' },
  { id: 'Streetlight', label: 'Streetlight', icon: '💡' },
  { id: 'Garbage', label: 'Garbage', icon: '🗑️' },
  { id: 'Drainage', label: 'Drainage', icon: '🌊' },
  { id: 'Other', label: 'Other', icon: '⚠️' }
];

const URGENCIES = ['LOW', 'MEDIUM', 'HIGH'];

export default function Sidebar({
  onAddReport,
  reports = [],
  onFocusLocation,
  currentUser,
  onOpenAuth,
  clickedLocation,
  setClickedLocation,
  onPendingPhotoChange
}) {
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [urgency, setUrgency] = useState('');
  const [location, setLocation] = useState(null);
  const [address, setAddress] = useState('');
  const [isResolvingAddress, setIsResolvingAddress] = useState(false);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const [exifStatus, setExifStatus] = useState(null);
  const [visionResult, setVisionResult] = useState(null);
  const [isScanningVision, setIsScanningVision] = useState(false);
  const [photoValidationAlert, setPhotoValidationAlert] = useState('');
  const [masterMatch, setMasterMatch] = useState(null);

  // Preload MobileNet CNN model in background so first photo validation is fast
  useEffect(() => {
    preloadVisionModel();
  }, []);

  // Live Collective Intelligence Check: detect if a nearby Master Issue already exists (GPS + Sentence Transformer + Photo dHash)
  useEffect(() => {
    if (!location || (!description.trim() && !visionResult?.imageHash)) {
      setMasterMatch(null);
      return;
    }
    if (description.trim().length < 6 && !visionResult?.imageHash) {
      setMasterMatch(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await analyzeIssueDescription({
          description: description.trim(),
          category,
          urgency,
          lat: location.lat,
          lng: location.lng,
          imageHash: visionResult?.imageHash || '',
        });
        if (!cancelled) {
          setMasterMatch(res?.nearbyDuplicate || null);
        }
      } catch {
        if (!cancelled) setMasterMatch(null);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [location, description, category, urgency, visionResult]);

  // Sync when user clicks anywhere on the live map
  useEffect(() => {
    if (clickedLocation) {
      setLocation(clickedLocation);
      resolveAddress(clickedLocation.lat, clickedLocation.lng);
    }
  }, [clickedLocation]);

  const resolveAddress = async (lat, lng) => {
    setIsResolvingAddress(true);
    try {
      const readable = await fetchAddressFromCoords(lat, lng);
      setAddress(readable);
    } catch {
      setAddress(`${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`);
    } finally {
      setIsResolvingAddress(false);
    }
  };

  // Handle browser geolocation
  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      const fallback = { lat: 26.1445, lng: 91.7362 };
      setLocation(fallback);
      resolveAddress(fallback.lat, fallback.lng);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setLocation(coords);
        if (setClickedLocation) setClickedLocation(coords);
        resolveAddress(coords.lat, coords.lng);
      },
      (err) => {
        console.warn('Geolocation warning, using campus center:', err.message);
        const lat = 26.1445 + (Math.random() - 0.5) * 0.02;
        const lng = 91.7362 + (Math.random() - 0.5) * 0.02;
        const fallback = { lat, lng };
        setLocation(fallback);
        if (setClickedLocation) setClickedLocation(fallback);
        resolveAddress(lat, lng);
      },
      { timeout: 7000 }
    );
  };

  const handlePhotoSelect = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';

    const previewUrl = URL.createObjectURL(file);
    setPhotoFile(file);
    setPhotoPreview(previewUrl);
    setExifStatus(null);
    setVisionResult(null);
    setPhotoValidationAlert('');
    setErrorMessage('');
    setIsScanningVision(true);

    // Immediately show centered map popup while AI analyzes realism, issue type, position & severity
    if (onPendingPhotoChange) {
      onPendingPhotoChange({
        previewUrl,
        isScanning: true,
        visionResult: null,
        exifStatus: null,
      });
    }

    // Run EXIF GPS Extraction & Computer Vision (CLIP Real-vs-Fake + Duplicate dHash + Severity) in parallel
    const [gps, cv] = await Promise.all([
      extractGpsFromImage(file),
      analyzeCivicPhoto(file, reports),
    ]);

    setIsScanningVision(false);

    // Reject fake/unrelated (e.g., trees, scenery, laptop) or duplicate pictures: show themed error popup (no backdrop fade)
    if (!cv || cv.isDuplicateImage || !cv.isValidCivicPhoto) {
      const alertMsg = cv?.validationError || 'Unable to verify a genuine civic issue in this photo. Please upload a clear civic hazard photo.';
      setPhotoValidationAlert(alertMsg);
      setErrorMessage(alertMsg);
      setVisionResult(null);
      if (onPendingPhotoChange) {
        onPendingPhotoChange({
          previewUrl,
          isScanning: false,
          isError: true,
          isDuplicateImage: Boolean(cv?.isDuplicateImage),
          errorTitle: cv?.isDuplicateImage ? 'DUPLICATE PHOTO DETECTED' : 'WRONG / NON-CIVIC PHOTO',
          errorMessage: alertMsg,
          detectedObject: cv?.detectedObject || 'Unverified Image',
          visionResult: null,
          exifStatus: null,
        });
      }
      return;
    }

    let nextExifStatus = { found: false };
    if (gps && Number.isFinite(gps.lat) && Number.isFinite(gps.lng)) {
      setLocation(gps);
      if (setClickedLocation) setClickedLocation(gps);
      if (onFocusLocation) onFocusLocation(gps);
      resolveAddress(gps.lat, gps.lng);
      nextExifStatus = { found: true, lat: gps.lat, lng: gps.lng };
    }
    setExifStatus(nextExifStatus);

    setVisionResult(cv);
    // Auto-populate category & urgency only if user hasn't picked them manually yet
    if (!category && cv.category) setCategory(cv.category);
    if (!urgency && cv.severity) setUrgency(cv.severity);

    // Verified genuine civic photo -> keep popup open with bounding box & metrics until Submit is pressed
    if (onPendingPhotoChange) {
      onPendingPhotoChange({
        previewUrl,
        isScanning: false,
        visionResult: cv,
        exifStatus: nextExifStatus,
      });
    }
  };

  const handleRemovePhoto = () => {
    setPhotoFile(null);
    setPhotoPreview(null);
    setExifStatus(null);
    setVisionResult(null);
    setPhotoValidationAlert('');
    setIsScanningVision(false);
    if (onPendingPhotoChange) onPendingPhotoChange(null);
  };

  const handleApplyVision = () => {
    if (!visionResult) return;
    setCategory(visionResult.category);
    setUrgency(visionResult.severity);
  };

  const handleSubmit = async () => {
    setErrorMessage('');
    setSubmitMessage('');

    if (!currentUser) {
      onOpenAuth();
      return;
    }

    if (photoValidationAlert) {
      setErrorMessage(photoValidationAlert);
      if (onPendingPhotoChange) {
        onPendingPhotoChange({
          previewUrl: photoPreview,
          isScanning: false,
          isError: true,
          errorTitle: 'INVALID EVIDENCE PHOTO',
          errorMessage: photoValidationAlert,
          detectedObject: 'Rejected Image',
          visionResult: null,
          exifStatus: null,
        });
      }
      return;
    }

    if (!category || !description.trim() || !urgency || !location) {
      setErrorMessage('Please select a category, fill description, urgency, and drop a location.');
      return;
    }

    setIsSubmitting(true);
    let uploadedPhotoUrl = '';

    try {
      // Step 1: Compress large camera photo & upload quickly to Cloudinary
      if (photoFile) {
        setIsUploadingPhoto(true);
        const optimizedFile = await compressImageForUpload(photoFile);
        uploadedPhotoUrl = await uploadImageToCloud(optimizedFile);
        setIsUploadingPhoto(false);
      }

      // Step 2: Submit issue to backend (runs Semantic Analysis + CV Multimodal Priority Fusion)
      const result = await onAddReport({
        category,
        description: description.trim(),
        urgency,
        lat: location.lat,
        lng: location.lng,
        address: address || `${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}`,
        photoUrl: uploadedPhotoUrl,
        visionCategory: visionResult?.category || '',
        visionConfidence: visionResult?.confidence || 0,
        visionSeverity: visionResult?.severity || '',
        visionSeverityScore: visionResult?.severityScore || 0,
        visionAreaPercent: visionResult?.areaPercent || 0,
        visionBBox: visionResult?.bbox || null,
        imageHash: visionResult?.imageHash || '',
        visionLabels: visionResult?.visionLabels || []
      });

      // Step 3: Show exact semantic merge or creation confirmation
      const msg = result?.merged
        ? result.message
        : 'Incident logged! Pinned to public live map & sent to city dispatch.';
      setSubmitMessage(msg);
      setTimeout(() => setSubmitMessage(''), 5000);

      setCategory('');
      setDescription('');
      setUrgency('');
      setLocation(null);
      setAddress('');
      setPhotoFile(null);
      setPhotoPreview(null);
      setExifStatus(null);
      setVisionResult(null);
      setPhotoValidationAlert('');
      setMasterMatch(null);
      if (onPendingPhotoChange) onPendingPhotoChange(null);
      if (setClickedLocation) setClickedLocation(null);

    } catch (err) {
      setErrorMessage(err.message || 'Failed to submit report. Please try again.');
    } finally {
      setIsSubmitting(false);
      setIsUploadingPhoto(false);
    }
  };

  const isReady = category && description.trim() && urgency && location && !photoValidationAlert && !isScanningVision;

  return (
    <div className="sidebar-content scrollbar-hide">
      <div className="sidebar-header">
        <div className="header-pill-tag">
          <Sparkles size={12} /> SMART SEMANTIC DISPATCH
        </div>
        <h2>FILE A CIVIC REPORT</h2>
        <p>
          Spotted a road defect, pipe leak, or electrical hazard? Drop a pin on the live map or tap <strong>My Location</strong>.
        </p>
      </div>

      {errorMessage && (
        <div className="sidebar-alert error">
          <span>{errorMessage}</span>
        </div>
      )}

      {submitMessage && (
        <div className="sidebar-alert success">
          <CheckCircle2 size={18} className="shrink-0" />
          <span>{submitMessage}</span>
        </div>
      )}

      {/* Category Selection */}
      <div className="form-group">
        <label className="form-label">CATEGORY *</label>
        <div className="category-grid">
          {CATEGORIES.map(c => (
            <button
              key={c.id}
              type="button"
              className={`category-btn ${category === c.id ? 'selected' : ''}`}
              onClick={() => setCategory(c.id)}
            >
              <span>{c.icon}</span> {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Description */}
      <div className="form-group">
        <label className="form-label">ISSUE DESCRIPTION *</label>
        <textarea 
          placeholder="e.g. Deep crater near school gate causing bikes to skid."
          value={description}
          onChange={e => setDescription(e.target.value)}
          rows={3}
        />
      </div>

      {/* Urgency */}
      <div className="form-group">
        <label className="form-label">PRIORITY / URGENCY *</label>
        <div className="urgency-grid">
          {URGENCIES.map(u => (
            <button
              key={u}
              type="button"
              className={`urgency-btn ${urgency === u ? `selected selected-${u.toLowerCase()}` : ''}`}
              onClick={() => setUrgency(u)}
            >
              {u}
            </button>
          ))}
        </div>
      </div>

      {/* Human-Readable Location Card */}
      <div className="form-group">
        <label className="form-label">INCIDENT LOCATION (REVERSE GEOCODED) *</label>
        <div className="uber-address-card">
          <div className="address-card-icon">
            <MapPin size={20} className={location ? 'text-primary' : 'text-muted'} />
          </div>
          <div className="address-card-content">
            {isResolvingAddress ? (
              <span className="resolving-text">
                <Loader2 size={13} className="animate-spin inline" /> Pinpointing street address...
              </span>
            ) : address ? (
              <>
                <strong className="address-bold">{address}</strong>
                <span className="address-coords-sub">
                  GPS: {location.lat.toFixed(5)}° N, {location.lng.toFixed(5)}° E
                </span>
              </>
            ) : (
              <span className="address-placeholder">
                No location selected — tap on the map or click below.
              </span>
            )}
          </div>
        </div>

        <button 
          type="button" 
          className="btn btn-primary location-action-btn" 
          onClick={handleUseMyLocation}
        >
          <Navigation2 size={16} /> PIN MY CURRENT LOCATION
        </button>
      </div>

      {/* Photo Attachment (Cloudinary + Auto EXIF GPS) */}
      <div className="form-group">
        <label className="form-label">EVIDENCE PHOTO (AUTO GPS + CLOUDINARY CDN)</label>
        
        {photoPreview ? (
          <div className="photo-preview-wrapper">
            <div className="cv-photo-stage">
              <img src={photoPreview} alt="Issue preview" className="photo-thumbnail" />
              {visionResult?.bbox && (
                <div
                  className={`cv-bbox-overlay sev-${visionResult.severity.toLowerCase()}`}
                  style={{
                    left: `${visionResult.bbox.x * 100}%`,
                    top: `${visionResult.bbox.y * 100}%`,
                    width: `${visionResult.bbox.w * 100}%`,
                    height: `${visionResult.bbox.h * 100}%`,
                  }}
                >
                  <span className="cv-bbox-tag">
                    {visionResult.category} • {visionResult.confidence}%
                  </span>
                </div>
              )}
            </div>

            {isScanningVision && (
              <div className="cv-vision-card scanning">
                <Loader2 size={13} className="spin-icon" />
                <span>AI Vision verifying authenticity, duplicates & severity...</span>
              </div>
            )}

            {photoValidationAlert && !isScanningVision && (
              <div className="cv-validation-alert">
                <ShieldAlert size={15} className="shrink-0" />
                <div>
                  <strong>Upload Rejected by AI Vision</strong>
                  <p>{photoValidationAlert}</p>
                </div>
              </div>
            )}

            {visionResult && !isScanningVision && !photoValidationAlert && (
              <div className="cv-vision-card">
                <div className="cv-vision-top">
                  <span className="cv-vision-title">
                    <ScanSearch size={13} /> AI Vision Detection
                  </span>
                  <span className={`cv-sev-badge sev-${visionResult.severity.toLowerCase()}`}>
                    {visionResult.severity} ({visionResult.severityScore}/100)
                  </span>
                </div>
                <div className="cv-vision-meta">
                  <span>
                    Defect: <strong>{visionResult.category}</strong> ({visionResult.confidence}%) • Area: <strong>{visionResult.areaPercent}%</strong>
                  </span>
                  {(category !== visionResult.category || urgency !== visionResult.severity) && (
                    <button
                      type="button"
                      className="cv-apply-btn"
                      onClick={handleApplyVision}
                    >
                      Apply
                    </button>
                  )}
                </div>
              </div>
            )}

            {exifStatus && (
              <div className={`exif-status-pill ${exifStatus.found ? 'found' : 'missing'}`}>
                <MapPin size={12} className="shrink-0" />
                {exifStatus.found ? (
                  <span>
                    Photo GPS detected ({exifStatus.lat.toFixed(4)}°, {exifStatus.lng.toFixed(4)}°) — map pin auto-updated!
                  </span>
                ) : (
                  <div className="exif-missing-content">
                    <span>
                      This image file has no GPS tags inside (WhatsApp/downloaded images strip location).
                    </span>
                    {!location && (
                      <button
                        type="button"
                        className="exif-fallback-gps-btn"
                        onClick={handleUseMyLocation}
                      >
                        Pin Current GPS Instead
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            <button type="button" className="photo-remove-btn" onClick={handleRemovePhoto}>
              <X size={14} /> Remove Photo
            </button>
          </div>
        ) : (
          <label className="photo-upload-dropzone">
            <input 
              type="file" 
              accept="image/*,.heic,.heif" 
              onChange={handlePhotoSelect} 
              style={{ display: 'none' }} 
            />
            <Camera size={22} />
            <div className="dropzone-text">
              <strong>Tap to upload photo</strong>
              <span>Supports any JPEG, PNG (auto-pins if camera GPS exists)</span>
            </div>
          </label>
        )}
      </div>

      {/* Collective Intelligence: Live Master Issue Duplicate Match Banner (only shows when match is found nearby) */}
      {masterMatch && (
        <div className="master-match-banner">
          <div className="master-match-top">
            <span className="master-match-title">
              <Layers size={14} /> MASTER ISSUE MATCH (#{masterMatch.id.toString().slice(-5)})
            </span>
            <span className="master-match-sim">{masterMatch.similarityPercent}% Match</span>
          </div>
          <p className="master-match-desc">
            Active <strong>{masterMatch.category}</strong> already reported <strong>{masterMatch.gpsDistanceMeters}m away</strong> (×{masterMatch.reportCount} citizen{masterMatch.reportCount > 1 ? 's' : ''}, Public Impact <strong>{masterMatch.publicImpactScore}/100</strong>). Submitting will merge your evidence into this Master Issue instead of creating a duplicate!
          </p>
          {masterMatch.matchSignals?.length > 0 && (
            <div className="master-match-signals">
              {masterMatch.matchSignals.map((sig) => (
                <span key={sig} className="master-signal-pill">{sig}</span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Submit Button */}
      <button 
        type="button"
        className={`btn submit-btn ${isReady ? 'ready' : ''}`}
        onClick={handleSubmit}
        disabled={isSubmitting || isUploadingPhoto || isScanningVision || Boolean(photoValidationAlert)}
      >
        {isUploadingPhoto ? (
          <span className="btn-spinner"><Loader2 className="animate-spin" size={18} /> Uploading photo to Cloudinary...</span>
        ) : isSubmitting ? (
          <span className="btn-spinner"><Loader2 className="animate-spin" size={18} /> Analyzing & Saving to MongoDB...</span>
        ) : !currentUser ? (
          'SIGN IN TO DISPATCH REPORT'
        ) : (
          'DISPATCH REPORT TO CITY'
        )}
      </button>
    </div>
  );
}
