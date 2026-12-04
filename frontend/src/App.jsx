import React, { useState, useEffect, useCallback, useRef } from 'react';
import Navbar from './components/Navbar';
import AudioUploader from './components/AudioUploader';
import TranscriptViewer from './components/TranscriptViewer';
import SummaryCard from './components/SummaryCard';
import ActionItemsViewer from './components/ActionItemsViewer';
import MeetingHistory from './components/MeetingHistory';
import FollowUpEmailModal from './components/FollowUpEmailModal';
import AnalyticsDashboard from './components/AnalyticsDashboard';
import AllActionItemsPage from './components/AllActionItemsPage';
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
import { apiDownload, apiRequest, LONG_REQUEST_TIMEOUT_MS, triggerBlobDownload } from './utils/api';

const COLD_START_NOTICE_DELAY_MS = 5000;

export default function App() {
  const [activeMeeting, setActiveMeeting] = useState(null);
  const [meetings, setMeetings] = useState([]);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [step, setStep] = useState(1);
  const [activeTab, setActiveTab] = useState('summary'); // 'summary' | 'action_items' | 'transcript'
  const [activeView, setActiveView] = useState('workspace'); // 'workspace' | 'analytics' | 'action_items'
  const [selectedSummaryType, setSelectedSummaryType] = useState('executive');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPagination, setHistoryPagination] = useState({
    page: 1,
    per_page: 20,
    total: 0,
    pages: 0,
    has_next: false,
    has_prev: false,
  });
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

  const isMountedRef = useRef(true);
  const detailRequestIdRef = useRef(0);
  const globalItemsRequestIdRef = useRef(0);
  const historyAbortRef = useRef(null);
  const detailAbortRef = useRef(null);
  const analyticsAbortRef = useRef(null);
  const globalItemsAbortRef = useRef(null);
  const transcribeInFlightRef = useRef(false);
  const summarizeInFlightRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      historyAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      analyticsAbortRef.current?.abort();
      globalItemsAbortRef.current?.abort();
    };
  }, []);

  // Fetch paginated meeting metadata from backend SQLite
  const fetchMeetings = useCallback(async (pageToLoad = historyPage) => {
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;

    setIsHistoryLoading(true);
    setHistoryError(null);
    try {
      const data = await apiRequest(API_ENDPOINTS.meetingsList({ page: pageToLoad }), {
        signal: controller.signal,
      });
      if (!isMountedRef.current || controller.signal.aborted) return;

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
        setTotalPendingActionItems(
          data.reduce((sum, m) => sum + (m.task_insights?.pending || 0), 0)
        );
      } else {
        const items = Array.isArray(data?.items) ? data.items : [];
        setMeetings(items);
        setHistoryPagination({
          page: data?.page ?? pageToLoad,
          per_page: data?.per_page ?? 20,
          total: data?.total ?? items.length,
          pages: data?.pages ?? (items.length > 0 ? 1 : 0),
          has_next: Boolean(data?.has_next),
          has_prev: Boolean(data?.has_prev),
        });
        setTotalPendingActionItems(
          typeof data?.total_pending_action_items === 'number'
            ? data.total_pending_action_items
            : items.reduce((sum, m) => sum + (m.task_insights?.pending || 0), 0)
        );
      }
    } catch (err) {
      if (!isMountedRef.current || err?.isAborted) return;
      const msg = err.message || 'Failed to load meeting history.';
      setHistoryError(msg);
      setErrorMessage(msg);
    } finally {
      if (isMountedRef.current && historyAbortRef.current === controller) {
        setIsHistoryLoading(false);
      }
    }
  }, [historyPage]);

  useEffect(() => {
    fetchMeetings(historyPage);
  }, [historyPage, fetchMeetings]);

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
    setHistoryPage(1);
    setMeetings((prev) => [newMeeting, ...prev.filter((m) => m.id !== newMeeting.id)]);
    setHistoryPagination((prev) => ({ ...prev, total: (prev.total || 0) + 1 }));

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
    if (activeMeeting?.id === id) {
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
    const controller = new AbortController();
    detailAbortRef.current = controller;

    const reqId = ++detailRequestIdRef.current;
    const hasSummary = meeting.has_summary ?? Boolean(meeting.summary);
    setActiveView('workspace');
    setActiveMeeting(meeting);
    setSelectedSummaryType(meeting.summary_type || 'executive');
    setErrorMessage(null);
    setExportError(null);
    setEmailError(null);
    setIsEmailModalOpen(false);
    setShowSummarySuccess(false);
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

  const handleReset = () => {
    detailAbortRef.current?.abort();
    detailRequestIdRef.current += 1;
    setIsMeetingLoading(false);
    setActiveView('workspace');
    setActiveMeeting(null);
    setSelectedSummaryType('executive');
    setErrorMessage(null);
    setExportError(null);
    setEmailError(null);
    setIsEmailModalOpen(false);
    setStep(1);
    setActiveTab('summary');
    setShowSummarySuccess(false);
  };

  const handleChangeGlobalFilters = (nextFilters) => {
    setGlobalFilters(nextFilters);
    setGlobalPage(1);
  };

  const handleResetGlobalFilters = () => {
    setGlobalFilters({ status: 'all', priority: 'all', assignee: 'all', deadline: 'all', q: '' });
    setGlobalPage(1);
  };

  const pendingActionItemsCount = totalPendingActionItems;

  return (
    <div className="min-h-screen bg-obsidian-950 text-slate-100 flex flex-col font-sans selection:bg-indigo-500/30 selection:text-indigo-200">
      <Navbar
        onReset={handleReset}
        activeView={activeView}
        onNavigateView={setActiveView}
        pendingActionItemsCount={pendingActionItemsCount}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {showColdStartNotice && (
          <div
            role="status"
            className="mb-5 p-3.5 rounded-2xl bg-indigo-950/50 border border-indigo-500/35 text-indigo-200 text-xs flex items-center space-x-2.5 animate-fade-in"
          >
            <Loader2 className="w-4 h-4 text-indigo-300 animate-spin flex-shrink-0" />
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
          <>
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

            {/* Loading selected historical meeting details */}
            {activeMeeting && !activeMeeting.transcript && !isTranscribing && isMeetingLoading && (
              <div className="glass-panel rounded-3xl p-8 sm:p-14 border border-obsidian-700 text-center flex flex-col items-center justify-center space-y-3 shadow-md">
                <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
                <div>
                  <h3 className="text-base font-bold text-white">Loading Meeting Details</h3>
                  <p className="text-xs text-slate-400 mt-1">{activeMeeting.filename || 'Fetching transcript & summary...'}</p>
                </div>
              </div>
            )}

            {/* Uploaded / Failed Transcription Recovery Screen */}
            {activeMeeting && !activeMeeting.transcript && !isTranscribing && !isMeetingLoading && (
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
                {/* Meeting-Level Task Insights Bar */}
                {activeMeeting?.task_insights && (activeMeeting.task_insights.total > 0 || activeMeeting.summary) && (
                  <div
                    aria-label="Meeting task insights"
                    className="glass-panel rounded-2xl px-4 py-3 border border-obsidian-700/90 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                      <span className="font-semibold text-slate-200 truncate max-w-[200px]">
                        {activeMeeting.filename}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-obsidian-850 border border-obsidian-700 text-slate-300">
                        Total: <strong className="text-white">{activeMeeting.task_insights.total}</strong>
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                        Done: <strong>{activeMeeting.task_insights.completed}</strong>
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-300">
                        Pending: <strong>{activeMeeting.task_insights.pending}</strong>
                      </span>
                      {activeMeeting.task_insights.overdue > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 font-semibold">
                          Overdue: {activeMeeting.task_insights.overdue}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center space-x-2">
                      <div className="w-20 h-1.5 rounded-full bg-obsidian-800 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-indigo-500 to-coral-400 rounded-full transition-all duration-300"
                          style={{ width: `${activeMeeting.task_insights.completion_percentage}%` }}
                        />
                      </div>
                      <span className="font-semibold text-indigo-300">
                        {activeMeeting.task_insights.completion_percentage}%
                      </span>
                    </div>
                  </div>
                )}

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
              onRefresh={() => fetchMeetings(historyPage)}
              isLoading={isHistoryLoading}
              error={historyError}
              pagination={historyPagination}
              onPageChange={(nextPage) => setHistoryPage(nextPage)}
            />
          </div>
        </div>
          </>
        )}
      </main>

      <FollowUpEmailModal
        isOpen={isEmailModalOpen && Boolean(activeMeeting)}
        meetingTitle={activeMeeting?.filename}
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
