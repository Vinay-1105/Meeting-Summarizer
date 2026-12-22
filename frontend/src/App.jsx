import React, { useState, useEffect, useCallback, useRef } from 'react';
import Navbar from './components/Navbar';
import AudioUploader from './components/AudioUploader';
import TranscriptViewer from './components/TranscriptViewer';
import SummaryCard from './components/SummaryCard';
import ActionItemsViewer from './components/ActionItemsViewer';
import MeetingIntelligencePanel from './components/MeetingIntelligencePanel';
import MeetingHistory from './components/MeetingHistory';
import FollowUpEmailModal from './components/FollowUpEmailModal';
import AnalyticsDashboard from './components/AnalyticsDashboard';
import AllActionItemsPage from './components/AllActionItemsPage';
import ThemeSelector from './components/ThemeSelector';
import {
  Sparkles,
  Mic,
  FileText,
  ListChecks,
  AlertCircle,
  CheckCircle2,
  Loader2,
  RotateCcw,
  ArrowLeft,
  X,
  History,
  Pin,
  Star,
  Archive,
  ArchiveRestore,
  Pencil,
  Check,
  Lightbulb
} from 'lucide-react';
import { API_ENDPOINTS } from './config';
import { apiDownload, apiRequest, LONG_REQUEST_TIMEOUT_MS, triggerBlobDownload } from './utils/api';
import {
  buildMeetingAskUrl,
  buildMeetingIntelligenceUrl,
  isCurrentMeetingResponse,
  trimQaHistoryForApi,
} from './utils/meetingIntelligence';
import {
  DEFAULT_HISTORY_FILTERS,
  MAX_MEETING_TITLE_LENGTH,
  buildBulkMeetingsUrl,
  buildMeetingRenameUrl,
  buildMeetingsListUrl,
  getMeetingDisplayTitle,
} from './utils/meetingFilters';
import {
  getStoredThemePreference,
  saveThemePreference,
  getSystemPrefersDark,
  resolveEffectiveTheme,
  applyThemeToDocument,
  subscribeSystemThemeChange,
} from './utils/theme';

const COLD_START_NOTICE_DELAY_MS = 5000;
const RECENT_MEETINGS_STORAGE_KEY = 'meetwise_recent_ids';

function loadStoredRecentIds() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage?.getItem(RECENT_MEETINGS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => Number.isInteger(id)).slice(0, 5) : [];
  } catch {
    return [];
  }
}

function persistRecentIds(ids) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(RECENT_MEETINGS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota/privacy failures
  }
}

