import React, { useState, useRef, useEffect } from 'react';
import { UploadCloud, FileAudio, AlertCircle, Loader2, ArrowRight, X } from 'lucide-react';
import { API_ENDPOINTS } from '../config';
import { apiRequest, LONG_REQUEST_TIMEOUT_MS } from '../utils/api';
import AudioPlayer from './AudioPlayer';

const ALLOWED_EXTENSIONS = ['mp3', 'wav', 'm4a'];
export const MAX_UPLOAD_SIZE_BYTES = 25 * 1024 * 1024; // 25MB aligned with backend & Groq Whisper limit

export default function AudioUploader({ onUploadSuccess, isProcessing }) {
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null);
  const [error, setError] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const inputRef = useRef(null);

  const isMountedRef = useRef(true);
  const uploadInFlightRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Revoke previous object URL when replaced or when component unmounts
  useEffect(() => {
    return () => {
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
      }
    };
  }, [audioUrl]);

  const validateFile = (file) => {
    if (!file) return false;
    const parts = file.name.split('.');
    const extension = parts.length > 1 ? parts.pop().toLowerCase() : '';
    if (!ALLOWED_EXTENSIONS.includes(extension)) {
      setError(`Unsupported file format (.${extension || 'unknown'}). Please upload an MP3, WAV, or M4A audio file.`);
      return false;
    }
    if (file.type && file.type !== 'application/octet-stream' && !file.type.startsWith('audio/') && file.type !== 'video/mp4') {
      setError(`Unsupported file MIME type (${file.type}). Please upload an MP3, WAV, or M4A audio file.`);
      return false;
    }
    if (file.size <= 0) {
      setError('The selected audio file is empty. Please choose a valid recording.');
      return false;
    }
    if (file.size > MAX_UPLOAD_SIZE_BYTES) {
      setError('File is too large. Maximum supported size is 25MB.');
      return false;
    }
    setError(null);
    return true;
  };

  const handleFileSelect = (file) => {
    if (validateFile(file)) {
      setSelectedFile(file);
      setAudioUrl(URL.createObjectURL(file));
    }
  };

  const handleClearFile = (e) => {
    e.stopPropagation();
    setSelectedFile(null);
    setAudioUrl(null);
    setError(null);
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileSelect(e.dataTransfer.files[0]);
    }
  };

  const handleDropzoneKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      inputRef.current?.click();
    }
  };

  const handleUpload = async () => {
    if (!selectedFile || isUploading || isProcessing || uploadInFlightRef.current) return;

    uploadInFlightRef.current = true;
    setIsUploading(true);
    setError(null);

    const formData = new FormData();
    formData.append('file', selectedFile);

    try {
      const data = await apiRequest(API_ENDPOINTS.upload, {
        method: 'POST',
        body: formData,
        timeoutMs: LONG_REQUEST_TIMEOUT_MS,
      });

      if (!isMountedRef.current) return;
      onUploadSuccess(data);
    } catch (err) {
      if (!isMountedRef.current || err?.isAborted) return;
      setError(err.message || 'Upload failed. Please ensure the backend server is reachable.');
    } finally {
      uploadInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsUploading(false);
      }
    }
  };

  const formatFileSize = (bytes) => {
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="w-full space-y-4">
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload meeting audio recording. Press Enter or Space to browse files."
        onDragEnter={handleDrag}
        onDragOver={handleDrag}
        onDragLeave={handleDrag}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        onKeyDown={handleDropzoneKeyDown}
        className={`relative border border-dashed rounded-xl px-5 py-7 sm:p-8 text-center transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
          dragActive
            ? 'border-accent bg-accent/5'
            : selectedFile
            ? 'border-accent/50 bg-canvas/70 hover:border-accent'
            : 'border-line bg-canvas/50 hover:border-accent/55 hover:bg-elevated/40'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".mp3,.wav,.m4a"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
        />

        {selectedFile && !isUploading && (
          <button
            type="button"
            onClick={handleClearFile}
            aria-label="Remove selected audio file"
            title="Clear selected file"
            className="absolute top-3 right-3 p-1.5 rounded-lg text-secondary hover:text-ink hover:bg-elevated transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="flex flex-col items-center justify-center space-y-2.5">
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center border transition-colors ${
            selectedFile
              ? 'bg-accent/10 text-accent border-accent/35'
              : 'bg-surface text-secondary border-line'
          }`}>
            {selectedFile ? <FileAudio className="w-5 h-5" /> : <UploadCloud className="w-5 h-5" />}
          </div>

          <div className="max-w-md w-full px-2">
            <h3 className="text-sm font-semibold text-ink break-words">
              {selectedFile ? selectedFile.name : 'Select or drop a meeting recording'}
            </h3>
            <p className="text-xs text-secondary mt-1 leading-relaxed">
              {selectedFile
                ? `${formatFileSize(selectedFile.size)} · ${selectedFile.name.split('.').pop().toUpperCase()} ready for upload (click to replace)`
                : 'Choose an audio file from your computer or drag it directly here'}
            </p>
          </div>

          <p className="text-[11px] text-muted pt-1 font-mono">
            Supported: .mp3 · .wav · .m4a · Max 25MB
          </p>
        </div>
      </div>

      {/* Custom Audio Preview */}
      {audioUrl && (
        <AudioPlayer
          src={audioUrl}
          compact
          label={selectedFile?.name || 'Audio preview'}
          subtitle="Local preview ready"
        />
      )}

      {/* Error alert */}
      {error && (
        <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex items-start space-x-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Action button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
        <p className="text-xs text-muted">
          {!selectedFile
            ? 'Select an audio file to continue'
            : isUploading
            ? 'Uploading audio to workspace...'
            : 'Audio validated and ready for transcription'}
        </p>

        <button
          type="button"
          onClick={handleUpload}
          disabled={!selectedFile || isUploading || isProcessing}
          className={`w-full sm:w-auto h-9 px-4 rounded-lg font-semibold text-xs sm:text-sm inline-flex items-center justify-center space-x-2 transition-all duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
            !selectedFile || isUploading || isProcessing
              ? 'bg-elevated text-muted cursor-not-allowed border border-line'
              : 'bg-accent hover:bg-accent-hover text-accent-contrast'
          }`}
        >
          {isUploading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Uploading recording...</span>
            </>
          ) : (
            <>
              <span>Proceed to Transcription</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </div>
    </div>
  );
}
