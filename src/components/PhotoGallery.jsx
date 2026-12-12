import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Clock,
  Download,
  ExternalLink,
  ImageOff,
  RefreshCw,
  ScanFace,
  Square,
  X,
} from 'lucide-react';
import Lightbox from './Lightbox.jsx';

const BATCH_SIZE = 24;
const DOWNLOAD_STAGGER_MS = 650;
const IFRAME_CLEANUP_MS = 60000;

function compareMatchesTimeAsc(a, b) {
  const aHasT = typeof a.t === 'number';
  const bHasT = typeof b.t === 'number';
  if (aHasT && bHasT && a.t !== b.t) {
    return a.t - b.t;
  }
  if (aHasT !== bHasT) {
    return aHasT ? -1 : 1;
  }
  const aIdx = typeof a.idx === 'number' ? a.idx : 0;
  const bIdx = typeof b.idx === 'number' ? b.idx : 0;
  return aIdx - bIdx;
}

function getDriveDownloadUrl(id) {
  return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    id
  )}&export=download&confirm=t`;
}

function PhotoCard({
  match,
  index,
  selectMode,
  isSelected,
  onToggleSelect,
  onOpen,
}) {
  const [retrySeed, setRetrySeed] = useState(0);
  const [failed, setFailed] = useState(false);

  const thumbUrl = `https://drive.google.com/thumbnail?id=${encodeURIComponent(
    match.id
  )}&sz=w1000${retrySeed > 0 ? `&retry=${retrySeed}` : ''}`;
  const downloadUrl = getDriveDownloadUrl(match.id);
  const driveViewUrl = `https://drive.google.com/file/d/${encodeURIComponent(match.id)}/view`;

  return (
    <article
      className={`group relative bg-[#111111] rounded-xl overflow-hidden border transition-all ${
        selectMode && isSelected
          ? 'border-white ring-2 ring-white/40'
          : 'border-white/10 hover:border-white/30'
      }`}
    >
      <div className="aspect-[4/5] bg-[#0B0B0B] relative overflow-hidden">
        {failed ? (
          <div
            onClick={selectMode ? () => onToggleSelect(match.id) : undefined}
            className={`w-full h-full flex flex-col items-center justify-center p-4 text-center ${
              selectMode ? 'cursor-pointer' : ''
            }`}
          >
            <ImageOff className="w-6 h-6 text-[#71717A] mb-2" />
            <p className="text-xs text-[#A1A1AA] mb-3">Preview unavailable</p>
            {!selectMode && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFailed(false);
                    setRetrySeed((s) => s + 1);
                  }}
                  className="min-h-[42px] px-3 bg-[#1A1A1A] hover:bg-[#242424] border border-white/12 rounded-lg text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-white" />
                  <span>Retry</span>
                </button>
                <a
                  href={driveViewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-3 bg-[#1A1A1A] hover:bg-[#242424] border border-white/12 rounded-lg text-xs font-medium text-white flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open</span>
                </a>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => (selectMode ? onToggleSelect(match.id) : onOpen(index))}
            aria-pressed={selectMode ? isSelected : undefined}
            aria-label={
              selectMode
                ? `${isSelected ? 'Deselect' : 'Select'} photo ${index + 1}`
                : `Open photo ${index + 1}`
            }
            className="w-full h-full block text-left cursor-pointer"
          >
            <img
              src={thumbUrl}
              alt={`Matched event photo ${index + 1}`}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setFailed(true)}
              className={`w-full h-full object-cover transition-transform duration-300 ${
                selectMode ? '' : 'group-hover:scale-[1.02]'
              }`}
            />
          </button>
        )}

        {/* Selection checkbox in select mode */}
        {selectMode && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-2.5 right-2.5 w-7 h-7 rounded-full border flex items-center justify-center transition-colors ${
              isSelected
                ? 'bg-white border-white text-black'
                : 'bg-black/70 border-white/35 text-transparent'
            }`}
          >
            <Check className="w-4 h-4 stroke-[2.5]" />
          </span>
        )}

        {/* One-click direct download button (normal mode only) */}
        {!selectMode && (
          <a
            href={downloadUrl}
            download
            referrerPolicy="no-referrer"
            aria-label={`Download original photo ${index + 1}`}
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-2.5 right-2.5 min-h-[42px] min-w-[42px] bg-black/75 hover:bg-white text-white hover:text-black border border-white/20 hover:border-white backdrop-blur-xs rounded-full flex items-center justify-center transition-colors"
          >
            <Download className="w-4 h-4" />
          </a>
        )}
      </div>
    </article>
  );
}

export default function PhotoGallery({
  matches,
  totalIndexed,
  scannedFaces = 1,
  matchMode = 'any',
  onScanAgain,
}) {
  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [sortOrder, setSortOrder] = useState('oldest');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });

  const batchCancelRef = useRef(false);
  const activeIframesRef = useRef([]);
  const cleanupTimersRef = useRef([]);

  // Guarantee scrolling is unlocked and starts at top when results open
  useEffect(() => {
    document.body.style.overflow = '';
    document.documentElement.style.overflow = '';
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const iframesRef = activeIframesRef;
    const timersRef = cleanupTimersRef;
    return () => {
      batchCancelRef.current = true;
      timersRef.current.forEach((timerId) => clearTimeout(timerId));
      timersRef.current = [];
      iframesRef.current.forEach((iframe) => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      });
      iframesRef.current = [];
    };
  }, []);

  const sortedMatches = useMemo(() => {
    const copy = [...matches];
    if (sortOrder === 'newest') {
      copy.sort((a, b) => compareMatchesTimeAsc(b, a));
    } else if (sortOrder === 'best') {
      copy.sort((a, b) => (b.score - a.score) || compareMatchesTimeAsc(a, b));
    } else {
      copy.sort(compareMatchesTimeAsc);
    }
    return copy;
  }, [matches, sortOrder]);

  const visibleMatches = sortedMatches.slice(0, visibleCount);
  const remaining = Math.max(0, sortedMatches.length - visibleCount);
  const allSelected = sortedMatches.length > 0 && selectedIds.size === sortedMatches.length;

  function toggleSelectMode() {
    if (batchDownloading) {
      batchCancelRef.current = true;
    }
    setSelectMode((prev) => {
      if (prev) {
        setSelectedIds(new Set());
      }
      return !prev;
    });
  }

  function handleToggleSelect(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function handleSelectAll() {
    setSelectedIds(new Set(sortedMatches.map((m) => m.id)));
  }

  function handleClearSelection() {
    setSelectedIds(new Set());
  }

  function triggerSingleAnchorDownload(id) {
    const link = document.createElement('a');
    link.href = getDriveDownloadUrl(id);
    link.download = '';
    link.referrerPolicy = 'no-referrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  function triggerIframeDownload(id) {
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.referrerPolicy = 'no-referrer';
    iframe.src = getDriveDownloadUrl(id);
    document.body.appendChild(iframe);
    activeIframesRef.current.push(iframe);

    const timerId = setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
      activeIframesRef.current = activeIframesRef.current.filter((el) => el !== iframe);
      cleanupTimersRef.current = cleanupTimersRef.current.filter((t) => t !== timerId);
    }, IFRAME_CLEANUP_MS);
    cleanupTimersRef.current.push(timerId);
  }

  async function startBatchDownload(idsToDownload) {
    if (idsToDownload.length === 0 || batchDownloading) return;

    if (idsToDownload.length === 1) {
      triggerSingleAnchorDownload(idsToDownload[0]);
      return;
    }

    batchCancelRef.current = false;
    setBatchDownloading(true);
    setBatchProgress({ current: 0, total: idsToDownload.length });

    for (let i = 0; i < idsToDownload.length; i++) {
      if (batchCancelRef.current) break;
      setBatchProgress({ current: i + 1, total: idsToDownload.length });
      triggerIframeDownload(idsToDownload[i]);

      if (i < idsToDownload.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_STAGGER_MS));
      }
    }

    setBatchDownloading(false);
  }

  function handleDownloadSelected() {
    const idsToDownload = sortedMatches.filter((m) => selectedIds.has(m.id)).map((m) => m.id);
    startBatchDownload(idsToDownload);
  }

  function handleDownloadAll() {
    const idsToDownload = sortedMatches.map((m) => m.id);
    startBatchDownload(idsToDownload);
  }

  return (
    <div className="min-h-dvh w-full bg-[#000000] text-[#FFFFFF] flex flex-col">
      {/* Sticky header */}
      <header className="sticky top-0 z-30 bg-[#000000]/90 backdrop-blur-md border-b border-white/10 px-3.5 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 sm:px-6 sm:py-3">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/cosc-logo.jpg"
              alt="COSC Logo"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg object-cover border border-white/10 shrink-0"
            />
            <div className="min-w-0">
              <p className="font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.16em] text-[#A1A1AA] truncate">
                Built by COSC
              </p>
              <h1 className="font-mono text-[11px] sm:text-xs text-[#A1A1AA] truncate">
                <span className="font-semibold text-white">
                  {matches.length} {matches.length === 1 ? 'Photo' : 'Photos'}
                </span>
                <span>
                  {' '}
                  · {totalIndexed} total
                  {scannedFaces > 1
                    ? ` · ${scannedFaces} faces${matchMode === 'all' ? ' (together)' : ''}`
                    : ''}
                </span>
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {matches.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectMode}
                disabled={batchDownloading}
                className={`min-h-[40px] sm:min-h-[42px] px-3 sm:px-4 border rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap ${
                  selectMode
                    ? 'bg-white border-white text-black'
                    : 'bg-[#141414] hover:bg-[#1E1E1E] border-white/12 text-white'
                }`}
              >
                {selectMode ? (
                  <X className="w-4 h-4" />
                ) : (
                  <CheckSquare className="w-4 h-4 text-white" />
                )}
                <span>{selectMode ? 'Done' : 'Select'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onScanAgain}
              className="min-h-[40px] sm:min-h-[42px] px-3 sm:px-4 bg-white hover:bg-[#E5E5E5] text-black font-semibold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <ScanFace className="w-4 h-4" />
              <span className="sm:hidden">Scan</span>
              <span className="hidden sm:inline">Scan Again</span>
            </button>
          </div>
        </div>
      </header>

      <main
        className={`max-w-6xl w-full mx-auto flex-1 px-3.5 py-4 sm:px-6 sm:py-6 ${
          selectMode ? 'pb-44 sm:pb-36' : 'pb-[max(1.5rem,env(safe-area-inset-bottom))]'
        }`}
      >
        {matches.length === 0 ? (
          <div className="max-w-md mx-auto my-12 bg-[#0D0D0D] border border-white/12 rounded-2xl p-6 sm:p-8 text-center">
            <div className="w-12 h-12 rounded-full bg-[#161616] border border-white/15 flex items-center justify-center mx-auto mb-3.5 text-white">
              <ScanFace className="w-6 h-6" />
            </div>
            <h2 className="font-display text-xl font-bold uppercase tracking-[-0.01em] text-white mb-2">
              {totalIndexed === 0 ? 'No photos indexed yet' : 'No matching photos found'}
            </h2>
            <p className="text-sm text-[#A1A1AA] leading-relaxed mb-6">
              {totalIndexed === 0
                ? 'The photo index (data/meta.json and data/faces.bin) is currently empty. Index your photos in /admin-index and place both files in data/ before scanning.'
                : scannedFaces > 1 && matchMode === 'all'
                  ? `No photos found with all ${scannedFaces} people together. Try switching to 'Anyone in frame' or scan again in clear lighting.`
                  : 'Try facing brighter, even light, removing sunglasses or hats, and holding your camera at eye level before scanning again.'}
            </p>
            <button
              type="button"
              onClick={onScanAgain}
              className="w-full min-h-[48px] bg-white hover:bg-[#E5E5E5] text-black font-semibold text-xs uppercase tracking-[0.14em] rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <ScanFace className="w-4 h-4" />
              <span>Try Scanning Again</span>
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-4 pb-3.5 border-b border-white/10">
              {!selectMode && (
                <div className="flex items-center gap-2">
                  {batchDownloading ? (
                    <button
                      type="button"
                      onClick={() => {
                        batchCancelRef.current = true;
                      }}
                      className="w-full sm:w-auto min-h-[42px] px-4 bg-[#1A1A1A] hover:bg-[#262626] border border-white/25 text-white font-semibold text-xs rounded-lg flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                      <span>
                        Downloading {batchProgress.current} / {batchProgress.total} (Stop)
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleDownloadAll}
                      className="w-full sm:w-auto min-h-[42px] px-4 bg-white hover:bg-[#E5E5E5] text-black font-semibold text-xs rounded-lg flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>
                        {sortedMatches.length === 1
                          ? 'Download Photo'
                          : `Download All (${sortedMatches.length})`}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {sortedMatches.length > 1 && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
                  <div className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-[#8E8E93]">
                    <Clock className="w-3.5 h-3.5 text-white/75" aria-hidden="true" />
                    <span>Sort</span>
                  </div>
                  <div className="grid grid-cols-3 w-full sm:w-auto sm:inline-flex rounded-lg border border-white/12 bg-[#121212] p-0.5 gap-0.5">
                    {[
                      { id: 'oldest', label: 'Oldest' },
                      { id: 'newest', label: 'Newest' },
                      { id: 'best', label: 'Best Match' },
                    ].map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => {
                          setSortOrder(option.id);
                          setLightboxIndex(null);
                        }}
                        aria-pressed={sortOrder === option.id}
                        className={`min-h-[38px] sm:min-h-[34px] px-2.5 sm:px-3 rounded-md text-[11px] sm:text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          sortOrder === option.id
                            ? 'bg-white text-black font-semibold'
                            : 'text-[#A1A1AA] hover:text-white'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4">
              {visibleMatches.map((match, idx) => (
                <PhotoCard
                  key={match.id}
                  match={match}
                  index={idx}
                  selectMode={selectMode}
                  isSelected={selectedIds.has(match.id)}
                  onToggleSelect={handleToggleSelect}
                  onOpen={(openedIndex) => setLightboxIndex(openedIndex)}
                />
              ))}
            </div>

            {remaining > 0 && (
              <div className="mt-8 flex flex-col items-center gap-2">
                <p className="font-mono text-[11px] text-[#8E8E93]">
                  Showing {visibleMatches.length} of {sortedMatches.length} photos
                </p>
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + BATCH_SIZE)}
                  className="min-h-[46px] px-6 bg-[#141414] hover:bg-[#1F1F1F] border border-white/15 text-white font-mono text-xs uppercase tracking-[0.16em] rounded-lg cursor-pointer transition-colors"
                >
                  Load More ({Math.min(BATCH_SIZE, remaining)} of {remaining})
                </button>
              </div>
            )}

            <footer className="mt-10 pt-5 border-t border-white/10 text-center">
              <p className="font-mono text-[11px] tracking-[0.08em] text-[#8E8E93]">
                Clicked by{' '}
                <a
                  href="https://www.instagram.com/prath.amm_/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-white hover:underline underline-offset-4 transition-colors"
                >
                  @prath.amm_
                </a>{' '}
                &amp;{' '}
                <a
                  href="https://www.instagram.com/sonal_chc_/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-white hover:underline underline-offset-4 transition-colors"
                >
                  @sonal_chc_
                </a>
              </p>
            </footer>
          </>
        )}
      </main>

      {/* Sticky bottom multi-select action bar */}
      {selectMode && matches.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 z-40 bg-[#0A0A0A]/95 backdrop-blur-md border-t border-white/15 px-3.5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
          <div className="max-w-6xl mx-auto flex flex-col gap-2">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-white" aria-hidden="true" />
                  <span className="text-xs font-semibold text-white">
                    {batchDownloading
                      ? `Downloading ${batchProgress.current} of ${batchProgress.total}...`
                      : `${selectedIds.size} selected`}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 sm:hidden">
                  <button
                    type="button"
                    onClick={allSelected ? handleClearSelection : handleSelectAll}
                    disabled={batchDownloading}
                    className="min-h-[38px] px-3 bg-[#161616] hover:bg-[#222222] disabled:opacity-45 border border-white/12 text-white font-semibold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <span>{allSelected ? 'Clear' : `All (${sortedMatches.length})`}</span>
                  </button>
                  {selectedIds.size > 0 && !allSelected && (
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      disabled={batchDownloading}
                      className="min-h-[38px] px-3 bg-[#161616] hover:bg-[#222222] disabled:opacity-45 border border-white/12 text-[#A1A1AA] font-medium text-xs rounded-lg cursor-pointer disabled:cursor-not-allowed"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={allSelected ? handleClearSelection : handleSelectAll}
                  disabled={batchDownloading}
                  className="hidden sm:flex min-h-[42px] px-3.5 bg-[#161616] hover:bg-[#222222] disabled:opacity-45 border border-white/12 text-white font-semibold text-xs rounded-lg items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                >
                  {allSelected ? (
                    <Square className="w-3.5 h-3.5 text-[#A1A1AA]" />
                  ) : (
                    <CheckSquare className="w-3.5 h-3.5 text-white" />
                  )}
                  <span>{allSelected ? 'Clear' : `Select All (${sortedMatches.length})`}</span>
                </button>

                {selectedIds.size > 0 && !allSelected && (
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    disabled={batchDownloading}
                    className="hidden sm:inline-flex min-h-[42px] px-3.5 bg-[#161616] hover:bg-[#222222] disabled:opacity-45 border border-white/12 text-[#A1A1AA] font-medium text-xs rounded-lg cursor-pointer disabled:cursor-not-allowed"
                  >
                    Clear
                  </button>
                )}

                {batchDownloading ? (
                  <button
                    type="button"
                    onClick={() => {
                      batchCancelRef.current = true;
                    }}
                    className="w-full sm:w-auto min-h-[46px] sm:min-h-[42px] px-4 bg-[#1A1A1A] hover:bg-[#262626] border border-white/25 text-white font-semibold text-xs rounded-lg cursor-pointer"
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleDownloadSelected}
                    disabled={selectedIds.size === 0}
                    className="w-full sm:w-auto min-h-[46px] sm:min-h-[42px] px-4 bg-white hover:bg-[#E5E5E5] disabled:bg-[#1E1E1E] disabled:text-[#666666] text-black font-semibold text-xs rounded-lg flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download Selected ({selectedIds.size})</span>
                  </button>
                )}
              </div>
            </div>

            <p className="text-[11px] text-[#8E8E93]">
              Direct downloads from Google Drive. Allow multiple downloads if prompted.
            </p>
          </div>
        </div>
      )}

      {lightboxIndex !== null && (
        <Lightbox
          matches={sortedMatches}
          currentIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={(nextIndex) => setLightboxIndex(nextIndex)}
        />
      )}
    </div>
  );
}