export default function App() {
  const [activeMeeting, setActiveMeeting] = useState(null);
  const [meetings, setMeetings] = useState([]);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [step, setStep] = useState(1);
  const [activeTab, setActiveTab] = useState('summary'); // 'summary' | 'action_items' | 'transcript'
  const [activeView, setActiveView] = useState('workspace'); // 'workspace' | 'analytics' | 'action_items'
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [selectedSummaryType, setSelectedSummaryType] = useState('executive');
  const [historyFilters, setHistoryFilters] = useState(() => ({ ...DEFAULT_HISTORY_FILTERS }));
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPagination, setHistoryPagination] = useState({
    page: 1,
    per_page: 20,
    total: 0,
    pages: 0,
    has_next: false,
    has_prev: false,
  });
  const [historyTotalUnfiltered, setHistoryTotalUnfiltered] = useState(null);
  const [historyCounts, setHistoryCounts] = useState({
    active: 0,
    archived: 0,
    favorites: 0,
    pinned: 0,
  });
  const [isWorkspaceRenaming, setIsWorkspaceRenaming] = useState(false);
  const [workspaceTitleDraft, setWorkspaceTitleDraft] = useState('');
  const [workspaceRenameError, setWorkspaceRenameError] = useState(null);
  const [isWorkspaceOrgSaving, setIsWorkspaceOrgSaving] = useState(false);
  const [totalPendingActionItems, setTotalPendingActionItems] = useState(0);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const [isMeetingLoading, setIsMeetingLoading] = useState(false);
  const [showSummarySuccess, setShowSummarySuccess] = useState(false);
  const [exportingFormat, setExportingFormat] = useState(null); // null | 'pdf' | 'docx' | 'csv'
  const [exportError, setExportError] = useState(null);
  const [emailDraftsByMeeting, setEmailDraftsByMeeting] = useState({});
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const [isGeneratingEmail, setIsGeneratingEmail] = useState(false);
  const [emailError, setEmailError] = useState(null);
  const [analyticsData, setAnalyticsData] = useState(null);
  const [isAnalyticsLoading, setIsAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState(null);
  const [globalItemsData, setGlobalItemsData] = useState({
    items: [],
    total_count: 0,
    filtered_count: 0,
    assignees: [],
    pagination: {
      page: 1,
      per_page: 20,
      total: 0,
      pages: 0,
      has_next: false,
      has_prev: false,
    },
  });
  const [globalFilters, setGlobalFilters] = useState({
    status: 'all',
    priority: 'all',
    assignee: 'all',
    deadline: 'all',
    q: '',
  });
  const [globalPage, setGlobalPage] = useState(1);
  const [isGlobalItemsLoading, setIsGlobalItemsLoading] = useState(false);
  const [globalItemsError, setGlobalItemsError] = useState(null);
  const [showColdStartNotice, setShowColdStartNotice] = useState(false);
  const [themeMode, setThemeMode] = useState(() => getStoredThemePreference());
  const [systemPrefersDark, setSystemPrefersDark] = useState(() => getSystemPrefersDark());
  const [recentlyOpenedIds, setRecentlyOpenedIds] = useState(() => loadStoredRecentIds());
  const [qaSessionsByMeeting, setQaSessionsByMeeting] = useState({});
  const [isAsking, setIsAsking] = useState(false);
  const [askError, setAskError] = useState(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState('');
  const [intelligenceCachedByMeeting, setIntelligenceCachedByMeeting] = useState({});
  const [isIntelligenceLoading, setIsIntelligenceLoading] = useState(false);
  const [isIntelligenceRefreshing, setIsIntelligenceRefreshing] = useState(false);
  const [intelligenceError, setIntelligenceError] = useState(null);
  const [transcriptSeekRequest, setTranscriptSeekRequest] = useState(null);

  const effectiveTheme = resolveEffectiveTheme(themeMode, systemPrefersDark);

  const isMountedRef = useRef(true);
  const activeMeetingIdRef = useRef(null);
  const historySearchInputRef = useRef(null);
  const historyRequestIdRef = useRef(0);
  const detailRequestIdRef = useRef(0);
  const globalItemsRequestIdRef = useRef(0);
  const askRequestIdRef = useRef(0);
  const intelligenceRequestIdRef = useRef(0);
  const orgMutationInFlightRef = useRef(false);
  const historyAbortRef = useRef(null);
  const detailAbortRef = useRef(null);
  const analyticsAbortRef = useRef(null);
  const globalItemsAbortRef = useRef(null);
  const askAbortRef = useRef(null);
  const intelligenceAbortRef = useRef(null);
  const autoIntelAttemptedRef = useRef({});
  const transcribeInFlightRef = useRef(false);
  const summarizeInFlightRef = useRef(false);

  activeMeetingIdRef.current = activeMeeting?.id ?? null;

  useEffect(() => {
    applyThemeToDocument(effectiveTheme);
  }, [effectiveTheme]);

  useEffect(() => {
    return subscribeSystemThemeChange((prefersDark) => {
      setSystemPrefersDark(prefersDark);
    });
  }, []);

  const handleChangeTheme = useCallback((nextMode) => {
    setThemeMode(nextMode);
    saveThemePreference(nextMode);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      historyAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      analyticsAbortRef.current?.abort();
      globalItemsAbortRef.current?.abort();
      askAbortRef.current?.abort();
      intelligenceAbortRef.current?.abort();
    };
  }, []);

  // Fetch paginated meeting metadata from backend SQLite/PostgreSQL with server-side search & filters
  const fetchMeetings = useCallback(async (pageToLoad = historyPage, filtersToApply = historyFilters) => {
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;

    const reqId = ++historyRequestIdRef.current;
    setIsHistoryLoading(true);
    setHistoryError(null);
    try {
      const url = buildMeetingsListUrl(API_ENDPOINTS.meetings, {
        page: pageToLoad,
        ...filtersToApply,
      });
      const data = await apiRequest(url, {
        signal: controller.signal,
      });
      if (!isMountedRef.current || controller.signal.aborted || reqId !== historyRequestIdRef.current) {
        return;
      }

      if (Array.isArray(data)) {
        setMeetings(data);
        setHistoryPagination({
          page: 1,
          per_page: data.length || 20,
          total: data.length,
          pages: data.length > 0 ? 1 : 0,
          has_next: false,
          has_prev: false,
        });
        setHistoryTotalUnfiltered(data.length);
        setTotalPendingActionItems(
          data.reduce((sum, m) => sum + (m.task_insights?.pending || 0), 0)
        );
      } else {
        const items = Array.isArray(data?.items) ? data.items : [];
        const total = data?.total ?? items.length;
        const pages = data?.pages ?? (items.length > 0 ? 1 : 0);
        if (pages > 0 && pageToLoad > pages) {
          setHistoryPage(pages);
          return;
        }
        setMeetings(items);
        setHistoryPagination({
          page: data?.page ?? pageToLoad,
          per_page: data?.per_page ?? 20,
          total,
          pages,
          has_next: Boolean(data?.has_next),
          has_prev: Boolean(data?.has_prev),
        });
        setHistoryTotalUnfiltered(
          typeof data?.total_unfiltered === 'number' ? data.total_unfiltered : total
        );
        setHistoryCounts({
          active: typeof data?.active_total === 'number' ? data.active_total : total,
          archived: typeof data?.archived_total === 'number' ? data.archived_total : 0,
          favorites: typeof data?.favorites_total === 'number' ? data.favorites_total : 0,
          pinned: typeof data?.pinned_total === 'number' ? data.pinned_total : 0,
        });
        setTotalPendingActionItems(
          typeof data?.total_pending_action_items === 'number'
            ? data.total_pending_action_items
            : items.reduce((sum, m) => sum + (m.task_insights?.pending || 0), 0)
        );
      }
    } catch (err) {
      if (!isMountedRef.current || err?.isAborted || reqId !== historyRequestIdRef.current) return;
      const msg = err.message || 'Failed to load meeting history.';
      setHistoryError(msg);
      setErrorMessage(msg);
    } finally {
      if (isMountedRef.current && reqId === historyRequestIdRef.current) {
        setIsHistoryLoading(false);
      }
    }
  }, [historyPage, historyFilters]);

  useEffect(() => {
    fetchMeetings(historyPage, historyFilters);
  }, [historyPage, historyFilters, fetchMeetings]);

  const fetchAnalytics = useCallback(async () => {
    analyticsAbortRef.current?.abort();
    const controller = new AbortController();
    analyticsAbortRef.current = controller;

    setIsAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const data = await apiRequest(API_ENDPOINTS.analytics, {
        signal: controller.signal,
      });
      if (!isMountedRef.current || controller.signal.aborted) return;
      setAnalyticsData(data);
    } catch (err) {
      if (!isMountedRef.current || err?.isAborted) return;
      setAnalyticsError(err.message || 'Failed to load analytics.');
    } finally {
      if (isMountedRef.current && analyticsAbortRef.current === controller) {
        setIsAnalyticsLoading(false);
      }
    }
  }, []);

  const fetchGlobalActionItems = useCallback(async (filtersToApply, pageToLoad = 1) => {
    globalItemsAbortRef.current?.abort();
    const controller = new AbortController();
    globalItemsAbortRef.current = controller;

    const reqId = ++globalItemsRequestIdRef.current;
    setIsGlobalItemsLoading(true);
    setGlobalItemsError(null);
    try {
      const data = await apiRequest(
        API_ENDPOINTS.globalActionItems({ ...filtersToApply, page: pageToLoad }),
        { signal: controller.signal }
      );
      if (!isMountedRef.current || controller.signal.aborted || reqId !== globalItemsRequestIdRef.current) {
        return;
      }
      const items = Array.isArray(data?.items) ? data.items : [];
      const filteredCount = data?.filtered_count ?? data?.total ?? items.length;
      setGlobalItemsData({
        items,
        total_count: data?.total_count ?? 0,
        filtered_count: filteredCount,
        assignees: Array.isArray(data?.assignees) ? data.assignees : [],
        pagination: {
          page: data?.page ?? pageToLoad,
          per_page: data?.per_page ?? 20,
          total: filteredCount,
          pages: data?.pages ?? (filteredCount > 0 ? 1 : 0),
          has_next: Boolean(data?.has_next),
          has_prev: Boolean(data?.has_prev),
        },
      });
    } catch (err) {
      if (!isMountedRef.current || err?.isAborted || reqId !== globalItemsRequestIdRef.current) {
        return;
      }
      setGlobalItemsError(err.message || 'Failed to load action items.');
    } finally {
      if (isMountedRef.current && reqId === globalItemsRequestIdRef.current) {
        setIsGlobalItemsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const isInitialSlowLoad =
      isHistoryLoading || isAnalyticsLoading || isGlobalItemsLoading || isMeetingLoading;
    if (!isInitialSlowLoad) {
      setShowColdStartNotice(false);
      return undefined;
    }

    const timerId = setTimeout(() => {
      if (isMountedRef.current) {
        setShowColdStartNotice(true);
      }
    }, COLD_START_NOTICE_DELAY_MS);

    return () => clearTimeout(timerId);
  }, [isHistoryLoading, isAnalyticsLoading, isGlobalItemsLoading, isMeetingLoading]);

  useEffect(() => {
    if (activeView === 'analytics') {
      fetchAnalytics();
    }
  }, [activeView, fetchAnalytics]);

  useEffect(() => {
    if (activeView === 'action_items') {
      fetchGlobalActionItems(globalFilters, globalPage);
    }
  }, [activeView, globalFilters, globalPage, fetchGlobalActionItems]);

  // 2. Transcribe uploaded meeting (accepts explicit meeting object to avoid stale closures)
  const handleTranscribe = async (meetingId, meetingSnapshot = null) => {
    if (transcribeInFlightRef.current) return;
    const targetMeeting = meetingSnapshot || activeMeeting;
    const targetId = meetingId || targetMeeting?.id;
    if (!targetId) {
      setErrorMessage('Missing meeting ID for transcription.');
      return;
    }

    transcribeInFlightRef.current = true;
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
      if (!isMountedRef.current) return;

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
        intelligence: null,
      };
      delete autoIntelAttemptedRef.current[updatedMeeting.id];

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
      if (!isMountedRef.current || err?.isAborted) return;
      setErrorMessage(err.message || 'Transcription failed. You can retry without re-uploading.');
      setActiveMeeting((prev) =>
        prev && prev.id === targetId ? { ...prev, status: 'failed' } : prev
      );
      setMeetings((prev) =>
        prev.map((m) => (m.id === targetId ? { ...m, status: 'failed' } : m))
      );
    } finally {
      transcribeInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsTranscribing(false);
      }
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

    // Prepend new meeting to history sidebar page 1 immediately
    setHistoryFilters({ ...DEFAULT_HISTORY_FILTERS });
    setHistoryPage(1);
    setMeetings((prev) => [newMeeting, ...prev.filter((m) => m.id !== newMeeting.id)]);
    setHistoryPagination((prev) => ({ ...prev, total: (prev.total || 0) + 1 }));
    setHistoryTotalUnfiltered((prev) => (typeof prev === 'number' ? prev + 1 : null));

    await handleTranscribe(newMeeting.id, newMeeting);
  };

  // 3. Summarize active meeting transcript in the requested summary style
  const handleSummarize = async (summaryTypeOverride = null, replaceActionItems = null) => {
    if (!activeMeeting?.transcript || summarizeInFlightRef.current) return;

    const targetId = activeMeeting.id;
    const chosenType = summaryTypeOverride || selectedSummaryType || 'executive';
    summarizeInFlightRef.current = true;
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
      if (!isMountedRef.current) return;

      const serverMeeting = data.meeting || {};
      const updatedFields = {
        ...serverMeeting,
        summary: data.summary,
        summary_type: data.summary_type || chosenType,
        action_items: data.action_items ?? serverMeeting.action_items,
        status: serverMeeting.status || 'completed',
        intelligence: null,
      };
      delete autoIntelAttemptedRef.current[targetId];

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

      fetchMeetings(historyPage);
      if (activeView === 'analytics') {
        fetchAnalytics();
      } else if (activeView === 'action_items') {
        fetchGlobalActionItems(globalFilters, globalPage);
      }

      setStep(3);
      setActiveTab('summary');
      setShowSummarySuccess(true);
      setTimeout(() => {
        if (isMountedRef.current) {
          setShowSummarySuccess(false);
        }
      }, 3500);
    } catch (err) {
      if (!isMountedRef.current || err?.isAborted) return;
      setErrorMessage(err.message || 'Summarization error occurred.');
      setShowSummarySuccess(false);
    } finally {
      summarizeInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsSummarizing(false);
      }
    }
  };

  // Handle meeting deletion with proper HTTP verification and rollback
  const handleDeleteMeeting = async (id) => {
    const previousMeetings = meetings;
    const previousActive = activeMeeting;
    const previousStep = step;

    setMeetings((prev) => prev.filter((m) => m.id !== id));
    setRecentlyOpenedIds((prev) => {
      const next = prev.filter((recentId) => recentId !== id);
      persistRecentIds(next);
      return next;
    });
    if (activeMeeting?.id === id) {
      askAbortRef.current?.abort();
      intelligenceAbortRef.current?.abort();
      askRequestIdRef.current += 1;
      intelligenceRequestIdRef.current += 1;
      setIsAsking(false);
      setAskError(null);
      setLastFailedQuestion('');
      setIsIntelligenceLoading(false);
      setIsIntelligenceRefreshing(false);
      setIntelligenceError(null);
      setTranscriptSeekRequest(null);
      setActiveMeeting(null);
      setStep(1);
      setShowSummarySuccess(false);
    }

    try {
      await apiRequest(API_ENDPOINTS.meetingById(id), { method: 'DELETE' });
      if (!isMountedRef.current) return;
      fetchMeetings(historyPage);
      if (activeView === 'analytics') {
        fetchAnalytics();
      } else if (activeView === 'action_items') {
        fetchGlobalActionItems(globalFilters, globalPage);
      }
    } catch (err) {
      if (!isMountedRef.current || err?.isAborted) return;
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
      if (!isMountedRef.current) return data?.action_item;
      const created = data?.action_item;
      const newInsights = data?.task_insights;
      if (created) {
        const appendItem = (items) => (Array.isArray(items) ? [...items, created] : [created]);
        setMeetings((prev) =>
          prev.map((m) =>
            m.id === meetingId
              ? {
                  ...m,
                  action_items: appendItem(m.action_items),
                  ...(newInsights ? { task_insights: newInsights } : {}),
                }
              : m
          )
        );
        setActiveMeeting((prev) =>
          prev && prev.id === meetingId
            ? {
                ...prev,
                action_items: appendItem(prev.action_items),
                ...(newInsights ? { task_insights: newInsights } : {}),
              }
            : prev
        );
        if (!created.is_completed) {
          setTotalPendingActionItems((prev) => prev + 1);
        }
        setIntelligenceCachedByMeeting((prev) =>
          prev[meetingId] === 'stale' ? prev : { ...prev, [meetingId]: 'stale' }
        );
      }
      if (activeView === 'analytics') fetchAnalytics();
      if (activeView === 'action_items') fetchGlobalActionItems(globalFilters, globalPage);
      return created;
    } catch (err) {
      if (isMountedRef.current && !err?.isAborted) {
        setErrorMessage(err.message || 'Failed to add action item.');
      }
      throw err;
    }
  };

  const handleUpdateActionItem = async (meetingId, itemId, updates) => {
    const updateItemsList = (items, updater) =>
      Array.isArray(items) ? items.map(updater) : items;

    const previousMeetings = meetings;
    const previousActive = activeMeeting;
    const previousGlobalItems = globalItemsData;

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

    setGlobalItemsData((prev) => ({
      ...prev,
      items: prev.items.map((item) =>
        item.id === itemId && item.meeting_id === meetingId ? { ...item, ...updates } : item
      ),
    }));

    try {
      const data = await apiRequest(API_ENDPOINTS.actionItemById(meetingId, itemId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });

      const savedItem = data?.action_item;
      const newInsights = data?.task_insights;
      if (savedItem) {
        setMeetings((prev) =>
          prev.map((m) =>
            m.id === meetingId
              ? {
                  ...m,
                  action_items: updateItemsList(m.action_items, (item) =>
                    item.id === itemId ? savedItem : item
                  ),
                  ...(newInsights ? { task_insights: newInsights } : {}),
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
                ...(newInsights ? { task_insights: newInsights } : {}),
              }
            : prev
        );
        setGlobalItemsData((prev) => ({
          ...prev,
          items: prev.items.map((item) =>
            item.id === itemId && item.meeting_id === meetingId ? { ...item, ...savedItem } : item
          ),
        }));
      }
      if ('is_completed' in updates) {
        fetchMeetings(historyPage);
      }
      if (activeView === 'analytics') fetchAnalytics();
      if (activeView === 'action_items') fetchGlobalActionItems(globalFilters, globalPage);
      return savedItem;
    } catch (err) {
      if (isMountedRef.current && !err?.isAborted) {
        setMeetings(previousMeetings);
        setActiveMeeting((prev) =>
          prev && prev.id === meetingId && previousActive?.id === meetingId ? previousActive : prev
        );
        setGlobalItemsData(previousGlobalItems);
        setErrorMessage(err.message || 'Failed to update action item.');
      }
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
      const data = await apiRequest(API_ENDPOINTS.actionItemById(meetingId, itemId), { method: 'DELETE' });
      if (!isMountedRef.current) return;
      const newInsights = data?.task_insights;
      if (newInsights) {
        setMeetings((prev) =>
          prev.map((m) => (m.id === meetingId ? { ...m, task_insights: newInsights } : m))
        );
        setActiveMeeting((prev) =>
          prev && prev.id === meetingId ? { ...prev, task_insights: newInsights } : prev
        );
      }
      fetchMeetings(historyPage);
      if (activeView === 'analytics') fetchAnalytics();
      if (activeView === 'action_items') fetchGlobalActionItems(globalFilters, globalPage);
    } catch (err) {
      if (isMountedRef.current && !err?.isAborted) {
        setMeetings(previousMeetings);
        setActiveMeeting((prev) =>
          prev && prev.id === meetingId && previousActive?.id === meetingId ? previousActive : prev
        );
        setErrorMessage(err.message || 'Failed to delete action item.');
      }
      throw err;
    }
  };

  const handleExport = async (format, summaryTypeOverride = null) => {
    if (!activeMeeting?.id || exportingFormat) return;
    const meetingId = activeMeeting.id;
    const targetType = summaryTypeOverride || selectedSummaryType || 'executive';
    const baseName = (activeMeeting.filename || 'meeting').replace(/\.[^/.]+$/, '');

    let url;
    let fallbackFilename;
    if (format === 'pdf') {
      url = API_ENDPOINTS.exportPdf(meetingId, targetType);
      fallbackFilename = `${baseName}_${targetType}_summary.pdf`;
    } else if (format === 'docx') {
      url = API_ENDPOINTS.exportDocx(meetingId, targetType);
      fallbackFilename = `${baseName}_${targetType}_summary.docx`;
    } else if (format === 'csv') {
      url = API_ENDPOINTS.exportCsv(meetingId);
      fallbackFilename = `${baseName}_action_items.csv`;
    } else {
      return;
    }

    setExportingFormat(format);
    setExportError(null);
    try {
      const { blob, filename } = await apiDownload(url, fallbackFilename);
      triggerBlobDownload(blob, filename);
    } catch (err) {
      setExportError(err.message || `Failed to export ${format.toUpperCase()}.`);
    } finally {
      setExportingFormat(null);
    }
  };

  const handleGenerateFollowUpEmail = async (summaryTypeOverride = null) => {
    if (!activeMeeting?.id || isGeneratingEmail) return;
    const targetId = activeMeeting.id;
    const targetType = summaryTypeOverride || selectedSummaryType || 'executive';

    setIsGeneratingEmail(true);
    setEmailError(null);
    try {
      const data = await apiRequest(API_ENDPOINTS.followUpEmail(targetId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary_type: targetType }),
        timeoutMs: LONG_REQUEST_TIMEOUT_MS,
      });

      setEmailDraftsByMeeting((prev) => ({
        ...prev,
        [targetId]: {
          subject: data.subject || data.email?.subject || '',
          body: data.email_body || '',
          summaryType: data.summary_type || targetType,
        },
      }));
    } catch (err) {
      setEmailError(err.message || 'Failed to generate follow-up email.');
    } finally {
      setIsGeneratingEmail(false);
    }
  };

  const handleOpenFollowUpEmail = () => {
    if (!activeMeeting?.id) return;
    setEmailError(null);
    setIsEmailModalOpen(true);
    const existingDraft = emailDraftsByMeeting[activeMeeting.id];
    if (!existingDraft) {
      handleGenerateFollowUpEmail(selectedSummaryType);
    }
  };

  const handleUpdateEmailDraft = (updatedDraft) => {
    if (!activeMeeting?.id) return;
    const targetId = activeMeeting.id;
    setEmailDraftsByMeeting((prev) => ({
      ...prev,
      [targetId]: {
        ...(prev[targetId] || {}),
        subject: updatedDraft.subject,
        body: updatedDraft.body,
        summaryType: prev[targetId]?.summaryType || selectedSummaryType,
      },
    }));
  };

  const handleSelectHistoryMeeting = async (meeting, targetTab = null) => {
    detailAbortRef.current?.abort();
    askAbortRef.current?.abort();
    intelligenceAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    const reqId = ++detailRequestIdRef.current;
    askRequestIdRef.current += 1;
    intelligenceRequestIdRef.current += 1;
    const hasSummary = meeting.has_summary ?? Boolean(meeting.summary);
    setRecentlyOpenedIds((prev) => {
      const next = [meeting.id, ...prev.filter((id) => id !== meeting.id)].slice(0, 5);
      persistRecentIds(next);
      return next;
    });
    setActiveView('workspace');
    setIsMobileNavOpen(false);
    setActiveMeeting(meeting);
    setSelectedSummaryType(meeting.summary_type || 'executive');
    setErrorMessage(null);
    setExportError(null);
    setEmailError(null);
    setIsEmailModalOpen(false);
    setShowSummarySuccess(false);
    setIsWorkspaceRenaming(false);
    setWorkspaceRenameError(null);
    setIsAsking(false);
    setAskError(null);
    setLastFailedQuestion('');
    setIsIntelligenceLoading(false);
    setIsIntelligenceRefreshing(false);
    setIntelligenceError(null);
    setTranscriptSeekRequest(null);
    if (targetTab) {
      setStep(hasSummary ? 3 : 2);
      setActiveTab(targetTab);
    } else if (hasSummary) {
      setStep(3);
      setActiveTab('summary');
    } else {
      setStep(2);
      setActiveTab('transcript');
    }

    setIsMeetingLoading(true);
    try {
      const fullMeeting = await apiRequest(API_ENDPOINTS.meetingById(meeting.id), {
        signal: controller.signal,
      });
      if (!isMountedRef.current || controller.signal.aborted || reqId !== detailRequestIdRef.current || !fullMeeting) {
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
      if (isMountedRef.current && !err?.isAborted && reqId === detailRequestIdRef.current) {
        setErrorMessage(err.message || 'Failed to load full meeting details.');
      }
    } finally {
      if (isMountedRef.current && reqId === detailRequestIdRef.current) {
        setIsMeetingLoading(false);
      }
    }
  };

  const handleOpenMeetingById = (meetingId, targetTab = null) => {
    const existing = meetings.find((m) => m.id === meetingId) || { id: meetingId, filename: `Meeting #${meetingId}` };
    handleSelectHistoryMeeting(existing, targetTab);
  };

  const handleReset = useCallback(() => {
    detailAbortRef.current?.abort();
    askAbortRef.current?.abort();
    intelligenceAbortRef.current?.abort();
    detailRequestIdRef.current += 1;
    askRequestIdRef.current += 1;
    intelligenceRequestIdRef.current += 1;
    setIsMeetingLoading(false);
    setActiveView('workspace');
    setIsMobileNavOpen(false);
    setActiveMeeting(null);
    setSelectedSummaryType('executive');
    setErrorMessage(null);
    setExportError(null);
    setEmailError(null);
    setIsEmailModalOpen(false);
    setIsAsking(false);
    setAskError(null);
    setLastFailedQuestion('');
    setIsIntelligenceLoading(false);
    setIsIntelligenceRefreshing(false);
    setIntelligenceError(null);
    setTranscriptSeekRequest(null);
    setStep(1);
    setActiveTab('summary');
    setShowSummarySuccess(false);
    setIsWorkspaceRenaming(false);
    setWorkspaceRenameError(null);
  }, []);

  const handleLoadIntelligence = useCallback(async (targetMeetingId, { refresh = false } = {}) => {
    if (!targetMeetingId) return;
    intelligenceAbortRef.current?.abort();
    const controller = new AbortController();
    intelligenceAbortRef.current = controller;
    const reqId = ++intelligenceRequestIdRef.current;

    if (refresh) {
      setIsIntelligenceRefreshing(true);
    } else {
      setIsIntelligenceLoading(true);
    }
    setIntelligenceError(null);

    try {
      const data = await apiRequest(buildMeetingIntelligenceUrl(API_ENDPOINTS.meetings, targetMeetingId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: Boolean(refresh) }),
        timeoutMs: LONG_REQUEST_TIMEOUT_MS,
        signal: controller.signal,
      });

      if (
        !isCurrentMeetingResponse({
          isMounted: isMountedRef.current,
          aborted: controller.signal.aborted,
          requestId: reqId,
          latestRequestId: intelligenceRequestIdRef.current,
          targetMeetingId,
          activeMeetingId: activeMeetingIdRef.current,
        })
      ) {
        return;
      }

      if (data?.intelligence) {
        setActiveMeeting((prev) =>
          prev && prev.id === targetMeetingId
            ? { ...prev, intelligence: data.intelligence }
            : prev
        );
        setIntelligenceCachedByMeeting((prev) => ({
          ...prev,
          [targetMeetingId]: Boolean(data.cached),
        }));
      }
    } catch (err) {
      if (
        !isCurrentMeetingResponse({
          isMounted: isMountedRef.current,
          aborted: Boolean(err?.isAborted || controller.signal.aborted),
          requestId: reqId,
          latestRequestId: intelligenceRequestIdRef.current,
          targetMeetingId,
          activeMeetingId: activeMeetingIdRef.current,
        })
      ) {
        return;
      }
      setIntelligenceError(err.message || 'Failed to generate meeting intelligence.');
    } finally {
      if (isMountedRef.current && reqId === intelligenceRequestIdRef.current) {
        setIsIntelligenceLoading(false);
        setIsIntelligenceRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (
      activeView !== 'workspace' ||
      activeTab !== 'insights' ||
      !activeMeeting?.id ||
      !activeMeeting?.transcript ||
      isMeetingLoading ||
      isTranscribing
    ) {
      return;
    }

    if (activeMeeting.intelligence) {
      setIntelligenceCachedByMeeting((prev) =>
        prev[activeMeeting.id] !== undefined ? prev : { ...prev, [activeMeeting.id]: true }
      );
      return;
    }

    if (!autoIntelAttemptedRef.current[activeMeeting.id]) {
      autoIntelAttemptedRef.current[activeMeeting.id] = true;
      handleLoadIntelligence(activeMeeting.id, { refresh: false });
    }
  }, [
    activeView,
    activeTab,
    activeMeeting?.id,
    activeMeeting?.transcript,
    activeMeeting?.intelligence,
    isMeetingLoading,
    isTranscribing,
    handleLoadIntelligence,
  ]);

  const handleAskQuestion = useCallback(async (rawQuestion) => {
    const targetMeetingId = activeMeeting?.id;
    const trimmed = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';
    if (!targetMeetingId || !activeMeeting?.transcript || !trimmed) {
      return false;
    }

    askAbortRef.current?.abort();
    const controller = new AbortController();
    askAbortRef.current = controller;
    const reqId = ++askRequestIdRef.current;

    setIsAsking(true);
    setAskError(null);
    setLastFailedQuestion('');

    const existingTurns = qaSessionsByMeeting[targetMeetingId] || [];
    const historyPayload = trimQaHistoryForApi(existingTurns);

    try {
      const data = await apiRequest(buildMeetingAskUrl(API_ENDPOINTS.meetings, targetMeetingId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          history: historyPayload,
        }),
        timeoutMs: LONG_REQUEST_TIMEOUT_MS,
        signal: controller.signal,
      });

      if (
        !isCurrentMeetingResponse({
          isMounted: isMountedRef.current,
          aborted: controller.signal.aborted,
          requestId: reqId,
          latestRequestId: askRequestIdRef.current,
          targetMeetingId,
          activeMeetingId: activeMeetingIdRef.current,
        })
      ) {
        return false;
      }

      const newTurn = {
        id: `${targetMeetingId}-${Date.now()}-${reqId}`,
        question: data?.question || trimmed,
        answer: data?.answer || '',
        found_in_meeting: data?.found_in_meeting !== false,
        confidence: data?.confidence || 'medium',
        citations: Array.isArray(data?.citations) ? data.citations : [],
        follow_up_suggestions: Array.isArray(data?.follow_up_suggestions)
          ? data.follow_up_suggestions
          : [],
        context_truncated: Boolean(data?.context_truncated),
      };

      setQaSessionsByMeeting((prev) => ({
        ...prev,
        [targetMeetingId]: [...(prev[targetMeetingId] || []), newTurn],
      }));
      return true;
    } catch (err) {
      if (
        !isCurrentMeetingResponse({
          isMounted: isMountedRef.current,
          aborted: Boolean(err?.isAborted || controller.signal.aborted),
          requestId: reqId,
          latestRequestId: askRequestIdRef.current,
          targetMeetingId,
          activeMeetingId: activeMeetingIdRef.current,
        })
      ) {
        return false;
      }
      setAskError(err.message || 'Failed to get an answer for your question.');
      setLastFailedQuestion(trimmed);
      return false;
    } finally {
      if (isMountedRef.current && reqId === askRequestIdRef.current) {
        setIsAsking(false);
      }
    }
  }, [activeMeeting?.id, activeMeeting?.transcript, qaSessionsByMeeting]);

  const handleClearQaHistory = useCallback(() => {
    const targetId = activeMeeting?.id;
    if (!targetId) return;
    setQaSessionsByMeeting((prev) => {
      const next = { ...prev };
      delete next[targetId];
      return next;
    });
    setAskError(null);
    setLastFailedQuestion('');
  }, [activeMeeting?.id]);

  const handleSelectCitation = useCallback((citation) => {
    if (!citation) return;
    setTranscriptSeekRequest({
      seconds:
        citation.seconds !== null &&
        citation.seconds !== undefined &&
        Number.isFinite(Number(citation.seconds))
          ? Number(citation.seconds)
          : null,
      timestamp: citation.timestamp || null,
      quote: citation.quote || null,
      nonce: Date.now() + Math.random(),
    });
    setActiveTab('transcript');
  }, []);

  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEmailModalOpen) return;

      const target = e.target;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        handleReset();
      } else if (e.key === '/') {
        e.preventDefault();
        if (isSidebarCollapsed) {
          setIsSidebarCollapsed(false);
        }
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          setIsMobileNavOpen(true);
        }
        setTimeout(() => {
          historySearchInputRef.current?.focus();
        }, 50);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [handleReset, isEmailModalOpen, isSidebarCollapsed]);

  const handleChangeHistoryFilters = useCallback((nextFilters) => {
    setHistoryFilters(nextFilters);
    setHistoryPage(1);
  }, []);

  const handleResetHistoryFilters = useCallback(() => {
    setHistoryFilters({ ...DEFAULT_HISTORY_FILTERS });
    setHistoryPage(1);
  }, []);

  const handleUpdateMeetingOrg = useCallback(async (meetingId, updates) => {
    if (!meetingId || orgMutationInFlightRef.current) return null;
    orgMutationInFlightRef.current = true;
    setIsWorkspaceOrgSaving(true);
    setErrorMessage(null);
    try {
      const data = await apiRequest(API_ENDPOINTS.meetingById(meetingId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      if (!isMountedRef.current) return data?.meeting;
      const updated = data?.meeting;
      if (updated) {
        setMeetings((prev) => prev.map((m) => (m.id === meetingId ? { ...m, ...updated } : m)));
        setActiveMeeting((prev) => (prev && prev.id === meetingId ? { ...prev, ...updated } : prev));
      }
      if (typeof data?.total_pending_action_items === 'number') {
        setTotalPendingActionItems(data.total_pending_action_items);
      }
      fetchMeetings(historyPage, historyFilters);
      if (activeView === 'analytics') fetchAnalytics();
      if (activeView === 'action_items') fetchGlobalActionItems(globalFilters, globalPage);
      return updated;
    } catch (err) {
      if (isMountedRef.current && !err?.isAborted) {
        setErrorMessage(err.message || 'Failed to update meeting.');
      }
      throw err;
    } finally {
      orgMutationInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsWorkspaceOrgSaving(false);
      }
    }
  }, [historyPage, historyFilters, fetchMeetings, activeView, fetchAnalytics, fetchGlobalActionItems, globalFilters, globalPage]);

  const handleRenameMeeting = useCallback(async (meetingId, rawTitle) => {
    if (!meetingId) return null;
    const trimmed = typeof rawTitle === 'string' ? rawTitle.replace(/[\r\n\t]+/g, ' ').trim() : '';
    if (!trimmed) {
      throw new Error('Meeting title cannot be blank.');
    }
    if (trimmed.length > MAX_MEETING_TITLE_LENGTH) {
      throw new Error(`Meeting title cannot exceed ${MAX_MEETING_TITLE_LENGTH} characters.`);
    }
    if (orgMutationInFlightRef.current) return null;
    orgMutationInFlightRef.current = true;
    setIsWorkspaceOrgSaving(true);
    setErrorMessage(null);
    try {
      const data = await apiRequest(buildMeetingRenameUrl(API_ENDPOINTS.meetings, meetingId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: trimmed }),
      });
      if (!isMountedRef.current) return data?.meeting;
      const updated = data?.meeting;
      if (updated) {
        setMeetings((prev) => prev.map((m) => (m.id === meetingId ? { ...m, ...updated } : m)));
        setActiveMeeting((prev) => (prev && prev.id === meetingId ? { ...prev, ...updated } : prev));
      }
      fetchMeetings(historyPage, historyFilters);
      if (activeView === 'analytics') fetchAnalytics();
      if (activeView === 'action_items') fetchGlobalActionItems(globalFilters, globalPage);
      return updated;
    } catch (err) {
      if (isMountedRef.current && !err?.isAborted) {
        setErrorMessage(err.message || 'Failed to rename meeting.');
      }
      throw err;
    } finally {
      orgMutationInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsWorkspaceOrgSaving(false);
      }
    }
  }, [historyPage, historyFilters, fetchMeetings, activeView, fetchAnalytics, fetchGlobalActionItems, globalFilters, globalPage]);

  const handleBulkMeetingAction = useCallback(async (meetingIds, action) => {
    if (!Array.isArray(meetingIds) || meetingIds.length === 0 || orgMutationInFlightRef.current) return null;
    orgMutationInFlightRef.current = true;
    setIsWorkspaceOrgSaving(true);
    setErrorMessage(null);
    try {
      const data = await apiRequest(buildBulkMeetingsUrl(API_ENDPOINTS.meetings), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meeting_ids: meetingIds, action }),
      });
      if (!isMountedRef.current) return data;
      const updatedList = Array.isArray(data?.meetings) ? data.meetings : [];
      const updatedById = new Map(updatedList.map((m) => [m.id, m]));
      if (updatedById.size > 0) {
        setMeetings((prev) =>
          prev.map((m) => (updatedById.has(m.id) ? { ...m, ...updatedById.get(m.id) } : m))
        );
        setActiveMeeting((prev) =>
          prev && updatedById.has(prev.id) ? { ...prev, ...updatedById.get(prev.id) } : prev
        );
      }
      if (typeof data?.total_pending_action_items === 'number') {
        setTotalPendingActionItems(data.total_pending_action_items);
      }
      fetchMeetings(historyPage, historyFilters);
      if (activeView === 'analytics') fetchAnalytics();
      if (activeView === 'action_items') fetchGlobalActionItems(globalFilters, globalPage);
      return data;
    } catch (err) {
      if (isMountedRef.current && !err?.isAborted) {
        setErrorMessage(err.message || 'Failed to apply bulk meeting action.');
      }
      throw err;
    } finally {
      orgMutationInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsWorkspaceOrgSaving(false);
      }
    }
  }, [historyPage, historyFilters, fetchMeetings, activeView, fetchAnalytics, fetchGlobalActionItems, globalFilters, globalPage]);

  const handleStartWorkspaceRename = () => {
    if (!activeMeeting) return;
    setWorkspaceTitleDraft(getMeetingDisplayTitle(activeMeeting));
    setWorkspaceRenameError(null);
    setIsWorkspaceRenaming(true);
  };

  const handleSaveWorkspaceRename = async (e) => {
    e?.preventDefault?.();
    if (!activeMeeting) return;
    const trimmed = workspaceTitleDraft.replace(/[\r\n\t]+/g, ' ').trim();
    if (!trimmed) {
      setWorkspaceRenameError('Title cannot be blank.');
      return;
    }
    if (trimmed.length > MAX_MEETING_TITLE_LENGTH) {
      setWorkspaceRenameError(`Title cannot exceed ${MAX_MEETING_TITLE_LENGTH} characters.`);
      return;
    }
    try {
      await handleRenameMeeting(activeMeeting.id, trimmed);
      setIsWorkspaceRenaming(false);
      setWorkspaceRenameError(null);
    } catch (err) {
      setWorkspaceRenameError(err?.message || 'Failed to rename meeting.');
    }
  };

  const activeDisplayTitle = activeMeeting ? getMeetingDisplayTitle(activeMeeting) : '';

  const handleChangeGlobalFilters = (nextFilters) => {
    setGlobalFilters(nextFilters);
    setGlobalPage(1);
  };

  const handleResetGlobalFilters = () => {
    setGlobalFilters({ status: 'all', priority: 'all', assignee: 'all', deadline: 'all', q: '' });
    setGlobalPage(1);
  };

  const pendingActionItemsCount = totalPendingActionItems;

  const viewTitles = {
    workspace: 'Workspace',
    analytics: 'Analytics',
    action_items: 'All Action Items',
  };

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col lg:flex-row font-sans selection:bg-accent/25 selection:text-ink">
      <Navbar
        onReset={handleReset}
        activeView={activeView}
        onNavigateView={setActiveView}
        pendingActionItemsCount={pendingActionItemsCount}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        isMobileOpen={isMobileNavOpen}
        onOpenMobile={() => setIsMobileNavOpen(true)}
        onCloseMobile={() => setIsMobileNavOpen(false)}
        historyCount={historyCounts.active || historyTotalUnfiltered || meetings.length}
        themeMode={themeMode}
        effectiveTheme={effectiveTheme}
        onChangeTheme={handleChangeTheme}
      >
        <MeetingHistory
          meetings={meetings}
          onSelectMeeting={handleSelectHistoryMeeting}
          activeMeetingId={activeMeeting?.id}
          onDeleteMeeting={handleDeleteMeeting}
          onUpdateMeetingOrg={handleUpdateMeetingOrg}
          onRenameMeeting={handleRenameMeeting}
          onBulkAction={handleBulkMeetingAction}
          onRefresh={() => fetchMeetings(historyPage, historyFilters)}
          isLoading={isHistoryLoading}
          error={historyError}
          pagination={historyPagination}
          totalUnfiltered={historyTotalUnfiltered}
          libraryCounts={historyCounts}
          filters={historyFilters}
          onChangeFilters={handleChangeHistoryFilters}
          onResetFilters={handleResetHistoryFilters}
          onPageChange={(nextPage) => setHistoryPage(nextPage)}
          recentlyOpenedIds={recentlyOpenedIds}
          searchInputRef={historySearchInputRef}
        />
      </Navbar>

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Desktop Context Top Bar */}
        <header className="hidden lg:flex h-14 px-6 xl:px-8 border-b border-line-subtle bg-canvas items-center justify-between gap-4">
          <div className="flex items-center space-x-2 text-xs min-w-0">
            <span className="font-medium text-secondary flex-shrink-0">{viewTitles[activeView] || 'Workspace'}</span>
            {activeView === 'workspace' && activeMeeting && (
              <>
                <span className="text-muted flex-shrink-0">/</span>
                <span className="font-medium text-ink truncate max-w-lg" title={activeDisplayTitle}>
                  {activeDisplayTitle}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center space-x-3 text-xs flex-shrink-0">
            {activeView === 'workspace' && activeMeeting?.status && (
              <span className="px-2 py-0.5 rounded-md bg-surface border border-line-subtle text-secondary capitalize">
                {activeMeeting.status}
              </span>
            )}
            {isSidebarCollapsed && (
              <button
                type="button"
                onClick={() => setIsSidebarCollapsed(false)}
                className="px-2.5 py-1 rounded-lg bg-surface hover:bg-elevated border border-line text-secondary hover:text-ink transition-colors duration-150 inline-flex items-center space-x-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                <History className="w-3.5 h-3.5" />
                <span>Show History</span>
              </button>
            )}
            <ThemeSelector
              compact
              themeMode={themeMode}
              effectiveTheme={effectiveTheme}
              onChangeTheme={handleChangeTheme}
            />
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {showColdStartNotice && (
            <div
              role="status"
              className="mb-5 px-4 py-3 rounded-xl bg-surface border border-line text-secondary text-xs flex items-center space-x-2.5 animate-fade-in"
            >
              <Loader2 className="w-4 h-4 text-accent animate-spin flex-shrink-0" />
              <span>The backend may be waking up. This can take up to a minute on the free hosting plan.</span>
            </div>
          )}

          {activeView === 'analytics' && (
            <AnalyticsDashboard
              analytics={analyticsData}
              isLoading={isAnalyticsLoading}
              error={analyticsError}
              onRefresh={fetchAnalytics}
              onSelectMeetingById={(meetingId) => handleOpenMeetingById(meetingId)}
              onGoToUpload={handleReset}
            />
          )}

          {activeView === 'action_items' && (
            <AllActionItemsPage
              items={globalItemsData.items}
              totalCount={globalItemsData.total_count}
              filteredCount={globalItemsData.filtered_count}
              assignees={globalItemsData.assignees}
              filters={globalFilters}
              pagination={globalItemsData.pagination}
              isLoading={isGlobalItemsLoading}
              error={globalItemsError}
              onChangeFilters={handleChangeGlobalFilters}
              onResetFilters={handleResetGlobalFilters}
              onPageChange={(nextPage) => setGlobalPage(nextPage)}
              onRefresh={() => fetchGlobalActionItems(globalFilters, globalPage)}
              onUpdateActionItem={handleUpdateActionItem}
              onOpenMeeting={(meetingId) => handleOpenMeetingById(meetingId, 'action_items')}
            />
          )}

          {activeView === 'workspace' && (
            <div className="space-y-6">
              {/* Quiet Upload Workflow Indicator (only before a meeting is selected) */}
              {!activeMeeting && (
                <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs pb-3 border-b border-line-subtle">
                  {[
                    { num: 1, label: 'Upload Audio' },
                    { num: 2, label: 'AI Transcribe' },
                    { num: 3, label: 'Smart Summary' },
                  ].map((item, idx) => {
                    const isCurrent = step === item.num;
                    const isDone = step > item.num;
                    return (
                      <div key={item.num} className="flex items-center space-x-2">
                        <span
                          className={`w-5 h-5 rounded-full text-[11px] font-semibold flex items-center justify-center border ${
                            isCurrent
                              ? 'bg-accent border-accent text-accent-contrast'
                              : isDone
                              ? 'bg-elevated border-accent/60 text-accent'
                              : 'bg-surface border-line text-secondary'
                          }`}
                        >
                          {item.num}
                        </span>
                        <span className={isCurrent ? 'font-medium text-ink' : 'text-secondary'}>
                          {item.label}
                        </span>
                        {idx < 2 && <span className="hidden sm:inline text-muted/60 pl-3">—</span>}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Global Error message */}
              {errorMessage && (
                <div
                  role="alert"
                  className="px-4 py-3 rounded-xl bg-status-dangerBg border border-status-danger/35 text-status-danger text-sm flex items-start space-x-3 animate-fade-in"
                >
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-ink">Notice</p>
                    <p className="text-xs text-status-danger mt-0.5">{errorMessage}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setErrorMessage(null)}
                    aria-label="Dismiss error message"
                    className="p-1 rounded-lg text-secondary hover:text-ink hover:bg-elevated transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Summary Completion Flash Toast */}
              {showSummarySuccess && (
                <div
                  role="status"
                  className="px-4 py-3 rounded-xl bg-surface border border-status-success/40 text-ink text-xs flex items-center justify-between animate-fade-in"
                >
                  <div className="flex items-center space-x-2">
                    <CheckCircle2 className="w-4 h-4 text-status-success flex-shrink-0" />
                    <span>Summary synthesized with Key Decisions and Action Items.</span>
                  </div>
                  <span className="text-[11px] font-medium text-status-success">Ready</span>
                </div>
              )}

              {/* Step 1: Uploading Audio */}
              {!activeMeeting && (
                <div className="max-w-2xl mx-auto space-y-5">
                  <div className="bg-surface rounded-xl p-6 sm:p-8 border border-line">
                    <div className="mb-5">
                      <p className="text-[11px] font-medium uppercase tracking-wider text-accent mb-1">
                        Meetwise · Meetings, made actionable.
                      </p>
                      <h1 className="text-lg sm:text-xl font-semibold text-ink tracking-tight">
                        Turn Meetings into Action
                      </h1>
                      <p className="text-xs sm:text-sm text-secondary mt-1 leading-relaxed">
                        Upload an audio recording to extract timestamped transcripts, structured summaries, key decisions, and trackable action items.
                      </p>
                    </div>
                    <AudioUploader onUploadSuccess={handleUploadSuccess} isProcessing={isTranscribing} />
                  </div>

                  {(historyPagination.total > 0 || meetings.length > 0) && (
                    <div className="lg:hidden flex justify-center">
                      <button
                        type="button"
                        onClick={() => setIsMobileNavOpen(true)}
                        className="text-xs font-medium text-secondary hover:text-accent transition-colors inline-flex items-center space-x-1.5"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Browse past meetings ({historyPagination.total || meetings.length})</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Transcription in progress loading screen */}
              {isTranscribing && (
                <div className="bg-surface rounded-xl p-8 sm:p-12 border border-line text-center flex flex-col items-center justify-center space-y-4">
                  <div className="relative">
                    <div className="w-12 h-12 rounded-full border-2 border-line border-t-accent animate-spin" />
                    <Mic className="w-5 h-5 text-accent absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
                  </div>
                  <div className="max-w-sm">
                    <h3 className="text-base font-semibold text-ink">Transcribing Meeting Audio</h3>
                    <p className="text-xs text-secondary mt-1.5 leading-relaxed">
                      Running Groq Whisper Turbo in the cloud. Converting speech to timestamped text...
                    </p>
                  </div>
                </div>
              )}

              {/* Loading selected historical meeting details */}
              {activeMeeting && !activeMeeting.transcript && !isTranscribing && isMeetingLoading && (
                <div className="bg-surface rounded-xl p-8 sm:p-12 border border-line text-center flex flex-col items-center justify-center space-y-3">
                  <Loader2 className="w-6 h-6 text-accent animate-spin" />
                  <div>
                    <h3 className="text-base font-semibold text-ink">Loading Meeting Details</h3>
                    <p className="text-xs text-secondary mt-1">{activeMeeting.filename || 'Fetching transcript & summary...'}</p>
                  </div>
                </div>
              )}

              {/* Uploaded / Failed Transcription Recovery Screen */}
              {activeMeeting && !activeMeeting.transcript && !isTranscribing && !isMeetingLoading && (
                <div className="bg-surface rounded-xl p-8 sm:p-10 border border-line text-center flex flex-col items-center justify-center space-y-4">
                  <div className="w-11 h-11 rounded-xl bg-status-dangerBg border border-status-danger/35 text-status-danger flex items-center justify-center">
                    <AlertCircle className="w-5 h-5" />
                  </div>

                  <div className="max-w-md space-y-1.5">
                    <span className="inline-block text-[11px] font-medium uppercase tracking-wider text-secondary">
                      Status: {activeMeeting.status || 'uploaded'}
                    </span>
                    <h3 className="text-base font-semibold text-ink truncate max-w-md">
                      {activeMeeting.filename || 'Uploaded Recording'}
                    </h3>
                    <p className="text-xs sm:text-sm text-secondary leading-relaxed">
                      {errorMessage
                        ? 'Transcription did not complete. Your audio recording is still saved on the server—you can retry without uploading it again.'
                        : 'This recording has been uploaded and is ready for transcription.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => handleTranscribe(activeMeeting.id, activeMeeting)}
                      className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs sm:text-sm font-semibold transition-colors inline-flex items-center space-x-2"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>{activeMeeting.status === 'failed' ? 'Retry Transcription' : 'Start Transcription'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleReset}
                      className="px-4 py-2 rounded-lg bg-elevated hover:bg-subtle text-ink border border-line text-xs sm:text-sm font-medium transition-colors inline-flex items-center space-x-2"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Upload Another File</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Results Tabbed Interface */}
              {activeMeeting?.transcript && !isTranscribing && (
                <div className="space-y-5">
                  {activeMeeting.is_archived && (
                    <div className="px-4 py-2.5 rounded-xl bg-surface border border-line text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="text-secondary">
                        This meeting is <strong className="text-ink">archived</strong> and excluded from active counts and analytics.
                      </span>
                      <button
                        type="button"
                        disabled={isWorkspaceOrgSaving}
                        onClick={() => handleUpdateMeetingOrg(activeMeeting.id, { is_archived: false })}
                        className="px-3 py-1 rounded-lg bg-elevated hover:bg-subtle border border-line text-ink font-medium inline-flex items-center space-x-1.5 disabled:opacity-50"
                      >
                        <ArchiveRestore className="w-3.5 h-3.5 text-accent" />
                        <span>Restore to Active Library</span>
                      </button>
                    </div>
                  )}

                  {/* Meeting Header & Task Insights Strip */}
                  <div className="pb-4 border-b border-line-subtle flex flex-col md:flex-row md:items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      {isWorkspaceRenaming ? (
                        <form onSubmit={handleSaveWorkspaceRename} className="space-y-1.5 max-w-xl">
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              autoFocus
                              maxLength={MAX_MEETING_TITLE_LENGTH}
                              aria-label="Edit meeting title"
                              value={workspaceTitleDraft}
                              onChange={(e) => {
                                setWorkspaceTitleDraft(e.target.value);
                                if (workspaceRenameError) setWorkspaceRenameError(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setIsWorkspaceRenaming(false);
                                  setWorkspaceRenameError(null);
                                }
                              }}
                              className="flex-1 min-w-0 h-9 bg-input border border-accent rounded-lg px-3 text-sm font-medium text-ink focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={isWorkspaceOrgSaving}
                              aria-label="Save meeting title"
                              className="h-9 px-3 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-semibold inline-flex items-center space-x-1 disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsWorkspaceRenaming(false);
                                setWorkspaceRenameError(null);
                              }}
                              aria-label="Cancel rename"
                              className="h-9 px-2.5 rounded-lg bg-surface hover:bg-elevated border border-line text-secondary hover:text-ink text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                          {workspaceRenameError && (
                            <p role="alert" className="text-xs text-status-danger">{workspaceRenameError}</p>
                          )}
                        </form>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <h1 className="text-lg sm:text-xl font-semibold text-ink tracking-tight break-words">
                            {activeDisplayTitle}
                          </h1>
                          <div className="inline-flex items-center space-x-1 flex-shrink-0">
                            <button
                              type="button"
                              onClick={handleStartWorkspaceRename}
                              aria-label="Rename meeting"
                              title="Rename meeting"
                              className="p-1.5 rounded-lg text-secondary hover:text-ink hover:bg-elevated border border-transparent hover:border-line transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isWorkspaceOrgSaving}
                              onClick={() => handleUpdateMeetingOrg(activeMeeting.id, { is_pinned: !activeMeeting.is_pinned })}
                              aria-label={activeMeeting.is_pinned ? 'Unpin meeting' : 'Pin meeting'}
                              title={activeMeeting.is_pinned ? 'Unpin meeting' : 'Pin meeting'}
                              className={`p-1.5 rounded-lg border transition-colors ${
                                activeMeeting.is_pinned
                                  ? 'bg-elevated border-accent/40 text-accent'
                                  : 'border-transparent text-secondary hover:text-ink hover:bg-elevated hover:border-line'
                              }`}
                            >
                              <Pin className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isWorkspaceOrgSaving}
                              onClick={() => handleUpdateMeetingOrg(activeMeeting.id, { is_favorite: !activeMeeting.is_favorite })}
                              aria-label={activeMeeting.is_favorite ? 'Remove from favourites' : 'Add to favourites'}
                              title={activeMeeting.is_favorite ? 'Remove from favourites' : 'Add to favourites'}
                              className={`p-1.5 rounded-lg border transition-colors ${
                                activeMeeting.is_favorite
                                  ? 'bg-elevated border-status-warning/40 text-status-warning'
                                  : 'border-transparent text-secondary hover:text-ink hover:bg-elevated hover:border-line'
                              }`}
                            >
                              <Star className={`w-3.5 h-3.5 ${activeMeeting.is_favorite ? 'fill-current' : ''}`} />
                            </button>
                            <button
                              type="button"
                              disabled={isWorkspaceOrgSaving}
                              onClick={() => handleUpdateMeetingOrg(activeMeeting.id, { is_archived: !activeMeeting.is_archived })}
                              aria-label={activeMeeting.is_archived ? 'Restore meeting' : 'Archive meeting'}
                              title={activeMeeting.is_archived ? 'Restore meeting' : 'Archive meeting'}
                              className="p-1.5 rounded-lg border border-transparent text-secondary hover:text-ink hover:bg-elevated hover:border-line transition-colors"
                            >
                              {activeMeeting.is_archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>
                      )}
                      {activeMeeting.title && activeMeeting.title !== activeMeeting.filename && (
                        <p className="text-[11px] text-secondary truncate" title={activeMeeting.filename}>
                          Source file: {activeMeeting.filename}
                        </p>
                      )}
                    </div>

                    {activeMeeting?.task_insights && (activeMeeting.task_insights.total > 0 || activeMeeting.summary) && (
                      <div
                        aria-label="Meeting task insights"
                        className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-secondary tabular-nums flex-shrink-0"
                      >
                        <span>
                          Total <strong className="text-ink">{activeMeeting.task_insights.total}</strong>
                        </span>
                        <span>
                          Done <strong className="text-status-success">{activeMeeting.task_insights.completed}</strong>
                        </span>
                        <span>
                          Pending <strong className="text-status-warning">{activeMeeting.task_insights.pending}</strong>
                        </span>
                        {activeMeeting.task_insights.overdue > 0 && (
                          <span className="text-status-danger font-medium">
                            {activeMeeting.task_insights.overdue} overdue
                          </span>
                        )}
                        <div className="flex items-center space-x-2 pl-1">
                          <div className="w-20 h-1.5 rounded-full bg-subtle overflow-hidden">
                            <div
                              className="h-full bg-accent rounded-full transition-all duration-300"
                              style={{ width: `${activeMeeting.task_insights.completion_percentage}%` }}
                            />
                          </div>
                          <span className="font-medium text-accent">
                            {activeMeeting.task_insights.completion_percentage}%
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Minimal Segmented Tabs Bar */}
                  <div
                    role="tablist"
                    aria-label="Meeting analysis views"
                    className="grid grid-cols-2 sm:inline-flex sm:items-center gap-1 p-1 rounded-xl bg-surface border border-line w-full sm:w-auto"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'summary'}
                      onClick={() => setActiveTab('summary')}
                      className={`inline-flex items-center justify-center space-x-1.5 py-1.5 px-3 sm:px-3.5 rounded-lg text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                        activeTab === 'summary'
                          ? 'bg-elevated text-ink border border-line'
                          : 'text-secondary hover:text-ink border border-transparent'
                      }`}
                    >
                      <Sparkles className={`w-3.5 h-3.5 flex-shrink-0 ${activeTab === 'summary' ? 'text-accent' : ''}`} />
                      <span className="truncate">Summary</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'action_items'}
                      onClick={() => setActiveTab('action_items')}
                      className={`inline-flex items-center justify-center space-x-1.5 py-1.5 px-3 sm:px-3.5 rounded-lg text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                        activeTab === 'action_items'
                          ? 'bg-elevated text-ink border border-line'
                          : 'text-secondary hover:text-ink border border-transparent'
                      }`}
                    >
                      <ListChecks className={`w-3.5 h-3.5 flex-shrink-0 ${activeTab === 'action_items' ? 'text-accent' : ''}`} />
                      <span className="truncate">Action Items</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'transcript'}
                      onClick={() => setActiveTab('transcript')}
                      className={`inline-flex items-center justify-center space-x-1.5 py-1.5 px-3 sm:px-3.5 rounded-lg text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                        activeTab === 'transcript'
                          ? 'bg-elevated text-ink border border-line'
                          : 'text-secondary hover:text-ink border border-transparent'
                      }`}
                    >
                      <FileText className={`w-3.5 h-3.5 flex-shrink-0 ${activeTab === 'transcript' ? 'text-accent' : ''}`} />
                      <span className="truncate">Transcript</span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'insights'}
                      onClick={() => setActiveTab('insights')}
                      className={`inline-flex items-center justify-center space-x-1.5 py-1.5 px-3 sm:px-3.5 rounded-lg text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                        activeTab === 'insights'
                          ? 'bg-elevated text-ink border border-line'
                          : 'text-secondary hover:text-ink border border-transparent'
                      }`}
                    >
                      <Lightbulb className={`w-3.5 h-3.5 flex-shrink-0 ${activeTab === 'insights' ? 'text-accent' : ''}`} />
                      <span className="truncate">Insights</span>
                    </button>
                  </div>

                  {/* Tab 1: Summary */}
                  {activeTab === 'summary' && (
                    activeMeeting?.summary || (activeMeeting?.summaries && Object.keys(activeMeeting.summaries).length > 0) ? (
                      <SummaryCard
                        key={activeMeeting.id}
                        summary={activeMeeting.summary}
                        persistedSummaryType={activeMeeting.summary_type}
                        summaryType={selectedSummaryType}
                        summaries={activeMeeting.summaries || {}}
                        onSelectSummaryType={(type) => {
                          setExportError(null);
                          setSelectedSummaryType(type);
                        }}
                        onGenerateSummary={(type, replaceItems) => handleSummarize(type, replaceItems)}
                        onExportPdf={(type) => handleExport('pdf', type)}
                        onExportDocx={(type) => handleExport('docx', type)}
                        onOpenFollowUpEmail={handleOpenFollowUpEmail}
                        hasEmailDraft={Boolean(emailDraftsByMeeting[activeMeeting.id])}
                        exportingFormat={exportingFormat}
                        exportError={exportError}
                        isSummarizing={isSummarizing}
                        filename={activeMeeting.filename}
                      />
                    ) : (
                      <div className="bg-surface rounded-xl p-8 sm:p-10 border border-line text-center flex flex-col items-center justify-center space-y-4 min-h-[280px]">
                        <div className="max-w-md">
                          <h3 className="text-base font-semibold text-ink">Ready to Synthesize Meeting</h3>
                          <p className="text-xs sm:text-sm text-secondary mt-1 leading-relaxed">
                            Choose a summary perspective and extract key decisions and structured action items.
                          </p>
                        </div>
                        <div className="flex flex-wrap justify-center gap-1.5 pt-1" role="radiogroup" aria-label="Summary style">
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
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors duration-150 ${
                                selectedSummaryType === style.id
                                  ? 'bg-elevated border-accent text-ink'
                                  : 'bg-canvas border-line text-secondary hover:text-ink'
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
                          className="mt-1 px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs sm:text-sm font-semibold transition-colors inline-flex items-center space-x-2 disabled:opacity-50"
                        >
                          {isSummarizing ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Generating Summary...</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-4 h-4" />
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
                      onExportCsv={() => handleExport('csv')}
                      isExportingCsv={exportingFormat === 'csv'}
                      exportError={exportError}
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
                      audioMissing={activeMeeting.has_audio === false && !isMeetingLoading}
                      isLoading={isMeetingLoading}
                      filename={activeMeeting.filename}
                      displayTitle={activeDisplayTitle}
                      seekRequest={transcriptSeekRequest}
                      onSummarize={() => handleSummarize(selectedSummaryType)}
                      isSummarizing={isSummarizing}
                    />
                  )}

                  {/* Tab 4: Insights */}
                  {activeTab === 'insights' && activeMeeting?.transcript && (
                    <MeetingIntelligencePanel
                      key={activeMeeting.id}
                      meetingId={activeMeeting.id}
                      qaTurns={qaSessionsByMeeting[activeMeeting.id] || []}
                      isAsking={isAsking}
                      askError={askError}
                      lastFailedQuestion={lastFailedQuestion}
                      onAskQuestion={handleAskQuestion}
                      onClearQaHistory={handleClearQaHistory}
                      onDismissAskError={() => {
                        setAskError(null);
                        setLastFailedQuestion('');
                      }}
                      intelligence={activeMeeting.intelligence || null}
                      intelligenceCached={intelligenceCachedByMeeting[activeMeeting.id] ?? false}
                      isIntelligenceLoading={isIntelligenceLoading}
                      isIntelligenceRefreshing={isIntelligenceRefreshing}
                      intelligenceError={intelligenceError}
                      onRefreshIntelligence={() =>
                        handleLoadIntelligence(activeMeeting.id, { refresh: true })
                      }
                      onSelectCitation={handleSelectCitation}
                      actionItems={activeMeeting.action_items || []}
                      onAddActionItem={handleCreateActionItem}
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      <FollowUpEmailModal
        isOpen={isEmailModalOpen && Boolean(activeMeeting)}
        meetingTitle={activeDisplayTitle}
        downloadFilename={activeMeeting?.filename}
        summaryType={
          emailDraftsByMeeting[activeMeeting?.id]?.summaryType || selectedSummaryType
        }
        draft={activeMeeting ? emailDraftsByMeeting[activeMeeting.id] : null}
        isGenerating={isGeneratingEmail}
        error={emailError}
        onChangeDraft={handleUpdateEmailDraft}
        onRegenerate={() => handleGenerateFollowUpEmail(selectedSummaryType)}
        onClose={() => setIsEmailModalOpen(false)}
      />
    </div>
  );
}
