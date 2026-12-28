(function (global) {
  'use strict';

  const root = global.EBD || (global.EBD = {});

  const ERROR_LABELS = {
    USER_CANCELED: 'Cancelled by user',
    USER_SHUTDOWN: 'Browser shut down during download',
    CRASH: 'Browser interrupted download',
    NETWORK_FAILED: 'Network error',
    NETWORK_TIMEOUT: 'Network timeout',
    NETWORK_DISCONNECTED: 'Network disconnected',
    NETWORK_SERVER_DOWN: 'Server unreachable',
    NETWORK_INVALID_REQUEST: 'Invalid download request',
    SERVER_FAILED: 'Server error',
    SERVER_NO_RANGE: 'Server does not support resume',
    SERVER_BAD_CONTENT: 'Invalid server response',
    SERVER_UNAUTHORIZED: 'Unauthorized (login required)',
    SERVER_FORBIDDEN: 'Access denied (403)',
    SERVER_CERT_PROBLEM: 'SSL certificate error',
    SERVER_UNREACHABLE: 'Server unreachable',
    SERVER_CONTENT_LENGTH_MISMATCH: 'Incomplete download from server',
    SERVER_CROSS_ORIGIN_REDIRECT: 'Blocked cross-origin redirect',
    FILE_FAILED: 'File write failed',
    FILE_ACCESS_DENIED: 'File access denied',
    FILE_NO_SPACE: 'Not enough disk space',
    FILE_NAME_TOO_LONG: 'Filename too long',
    FILE_TOO_LARGE: 'File too large',
    FILE_VIRUS_INFECTED: 'Blocked by antivirus',
    FILE_TRANSIENT_ERROR: 'Temporary file error',
    FILE_BLOCKED: 'Download blocked by browser policy',
    FILE_SECURITY_CHECK_FAILED: 'Security check failed',
    FILE_TOO_SHORT: 'Downloaded file was truncated',
    FILE_HASH_MISMATCH: 'File verification failed',
    FILE_SAME_AS_SOURCE: 'Destination matches source file'
  };

  /**
   * Format a byte count into a compact human-readable string.
   */
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = bytes / 1024;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex += 1;
    }
    const formatted = value >= 100 ? value.toFixed(0) : value.toFixed(1);
    return `${formatted} ${units[unitIndex]}`;
  }

  /**
   * Format a transfer rate in bytes/sec. Returns empty string when inactive.
   */
  function formatSpeed(bytesPerSec) {
    if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
    return `${formatBytes(bytesPerSec)}/s`;
  }

  /**
   * Format an estimated time remaining in seconds. Returns empty string when unavailable.
   */
  function formatEta(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    const total = Math.ceil(seconds);
    if (total < 60) return `${total}s`;
    const hours = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hours > 0) {
      return `${hours}h ${String(mins).padStart(2, '0')}m`;
    }
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }

  /**
   * Map browser download interrupt codes to readable labels while preserving
   * already-readable hoster/extension error messages.
   */
  function formatErrorReason(error) {
    if (!error || typeof error !== 'string') return '';
    const trimmed = error.trim();
    if (!trimmed) return '';
    return ERROR_LABELS[trimmed] || trimmed;
  }

  root.format = {
    formatBytes,
    formatSpeed,
    formatEta,
    formatErrorReason
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
