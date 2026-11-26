import React, { useState, useEffect, useCallback, useRef } from 'react';
import Navbar from './components/Navbar';
import AudioUploader from './components/AudioUploader';
import TranscriptViewer from './components/TranscriptViewer';
import SummaryCard from './components/SummaryCard';
import ActionItemsViewer from './components/ActionItemsViewer';
import MeetingHistory from './components/MeetingHistory';
import {
  Sparkles,
  Mic,
  FileText,
  ListChecks,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Wand2,
  RotateCcw,
  ArrowLeft,
  X
} from 'lucide-react';
import { API_ENDPOINTS } from './config';
import { apiRequest } from './utils/api';

const LONG_REQUEST_TIMEOUT_MS = 120000;

export default function App() {
  const [activeMeeting, setActiveMeeting] = useState(null);
  const [meetings, setMeetings] = useState([]);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [step, setStep] = useState(1);
  const [activeTab, setActiveTab] = useState('summary'); // 'summary' | 'action_items' | 'transcript'
  const [selectedSummaryType, setSelectedSummaryType] = useState('executive');
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [isMeetingLoading, setIsMeetingLoading] = useState(false);
  const [showSummarySuccess, setShowSummarySuccess] = useState(false);
  const detailRequestIdRef = useRef(0);

  // Fetch initial meeting records from backend SQLite
  const fetchMeetings = useCallback(async () => {
    setIsHistoryLoading(true);
    try {
      const data = await apiRequest(API_ENDPOINTS.meetings);
      setMeetings(Array.isArray(data) ? data : []);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to load meeting history.');
    } finally {
      setIsHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMeetings();
  }, [fetchMeetings]);

  // 2. Transcribe uploaded meeting (accepts explicit meeting object to avoid stale closures)
  const handleTranscribe = async (meetingId, meetingSnapshot = null) => {
    const targetMeeting = meetingSnapshot || activeMeeting;
    const targetId = meetingId || targetMeeting?.id;
    if (!targetId) {
      setErrorMessage('Missing meeting ID for transcription.');
      return;
    }

    setIsTranscribing(true);
    setErrorMessage(null);
    setShowSummarySuccess(false);

    try {
      const data = await apiRequest(API_ENDPOINTS.transcribe, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meeting_id: targetId,
        }),
        timeoutMs: LONG_REQUEST_TIMEOUT_MS,
      });

      const serverMeeting = data.meeting || {};
      const updatedMeeting = {
        ...(targetMeeting || {}),
        ...serverMeeting,
        id: data.meeting_id || serverMeeting.id || targetId,
        filename: data.filename || serverMeeting.filename || targetMeeting?.filename,
        transcript: data.transcript,
        segments: data.segments || [],
        language: data.language,
        duration: data.duration,
        status: serverMeeting.status || 'transcribed',
      };

      setActiveMeeting((prev) => {
        if (!prev || prev.id === updatedMeeting.id) {
          return updatedMeeting;
        }
        return prev;
      });

      setMeetings((prev) => {
        const exists = prev.some((m) => m.id === updatedMeeting.id);
        if (!exists) {
          return [updatedMeeting, ...prev];
        }
        return prev.map((m) => (m.id === updatedMeeting.id ? { ...m, ...updatedMeeting } : m));
      });

      setStep(2);
      setActiveTab('transcript');
    } catch (err) {
      setErrorMessage(err.message || 'Transcription failed. You can retry without re-uploading.');
      setActiveMeeting((prev) =>
        prev && prev.id === targetId ? { ...prev, status: 'failed' } : prev
      );
      setMeetings((prev) =>
        prev.map((m) => (m.id === targetId ? { ...m, status: 'failed' } : m))
      );
    } finally {
      setIsTranscribing(false);
    }
  };

  // 1. Optimistic update on Upload, passing fresh meeting directly to transcription
  const handleUploadSuccess = async (uploadData) => {
    const newMeeting = uploadData.meeting || {
      id: uploadData.meeting_id,
      filename: uploadData.filename,
      status: 'uploaded',
    };

    setActiveMeeting(newMeeting);
    setErrorMessage(null);
    setShowSummarySuccess(false);
    setStep(2);
    setActiveTab('transcript');

    // Prepend new meeting to history sidebar immediately
    setMeetings((prev) => [newMeeting, ...prev.filter((m) => m.id !== newMeeting.id)]);

    await handleTranscribe(newMeeting.id, newMeeting);
  };

  // 3. Summarize active meeting transcript in the requested summary style
  const handleSummarize = async (summaryTypeOverride = null, replaceActionItems = null) => {
    if (!activeMeeting?.transcript) return;

    const targetId = activeMeeting.id;
    const chosenType = summaryTypeOverride || selectedSummaryType || 'executive';
    setSelectedSummaryType(chosenType);
    setIsSummarizing(true);
    setErrorMessage(null);
    setShowSummarySuccess(false);

    try {
      const requestBody = {
        meeting_id: targetId,
        transcript: activeMeeting.transcript,
        summary_type: chosenType,
      };
      if (typeof replaceActionItems === 'boolean') {
        requestBody.replace_action_items = replaceActionItems;
      }

      const data = await apiRequest(API_ENDPOINTS.summarize, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        timeoutMs: LONG_REQUEST_TIMEOUT_MS,
      });

      const serverMeeting = data.meeting || {};
      const updatedFields = {
        ...serverMeeting,
        summary: data.summary,
        summary_type: data.summary_type || chosenType,
        action_items: data.action_items ?? serverMeeting.action_items,
        status: serverMeeting.status || 'completed',
      };

      setActiveMeeting((prev) =>
        prev && prev.id === targetId
          ? {
              ...prev,
              ...updatedFields,
              segments: updatedFields.segments?.length ? updatedFields.segments : prev.segments,
            }
          : prev
      );

      setMeetings((prev) =>
        prev.map((m) => (m.id === targetId ? { ...m, ...updatedFields } : m))
      );

      setStep(3);
      setActiveTab('summary');
      setShowSummarySuccess(true);
      setTimeout(() => setShowSummarySuccess(false), 3500);
    } catch (err) {
      setErrorMessage(err.message || 'Summarization error occurred.');
      setShowSummarySuccess(false);
    } finally {
      setIsSummarizing(false);
    }
  };

  // Handle meeting deletion with proper HTTP verification and rollback
  const handleDeleteMeeting = async (id) => {
    const previousMeetings = meetings;
    const previousActive = activeMeeting;
    const previousStep = step;

    setMeetings((prev) => prev.filter((m) => m.id !== id));
    if (activeMeeting?.id === id) {
      setActiveMeeting(null);
      setStep(1);
      setShowSummarySuccess(false);
    }

    try {
      await apiRequest(API_ENDPOINTS.meetingById(id), { method: 'DELETE' });
    } catch (err) {
      setMeetings(previousMeetings);
      if (previousActive?.id === id) {
        setActiveMeeting(previousActive);
        setStep(previousStep);
      }
      setErrorMessage(err.message || 'Failed to delete meeting recording.');
    }
  };

  const handleCreateActionItem = async (meetingId, payload) => {
    try {
      const data = await apiRequest(API_ENDPOINTS.meetingActionItems(meetingId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const created = data?.action_item;
      if (created) {
        const appendItem = (items) => (Array.isArray(items) ? [...items, created] : [created]);
        setMeetings((prev) =>
          prev.map((m) => (m.id === meetingId ? { ...m, action_items: appendItem(m.action_items) } : m))
        );
        setActiveMeeting((prev) =>
          prev && prev.id === meetingId ? { ...prev, action_items: appendItem(prev.action_items) } : prev
        );
      }
      return created;
    } catch (err) {
      setErrorMessage(err.message || 'Failed to add action item.');
      throw err;
    }
  };

  const handleUpdateActionItem = async (meetingId, itemId, updates) => {
    const updateItemsList = (items, updater) =>
      Array.isArray(items) ? items.map(updater) : items;

    const previousMeetings = meetings;
    const previousActive = activeMeeting;

    setMeetings((prev) =>
      prev.map((m) =>
        m.id === meetingId
          ? {
              ...m,
              action_items: updateItemsList(m.action_items, (item) =>
                item.id === itemId ? { ...item, ...updates } : item
              ),
            }
          : m
      )
    );

    setActiveMeeting((prev) =>
      prev && prev.id === meetingId
        ? {
            ...prev,
            action_items: updateItemsList(prev.action_items, (item) =>
              item.id === itemId ? { ...item, ...updates } : item
            ),
          }
        : prev
    );

    try {
      const data = await apiRequest(API_ENDPOINTS.actionItemById(meetingId, itemId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });

      const savedItem = data?.action_item;
      if (savedItem) {
        setMeetings((prev) =>
          prev.map((m) =>
            m.id === meetingId
              ? {
                  ...m,
                  action_items: updateItemsList(m.action_items, (item) =>
                    item.id === itemId ? savedItem : item
                  ),
                }
              : m
          )
        );
        setActiveMeeting((prev) =>
          prev && prev.id === meetingId
            ? {
                ...prev,
                action_items: updateItemsList(prev.action_items, (item) =>
                  item.id === itemId ? savedItem : item
                ),
              }
            : prev
        );
      }
      return savedItem;
    } catch (err) {
      setMeetings(previousMeetings);
      setActiveMeeting((prev) =>
        prev && prev.id === meetingId && previousActive?.id === meetingId ? previousActive : prev
      );
      setErrorMessage(err.message || 'Failed to update action item.');
      throw err;
    }
  };

  const handleDeleteActionItem = async (meetingId, itemId) => {
    const previousMeetings = meetings;
    const previousActive = activeMeeting;

    const filterItems = (items) =>
      Array.isArray(items) ? items.filter((item) => item.id !== itemId) : items;

    setMeetings((prev) =>
      prev.map((m) => (m.id === meetingId ? { ...m, action_items: filterItems(m.action_items) } : m))
    );
    setActiveMeeting((prev) =>
      prev && prev.id === meetingId ? { ...prev, action_items: filterItems(prev.action_items) } : prev
    );

    try {
      await apiRequest(API_ENDPOINTS.actionItemById(meetingId, itemId), { method: 'DELETE' });
    } catch (err) {
      setMeetings(previousMeetings);
      setActiveMeeting((prev) =>
        prev && prev.id === meetingId && previousActive?.id === meetingId ? previousActive : prev
      );
      setErrorMessage(err.message || 'Failed to delete action item.');
      throw err;
    }
  };

  const handleSelectHistoryMeeting = async (meeting) => {
    const reqId = ++detailRequestIdRef.current;
    setActiveMeeting(meeting);
    setSelectedSummaryType(meeting.summary_type || 'executive');
    setErrorMessage(null);
    setShowSummarySuccess(false);
    if (meeting.summary) {
      setStep(3);
      setActiveTab('summary');
    } else {
      setStep(2);
      setActiveTab('transcript');
    }

    setIsMeetingLoading(true);
    try {
      const fullMeeting = await apiRequest(API_ENDPOINTS.meetingById(meeting.id));
      if (reqId !== detailRequestIdRef.current || !fullMeeting) {
        return;
      }

      setActiveMeeting((prev) =>
        prev && prev.id === fullMeeting.id ? { ...prev, ...fullMeeting } : prev
      );
      setMeetings((prev) =>
        prev.map((m) => (m.id === fullMeeting.id ? { ...m, ...fullMeeting } : m))
      );

      if (fullMeeting.summary_type) {
        setSelectedSummaryType(fullMeeting.summary_type);
      }
      if (fullMeeting.summary) {
        setStep(3);
      }
    } catch (err) {
      if (reqId === detailRequestIdRef.current) {
        setErrorMessage(err.message || 'Failed to load full meeting details.');
      }
    } finally {
      if (reqId === detailRequestIdRef.current) {
        setIsMeetingLoading(false);
      }
    }
  };

  const handleReset = () => {
    detailRequestIdRef.current += 1;
    setIsMeetingLoading(false);
    setActiveMeeting(null);
    setSelectedSummaryType('executive');
    setErrorMessage(null);
    setStep(1);
    setActiveTab('summary');
    setShowSummarySuccess(false);
  };

  return (
    <div className="min-h-screen bg-obsidian-950 text-slate-100 flex flex-col font-sans selection:bg-indigo-500/30 selection:text-indigo-200">
      <Navbar onReset={handleReset} />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {/* Step Indicator */}
        <div className="mb-6 sm:mb-8 max-w-3xl mx-auto px-2">
          <div className="flex items-center justify-between relative">
            <div className="absolute top-1/2 left-0 right-0 h-0.5 bg-obsidian-800 -translate-y-1/2 z-0" />

            {/* Step 1 */}
            <div className="relative z-10 flex flex-col items-center">
              <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all ${step >= 1
                ? 'bg-gradient-to-tr from-indigo-600 to-violet-600 border-indigo-400 text-white shadow-lg shadow-indigo-500/25'
                : 'bg-obsidian-900 border-obsidian-700 text-slate-400'
                }`}>
                1
              </div>
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 mt-1.5 text-center">Upload Audio</span>
            </div>

            {/* Step 2 */}
            <div className="relative z-10 flex flex-col items-center">
              <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all ${step >= 2
                ? 'bg-gradient-to-tr from-indigo-600 to-violet-600 border-indigo-400 text-white shadow-lg shadow-indigo-500/25'
                : 'bg-obsidian-900 border-obsidian-700 text-slate-400'
                }`}>
                2
              </div>
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 mt-1.5 text-center">AI Transcribe</span>
            </div>

            {/* Step 3 */}
            <div className="relative z-10 flex flex-col items-center">
              <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all ${step >= 3
                ? 'bg-gradient-to-tr from-coral-500 to-amber-500 border-amber-400 text-white shadow-lg shadow-coral-500/25'
                : 'bg-obsidian-900 border-obsidian-700 text-slate-400'
                }`}>
                3
              </div>
              <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 mt-1.5 text-center">Smart Summary</span>
            </div>
          </div>
        </div>

        {/* Global Error message */}
        {errorMessage && (
          <div
            role="alert"
            className="mb-6 p-4 rounded-2xl bg-rose-950/40 border border-rose-800/60 text-rose-300 text-sm flex items-start space-x-3 shadow-md animate-fade-in"
          >
            <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5 text-rose-400" />
            <div className="flex-1">
              <p className="font-semibold text-rose-200">Notice</p>
              <p className="text-xs text-rose-300/90 mt-0.5">{errorMessage}</p>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              aria-label="Dismiss error message"
              className="p-1 rounded-lg text-rose-300/70 hover:text-rose-200 hover:bg-rose-900/40 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Summary Completion Flash Toast */}
        {showSummarySuccess && (
          <div
            role="status"
            className="mb-6 p-3.5 rounded-2xl bg-gradient-to-r from-indigo-950/80 via-obsidian-900 to-coral-950/80 border border-indigo-500/40 text-indigo-200 text-xs sm:text-sm flex items-center justify-between shadow-lg shadow-indigo-950/40 animate-fade-in"
          >
            <div className="flex items-center space-x-2.5">
              <CheckCircle2 className="w-4 h-4 text-coral-400 flex-shrink-0" />
              <span>Summary synthesized with Key Decisions and Action Items!</span>
            </div>
            <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              Ready
            </span>
          </div>
        )}

        {/* Main Responsive Grid Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
          {/* Main Content Area */}
          <div className="lg:col-span-8 space-y-6 min-w-0">
            {/* Step 1: Uploading Audio */}
            {!activeMeeting && (
              <div className="glass-panel rounded-3xl p-6 sm:p-10 border border-obsidian-700 shadow-sm">
                <div className="mb-6 text-center max-w-lg mx-auto">
                  <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 text-xs font-medium mb-3">
                    <Wand2 className="w-3.5 h-3.5 text-coral-400" />
                    <span>Meeting Analysis</span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                    Turn Meetings into Action
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-400 mt-2 leading-relaxed">
                    Upload an audio recording to extract high-accuracy transcripts, concise executive briefs, key decisions, and interactive checklist items.
                  </p>
                </div>
                <AudioUploader onUploadSuccess={handleUploadSuccess} isProcessing={isTranscribing} />
              </div>
            )}

            {/* Transcription in progress loading screen */}
            {isTranscribing && (
              <div className="glass-panel rounded-3xl p-8 sm:p-14 border border-obsidian-700 text-center flex flex-col items-center justify-center space-y-4 shadow-md">
                <div className="relative">
                  <div className="w-16 h-16 rounded-full border-4 border-obsidian-800 border-t-indigo-500 border-r-coral-400 animate-spin" />
                  <Mic className="w-6 h-6 text-indigo-300 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                </div>
                <div className="max-w-sm">
                  <h3 className="text-lg font-bold text-white">Transcribing Meeting Audio</h3>
                  <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                    Running Groq Whisper Turbo in the cloud. Converting voice to timestamped text in seconds...
                  </p>
                </div>
              </div>
            )}

            {/* Uploaded / Failed Transcription Recovery Screen */}
            {activeMeeting && !activeMeeting.transcript && !isTranscribing && (
              <div className="glass-panel rounded-3xl p-8 sm:p-12 border border-obsidian-700 text-center flex flex-col items-center justify-center space-y-4 shadow-md">
                <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center shadow-inner">
                  <AlertCircle className="w-7 h-7" />
                </div>

                <div className="max-w-md space-y-2">
                  <div className="inline-flex items-center space-x-2 px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wider bg-obsidian-850 border border-obsidian-700 text-slate-300">
                    <span>Status: {activeMeeting.status || 'uploaded'}</span>
                  </div>
                  <h3 className="text-lg font-bold text-white truncate max-w-md">
                    {activeMeeting.filename || 'Uploaded Recording'}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                    {errorMessage
                      ? 'Transcription did not complete. Your audio recording is still saved on the server—you can retry without uploading it again.'
                      : 'This recording has been uploaded and is ready for transcription.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => handleTranscribe(activeMeeting.id, activeMeeting)}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-coral-500 hover:from-indigo-500 hover:to-coral-400 text-white text-xs sm:text-sm font-medium transition-all shadow-md shadow-indigo-500/20 flex items-center space-x-2 active:scale-95"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>{activeMeeting.status === 'failed' ? 'Retry Transcription' : 'Start Transcription'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleReset}
                    className="px-4 py-2.5 rounded-xl bg-obsidian-850 hover:bg-obsidian-800 text-slate-200 border border-obsidian-700 text-xs sm:text-sm font-medium transition-all flex items-center space-x-2"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Upload Another File</span>
                  </button>
                </div>
              </div>
            )}

            {/* Results Tabbed Interface */}
            {activeMeeting?.transcript && !isTranscribing && (
              <div className="space-y-6">
                {/* Responsive Navigation Tabs Bar */}
                <div
                  role="tablist"
                  aria-label="Meeting analysis views"
                  className="flex items-center space-x-1 sm:space-x-1.5 p-1 sm:p-1.5 rounded-2xl bg-obsidian-900/90 border border-obsidian-700/90 backdrop-blur-md shadow-sm w-full"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'summary'}
                    onClick={() => setActiveTab('summary')}
                    className={`flex-1 min-w-0 flex items-center justify-center space-x-1 sm:space-x-2 py-2 sm:py-2.5 px-2 sm:px-4 rounded-xl text-xs sm:text-sm font-semibold transition-all select-none ${activeTab === 'summary'
                      ? 'bg-gradient-to-r from-indigo-600 via-violet-600 to-indigo-600 text-white shadow-md shadow-indigo-500/25'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-obsidian-800/60'
                      }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-coral-400 flex-shrink-0" />
                    <span className="truncate">Summary</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'action_items'}
                    onClick={() => setActiveTab('action_items')}
                    className={`flex-1 min-w-0 flex items-center justify-center space-x-1 sm:space-x-2 py-2 sm:py-2.5 px-2 sm:px-4 rounded-xl text-xs sm:text-sm font-semibold transition-all select-none ${activeTab === 'action_items'
                      ? 'bg-gradient-to-r from-indigo-600 via-violet-600 to-indigo-600 text-white shadow-md shadow-indigo-500/25'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-obsidian-800/60'
                      }`}
                  >
                    <ListChecks className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-300 flex-shrink-0" />
                    <span className="truncate">Action Items</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'transcript'}
                    onClick={() => setActiveTab('transcript')}
                    className={`flex-1 min-w-0 flex items-center justify-center space-x-1 sm:space-x-2 py-2 sm:py-2.5 px-2 sm:px-4 rounded-xl text-xs sm:text-sm font-semibold transition-all select-none ${activeTab === 'transcript'
                      ? 'bg-gradient-to-r from-indigo-600 via-violet-600 to-indigo-600 text-white shadow-md shadow-indigo-500/25'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-obsidian-800/60'
                      }`}
                  >
                    <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-300 flex-shrink-0" />
                    <span className="truncate">Transcript</span>
                  </button>
                </div>

                {/* Tab 1: Summary */}
                {activeTab === 'summary' && (
                  activeMeeting?.summary || (activeMeeting?.summaries && Object.keys(activeMeeting.summaries).length > 0) ? (
                    <SummaryCard
                      key={activeMeeting.id}
                      summary={activeMeeting.summary}
                      summaryType={selectedSummaryType}
                      summaries={activeMeeting.summaries || {}}
                      onSelectSummaryType={setSelectedSummaryType}
                      onGenerateSummary={(type, replaceItems) => handleSummarize(type, replaceItems)}
                      isSummarizing={isSummarizing}
                      filename={activeMeeting.filename}
                    />
                  ) : (
                    <div className="glass-panel rounded-3xl p-8 sm:p-12 border border-obsidian-700 text-center flex flex-col items-center justify-center space-y-4 min-h-[320px]">
                      <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center border border-indigo-500/20 shadow-inner">
                        <Sparkles className="w-7 h-7 text-coral-400" />
                      </div>
                      <div className="max-w-md">
                        <h3 className="text-base sm:text-lg font-bold text-slate-100">Ready to Synthesize Meeting</h3>
                        <p className="text-xs sm:text-sm text-slate-400 mt-1 leading-relaxed">
                          Choose a summary style and extract key decisions and structured action items with Groq GPT-OSS 120B.
                        </p>
                      </div>
                      <div className="flex flex-wrap justify-center gap-2 pt-1" role="radiogroup" aria-label="Summary style">
                        {[
                          { id: 'executive', label: 'Executive' },
                          { id: 'technical', label: 'Technical' },
                          { id: 'business', label: 'Business' },
                          { id: 'academic', label: 'Academic' },
                        ].map((style) => (
                          <button
                            key={style.id}
                            type="button"
                            onClick={() => setSelectedSummaryType(style.id)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                              selectedSummaryType === style.id
                                ? 'bg-indigo-600/30 border-indigo-400 text-white shadow-sm'
                                : 'bg-obsidian-900 border-obsidian-700 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {style.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSummarize(selectedSummaryType)}
                        disabled={isSummarizing || !activeMeeting?.transcript}
                        className="mt-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-coral-500 hover:from-indigo-500 hover:to-coral-400 text-white text-xs sm:text-sm font-medium transition-all shadow-md shadow-indigo-500/20 flex items-center space-x-2 active:scale-95 disabled:opacity-60"
                      >
                        {isSummarizing ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Generating Summary...</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-4 h-4 text-coral-300" />
                            <span>Generate AI Summary</span>
                          </>
                        )}
                      </button>
                    </div>
                  )
                )}

                {/* Tab 2: Action Items */}
                {activeTab === 'action_items' && (
                  <ActionItemsViewer
                    key={activeMeeting.id}
                    meetingId={activeMeeting.id}
                    summary={activeMeeting?.summary}
                    actionItems={activeMeeting?.action_items}
                    onUpdateActionItem={handleUpdateActionItem}
                    onCreateActionItem={handleCreateActionItem}
                    onDeleteActionItem={handleDeleteActionItem}
                    isLoading={isMeetingLoading}
                    filename={activeMeeting?.filename}
                    onGoToTranscript={() => setActiveTab('transcript')}
                  />
                )}

                {/* Tab 3: Transcript */}
                {activeTab === 'transcript' && activeMeeting?.transcript && (
                  <TranscriptViewer
                    key={activeMeeting.id}
                    transcript={activeMeeting.transcript}
                    segments={activeMeeting.segments || []}
                    audioUrl={activeMeeting.has_audio ? API_ENDPOINTS.meetingAudio(activeMeeting.id) : null}
                    isLoading={isMeetingLoading}
                    filename={activeMeeting.filename}
                    onSummarize={() => handleSummarize(selectedSummaryType)}
                    isSummarizing={isSummarizing}
                  />
                )}
              </div>
            )}
          </div>

          {/* Persistent History Sidebar (Stacks naturally on mobile/tablet, right column on desktop) */}
          <div className="lg:col-span-4 w-full">
            <MeetingHistory
              meetings={meetings}
              onSelectMeeting={handleSelectHistoryMeeting}
              activeMeetingId={activeMeeting?.id}
              onDeleteMeeting={handleDeleteMeeting}
              onRefresh={fetchMeetings}
              isLoading={isHistoryLoading}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
