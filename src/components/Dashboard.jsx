import React, { useState, useEffect, useMemo } from 'react';
import {
  CheckCircle,
  Clock,
  AlertTriangle,
  ExternalLink,
  Filter,
  MapPin,
  Search,
  Brain,
  Trash2,
  Layers,
  X,
  Loader2,
  Radar
} from 'lucide-react';
import { semanticSearchIssues } from '../services/api';
import { detectPredictiveHotspots } from '../utils/hotspotDbscan';

export default function Dashboard({ reports, onUpdateStatus, onDeleteReport, currentUser, onOpenAuth }) {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('priority'); // 'priority' or 'newest'
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [isSearching, setIsSearching] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [expandedMasterId, setExpandedMasterId] = useState(null);

  // Debounced Semantic Search across all civic issues
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults(null);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await semanticSearchIssues(trimmed);
        if (!cancelled) {
          setSearchResults(res);
        }
      } catch {
        // Fallback to client-side filtering if offline
        if (!cancelled) {
          const q = trimmed.toLowerCase();
          setSearchResults(
            reports.filter((r) =>
              `${r.category} ${r.description} ${r.address || ''}`.toLowerCase().includes(q)
            )
          );
        }
      } finally {
        if (!cancelled) setIsSearching(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, reports]);

  // Stats calculation (Master Issues + Collective Citizen Impact)
  const totalCount = reports.length;
  const totalCitizenReports = reports.reduce((sum, r) => sum + (r.reportCount || 1), 0);
  const duplicatesMerged = Math.max(0, totalCitizenReports - totalCount);
  const highImpactCount = reports.filter(
    (r) => r.status !== 'Resolved' && ((r.publicImpactScore ?? r.priorityScore ?? 50) >= 58 || r.urgency === 'HIGH')
  ).length;
  const resolvedCount = reports.filter(r => r.status === 'Resolved').length;

  // DBSCAN Predictive Hotspot Intelligence across all historical + active incidents
  const hotspots = useMemo(() => detectPredictiveHotspots(reports, 280, 2), [reports]);

  const sourceList = searchResults !== null ? searchResults : reports;

  // Filtered & sorted reports
  const filteredReports = sourceList
    .filter(r => {
      const matchesStatus = statusFilter === 'ALL' || r.status === statusFilter;
      const matchesCategory = categoryFilter === 'ALL' || r.category === categoryFilter;
      return matchesStatus && matchesCategory;
    })
    .slice()
    .sort((a, b) => {
      if (searchResults !== null) {
        return (b.semanticMatchPercent || 0) - (a.semanticMatchPercent || 0);
      }
      if (sortBy === 'priority') {
        return (b.priorityScore ?? 50) - (a.priorityScore ?? 50);
      }
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

  const handleDeleteClick = async (id) => {
    if (!onDeleteReport) return;
    setDeletingId(id);
    try {
      await onDeleteReport(id);
    } finally {
      setDeletingId(null);
    }
  };

  const categories = ['ALL', 'Pothole', 'Water Leak', 'Streetlight', 'Garbage', 'Drainage', 'Other'];

  return (
    <div className="dashboard-container">
      <div className="dashboard-header">
        <div>
          <span className="dashboard-subtag">MUNICIPAL OPERATIONS COMMAND • SEMANTIC NLP TRIAGE</span>
          <h2>Dispatch Operations Dashboard</h2>
          <p className="dashboard-subtitle">
            Real-time urban intake with semantic duplicate merging, AI priority scoring, and meaning-based search
          </p>
        </div>

        {!currentUser && (
          <button className="btn btn-primary" onClick={onOpenAuth}>
            Sign In as Municipal Official
          </button>
        )}
      </div>

      {/* KPI Stats Overview */}
      <div className="dashboard-stats-grid">
        <div className="stat-card">
          <div className="stat-icon total"><AlertTriangle size={22} /></div>
          <div className="stat-info">
            <span className="stat-value">{totalCount}</span>
            <span className="stat-label">Master Incidents</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon open"><Layers size={22} /></div>
          <div className="stat-info">
            <span className="stat-value">{totalCitizenReports}</span>
            <span className="stat-label">Total Citizen Reports</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon progress"><Brain size={22} /></div>
          <div className="stat-info">
            <span className="stat-value">{duplicatesMerged}</span>
            <span className="stat-label">Duplicates Merged ({highImpactCount} High Impact)</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon resolved"><CheckCircle size={22} /></div>
          <div className="stat-info">
            <span className="stat-value">{resolvedCount}</span>
            <span className="stat-label">Repaired / Resolved</span>
          </div>
        </div>
      </div>

      {/* Predictive Civic Hotspots (DBSCAN) */}
      {hotspots.length > 0 && (
        <div className="hotspots-panel">
          <div className="hotspots-panel-header">
            <span className="hotspots-panel-title">
              <Radar size={16} /> Predictive Civic Hotspots (DBSCAN Density Clustering)
            </span>
            <span className="hotspots-panel-sub">
              {hotspots.length} recurring failure zone{hotspots.length > 1 ? 's' : ''} detected within 280m radius
            </span>
          </div>
          <div className="hotspots-cards-grid">
            {hotspots.slice(0, 3).map((hs) => (
              <div key={hs.id} className={`hotspot-zone-card risk-${hs.riskLevel.toLowerCase()}`}>
                <div className="hotspot-zone-top">
                  <strong>{hs.dominantCategory} Corridor</strong>
                  <span className={`hotspot-risk-badge risk-${hs.riskLevel.toLowerCase()}`}>
                    {hs.riskLevel} • {hs.riskScore}/100
                  </span>
                </div>
                <span className="hotspot-zone-addr">📍 {hs.sampleAddress}</span>
                <span className="hotspot-zone-stats">
                  {hs.issueCount} incidents ({hs.totalReports} reports) • {hs.activeCount} open / {hs.resolvedCount} past fixed
                </span>
                <span className="hotspot-zone-rec">🛠️ {hs.recommendation}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Semantic Search Bar */}
      <div className="semantic-search-bar">
        <div className="semantic-search-input-wrap">
          <Brain size={16} className="semantic-search-brain" />
          <Search size={15} className="semantic-search-icon" />
          <input
            type="text"
            placeholder="Semantic Search by meaning (e.g. 'flooded road', 'dark lamp', 'broken pipe', 'school hazard')..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {isSearching && <Loader2 size={15} className="spin-icon text-primary" />}
          {searchQuery && (
            <button
              type="button"
              className="semantic-clear-btn"
              onClick={() => setSearchQuery('')}
              title="Clear semantic search"
            >
              <X size={14} />
            </button>
          )}
        </div>
        {searchResults !== null && (
          <span className="semantic-results-count">
            Found {filteredReports.length} semantic match{filteredReports.length === 1 ? '' : 'es'}
          </span>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="dashboard-toolbar">
        <div className="filter-group">
          <span className="filter-label"><Filter size={14} /> Filter Status:</span>
          {['ALL', 'Open', 'In Progress', 'Resolved'].map(status => (
            <button
              key={status}
              type="button"
              className={`filter-pill ${statusFilter === status ? 'active' : ''}`}
              onClick={() => setStatusFilter(status)}
            >
              {status}
            </button>
          ))}
        </div>

        <div className="filter-group">
          <span className="filter-label">Category:</span>
          <select 
            className="filter-select"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            {categories.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <span className="filter-label" style={{ marginLeft: '0.5rem' }}>Sort:</span>
          <select
            className="filter-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            <option value="priority">AI Priority (High → Low)</option>
            <option value="newest">Newest First</option>
          </select>
        </div>
      </div>

      {/* Reports Table with Readable Street Addresses & Per-Row Delete */}
      <div className="reports-table-container">
        <table>
          <thead>
            <tr>
              <th>Ticket ID</th>
              <th>Photo</th>
              <th>Category</th>
              <th>AI Priority</th>
              <th>Street Address</th>
              <th>Description & Insights</th>
              <th>Reported By</th>
              <th>Status</th>
              <th>Dispatch Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredReports.length === 0 ? (
              <tr>
                <td colSpan="9" style={{ textAlign: 'center', padding: '3.5rem', color: '#9CA3AF' }}>
                  No civic tickets found matching selected criteria.
                </td>
              </tr>
            ) : (
              filteredReports.map(report => {
                const id = report._id || report.id;
                const lat = report.location?.coordinates ? report.location.coordinates[1] : report.lat;
                const lng = report.location?.coordinates ? report.location.coordinates[0] : report.lng;
                const reporterName = report.reportedBy?.name || 'Citizen';
                const displayAddress = report.address || (lat ? `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E` : '—');
                const reportCount = report.reportCount || 1;
                const priorityScore = report.priorityScore ?? 50;
                const impactScore = report.publicImpactScore ?? priorityScore;
                const impactLevel = report.publicImpactLevel || (impactScore >= 78 ? 'CRITICAL' : impactScore >= 58 ? 'HIGH' : 'MODERATE');
                const supportingList = Array.isArray(report.mergedReports) ? report.mergedReports : [];
                const isExpanded = expandedMasterId === id;
                const isDeletingThis = deletingId === id;

                return (
                  <React.Fragment key={id}>
                    <tr>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <code className="report-id">#{id.toString().slice(-5)}</code>
                          {reportCount > 1 && (
                            <button
                              type="button"
                              className="merged-count-chip merged-toggle-btn"
                              onClick={() => setExpandedMasterId(isExpanded ? null : id)}
                              title="Click to inspect supporting citizen reports merged into this master issue"
                            >
                              <Layers size={10} /> ×{reportCount} {isExpanded ? '▾' : '▸'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td>
                        {report.photoUrl ? (
                          <a href={report.photoUrl} target="_blank" rel="noopener noreferrer" className="photo-table-thumb" title="View Full Evidence">
                            <img src={report.photoUrl} alt="Evidence" />
                            <ExternalLink size={10} className="external-thumb-icon" />
                          </a>
                        ) : (
                          <span className="no-photo-text">No photo</span>
                        )}
                      </td>
                      <td>
                        <span className="category-cell-text">
                          {report.category}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                          <span className={`badge badge-${report.urgency?.toLowerCase()}`}>
                            {report.urgency}
                          </span>
                          <span className={`impact-score-pill impact-${impactLevel.toLowerCase()}`}>
                            Impact {impactScore}/100 • {impactLevel}
                          </span>
                        </div>
                      </td>
                      <td className="address-table-cell">
                        <div className="address-flex-item">
                          <MapPin size={14} className="text-primary inline shrink-0" />
                          <div>
                            <strong className="address-street-text">{displayAddress}</strong>
                            {lat && (
                              <span className="coords-micro-sub">
                                {lat.toFixed(4)}, {lng.toFixed(4)}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="table-description-cell" title={report.description}>
                        <div className="desc-main-line">{report.description}</div>
                        {report.semanticMatchPercent !== undefined && (
                          <span className="semantic-match-badge">
                            {report.semanticMatchPercent}% semantic match
                          </span>
                        )}
                        {report.visionCategory && (
                          <div className="table-semantic-tags">
                            <span className="cv-table-badge">
                              CV: {report.visionCategory} ({report.visionSeverity || 'MEDIUM'} • {report.visionAreaPercent || 0}% area)
                            </span>
                          </div>
                        )}
                        {report.semanticTags?.length > 0 && (
                          <div className="table-semantic-tags">
                            {report.semanticTags.slice(0, 2).map((tag) => (
                              <span key={tag} className="semantic-tag-micro">{tag}</span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: '0.85rem', whiteSpace: 'nowrap' }}>
                        👤 {reporterName}
                      </td>
                      <td>
                        <span className={`badge badge-${report.status?.toLowerCase().replace(' ', '-')}`}>
                          {report.status}
                        </span>
                      </td>
                      <td>
                        <div className="table-action-btns">
                          {report.status === 'Resolved' ? (
                            <span className="resolved-check"><CheckCircle size={14} /> Resolved</span>
                          ) : currentUser?.role === 'admin' ? (
                            <>
                              {report.status === 'Open' && (
                                <button 
                                  type="button"
                                  className="btn btn-secondary action-sm-btn"
                                  onClick={() => onUpdateStatus(id, 'In Progress')}
                                >
                                  Dispatch Crew
                                </button>
                              )}
                              <button 
                                type="button"
                                className="btn btn-primary action-sm-btn"
                                onClick={() => onUpdateStatus(id, 'Resolved')}
                              >
                                Mark Done
                              </button>
                            </>
                          ) : (
                            <span className="official-only-chip" title="Only Municipal Officials can dispatch or resolve tickets">
                              {report.status === 'In Progress' ? 'Crew Dispatched' : 'Official Review Only'}
                            </span>
                          )}

                          {(currentUser?.role === 'admin' ||
                            (report.reportedBy?._id || report.reportedBy) === currentUser?.id) && (
                            <button
                              type="button"
                              className="delete-row-btn"
                              onClick={() => handleDeleteClick(id)}
                              disabled={isDeletingThis}
                              title="Delete this complaint"
                            >
                              {isDeletingThis ? <Loader2 size={14} className="spin-icon" /> : <Trash2 size={14} />}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {isExpanded && supportingList.length > 0 && (
                      <tr className="supporting-reports-drawer-row">
                        <td colSpan="9">
                          <div className="supporting-reports-drawer">
                            <div className="supporting-drawer-header">
                              <strong>
                                <Layers size={14} /> Master Issue #{id.toString().slice(-5)} — {supportingList.length} Supporting Citizen Report{supportingList.length > 1 ? 's' : ''} Merged
                              </strong>
                              <span>Combined Public Impact: {impactScore}/100 ({impactLevel})</span>
                            </div>
                            <div className="supporting-drawer-grid">
                              {supportingList.map((sup, sIdx) => (
                                <div key={sIdx} className="supporting-card-mini">
                                  <div className="supporting-card-top">
                                    <strong>👤 {sup.reporterName || 'Citizen'}</strong>
                                    <span className="supporting-sim-badge">{sup.similarityScore || 0}% Match</span>
                                  </div>
                                  <p className="supporting-card-desc">{sup.description}</p>
                                  <div className="supporting-card-signals">
                                    {Array.isArray(sup.matchSignals) && sup.matchSignals.length > 0
                                      ? sup.matchSignals.map((sig) => (
                                          <span key={sig} className="master-signal-pill">{sig}</span>
                                        ))
                                      : (
                                        <>
                                          {sup.gpsDistanceMeters !== undefined && (
                                            <span className="master-signal-pill">GPS {sup.gpsDistanceMeters}m</span>
                                          )}
                                          {sup.semanticSimilarity ? (
                                            <span className="master-signal-pill">Meaning {sup.semanticSimilarity}%</span>
                                          ) : null}
                                          {sup.photoSimilarity ? (
                                            <span className="master-signal-pill">Photo {sup.photoSimilarity}%</span>
                                          ) : null}
                                        </>
                                      )}
                                  </div>
                                  {sup.photoUrl && (
                                    <a href={sup.photoUrl} target="_blank" rel="noopener noreferrer" className="supporting-photo-link">
                                      View Supporting Photo <ExternalLink size={11} />
                                    </a>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
