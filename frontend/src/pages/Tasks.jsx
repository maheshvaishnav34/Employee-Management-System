import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { api } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import {
  ClipboardList, Plus, CheckCircle2, Clock, AlertTriangle,
  ChevronUp, ChevronDown, Minus, X, AlertCircle, Calendar,
  User, Circle, Edit, Trash2, Play, Pause, Send, ShieldAlert,
  MessageSquare, History, Search, RotateCcw, Building2, Check,
  ChevronLeft, ChevronRight,
} from 'lucide-react';
import { SkeletonBlock } from '../components/Skeleton';

const PRIORITY_COLORS = {
  Low: { color: '#2ebd7f', bg: 'rgba(46,189,127,0.12)' },
  Medium: { color: '#ffb119', bg: 'rgba(255,177,25,0.12)' },
  High: { color: '#ff5b5b', bg: 'rgba(255,91,91,0.12)' },
  Critical: { color: '#d946ef', bg: 'rgba(217,70,239,0.12)' },
};

const PRIORITY_RANK = { Critical: 4, High: 3, Medium: 2, Low: 1 };

const STATUS_META = {
  Assigned: { label: 'Assigned', color: '#64748b', bg: 'rgba(100,116,139,0.14)', icon: Clock },
  Pending: { label: 'Assigned', color: '#64748b', bg: 'rgba(100,116,139,0.14)', icon: Clock },
  'In Progress': { label: 'In Progress', color: '#2563eb', bg: 'rgba(37,99,235,0.12)', icon: Circle },
  'On Hold': { label: 'On Hold', color: '#f59e0b', bg: 'rgba(245,158,11,0.14)', icon: Pause },
  Blocked: { label: 'Blocked', color: '#ef4444', bg: 'rgba(239,68,68,0.14)', icon: ShieldAlert },
  'Ready for Review': { label: 'Ready for Review', color: '#8b5cf6', bg: 'rgba(139,92,246,0.14)', icon: Send },
  Completed: { label: 'Completed', color: '#10b981', bg: 'rgba(16,185,129,0.14)', icon: CheckCircle2 },
  Cancelled: { label: 'Cancelled', color: '#ef4444', bg: 'rgba(239,68,68,0.12)', icon: X },
};

const LIFECYCLE_TABS = [
  'All',
  'Assigned',
  'In Progress',
  'On Hold',
  'Blocked',
  'Ready for Review',
  'Completed',
];

const PAGE_SIZE = 8;

const normalizeStatus = (status) => (status === 'Pending' ? 'Assigned' : status || 'Assigned');

const isTaskOverdue = (task) => {
  if (!task?.dueDate || normalizeStatus(task.status) === 'Completed' || task.status === 'Cancelled') return false;
  const due = new Date(task.dueDate);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  return due < startOfToday;
};

const PriorityIcon = ({ priority }) => {
  if (priority === 'Critical') return <ChevronUp size={14} color="#d946ef" />;
  if (priority === 'High') return <ChevronUp size={14} color="#ff5b5b" />;
  if (priority === 'Medium') return <Minus size={14} color="#ffb119" />;
  return <ChevronDown size={14} color="#2ebd7f" />;
};

let cachedTasksList = null;
let cachedTasksEmployees = null;

const Tasks = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tasks, setTasks] = useState(() => {
    if (cachedTasksList) return cachedTasksList;
    try {
      const s = sessionStorage.getItem(`ems_cached_tasks_${user?.role}`);
      return s ? JSON.parse(s) : [];
    } catch {
      return [];
    }
  });
  const [employees, setEmployees] = useState(() => {
    if (cachedTasksEmployees) return cachedTasksEmployees;
    try {
      const s = sessionStorage.getItem('ems_cached_tasks_emps');
      return s ? JSON.parse(s) : [];
    } catch {
      return [];
    }
  });
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(() => {
    if (cachedTasksList) return false;
    try {
      return !sessionStorage.getItem(`ems_cached_tasks_${user?.role}`);
    } catch {
      return true;
    }
  });
  const [error, setError] = useState('');
  const [bannerMsg, setBannerMsg] = useState('');

  // Filters, Sorting & Pagination
  const [filterStatus, setFilterStatus] = useState('All');
  const [filterPriority, setFilterPriority] = useState('');
  const [filterEmployee, setFilterEmployee] = useState('');
  const [filterDepartment, setFilterDepartment] = useState('');
  const [filterDueDate, setFilterDueDate] = useState('');
  const [sortBy, setSortBy] = useState('dueDate');
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  // Create/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    assignedTo: '',
    department: '',
    reportingManager: '',
    startDate: '',
    dueDate: '',
    priority: 'Medium',
  });
  const [isEditMode, setIsEditMode] = useState(false);
  const [editTaskId, setEditTaskId] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Detail & Lifecycle Modal
  const [detailTask, setDetailTask] = useState(null);
  const [taskScope, setTaskScope] = useState('all');
  const [viewMode, setViewMode] = useState(() => {
    try {
      return localStorage.getItem('ems_tasks_view_mode') || 'list';
    } catch {
      return 'list';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('ems_tasks_view_mode', viewMode);
    } catch {}
  }, [viewMode]);
  const [detailError, setDetailError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [progressDraft, setProgressDraft] = useState(0);
  const [blockerInputOpen, setBlockerInputOpen] = useState(false);
  const [blockerReasonText, setBlockerReasonText] = useState('');
  const [changesInputOpen, setChangesInputOpen] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [adjustedProgress, setAdjustedProgress] = useState(75);
  const [resolveNote, setResolveNote] = useState('');
  const [commentText, setCommentText] = useState('');

  const isHRPlus = ['admin', 'hr', 'manager'].includes(user?.role);

  const syncTaskInState = (updatedTask) => {
    if (!updatedTask?._id) return;
    setTasks((prev) => prev.map((t) => (t._id === updatedTask._id ? updatedTask : t)));
    setDetailTask((prev) => (prev && prev._id === updatedTask._id ? updatedTask : prev));
  };

  const fetchTasks = async (forceSpinner = false, scopeOverride = taskScope) => {
    try {
      if (forceSpinner || !tasks.length) setLoading(true);
      const qs = isHRPlus && scopeOverride === 'my' ? '?scope=my' : '';
      const res = await api.get(`/tasks${qs}`);
      if (res.success) {
        const unique = [];
        const seen = new Set();
        (res.tasks || []).forEach((t) => {
          if (t && t._id && !seen.has(t._id.toString())) {
            seen.add(t._id.toString());
            unique.push(t);
          }
        });
        setTasks(unique);
        cachedTasksList = unique;
        try {
          sessionStorage.setItem(`ems_cached_tasks_${user?.role}`, JSON.stringify(unique));
        } catch {}
        if (detailTask) {
          const freshDetail = unique.find((t) => t._id === detailTask._id);
          if (freshDetail) setDetailTask(freshDetail);
        }
      }
    } catch (e) {
      if (!tasks.length) setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const fetchMetaLists = async () => {
    if (!isHRPlus) return;
    try {
      const [empRes, deptRes] = await Promise.all([
        api.get('/employees?limit=500'),
        api.get('/departments'),
      ]);
      if (empRes.success) {
        setEmployees(empRes.employees || []);
        cachedTasksEmployees = empRes.employees || [];
        try {
          sessionStorage.setItem('ems_cached_tasks_emps', JSON.stringify(empRes.employees || []));
        } catch {}
      }
      if (deptRes.success) {
        setDepartments(deptRes.departments || deptRes.data || []);
      }
    } catch {}
  };

  useEffect(() => {
    fetchTasks();
    fetchMetaLists();
  }, []);

  // Auto-open Task Detail modal when navigated with ?taskId=<id> (e.g. from Notifications)
  useEffect(() => {
    const taskIdParam = searchParams.get('taskId');
    if (taskIdParam && tasks.length > 0) {
      const target = tasks.find((t) => t._id === taskIdParam);
      if (target) {
        openDetailModal(target);
        searchParams.delete('taskId');
        setSearchParams(searchParams, { replace: true });
      }
    }
  }, [searchParams, tasks]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterStatus, filterPriority, filterEmployee, filterDepartment, filterDueDate, sortBy, searchTerm]);

  useEffect(() => {
    if (!bannerMsg) return undefined;
    const t = setTimeout(() => setBannerMsg(''), 5000);
    return () => clearTimeout(t);
  }, [bannerMsg]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (modalOpen && !submitting) setModalOpen(false);
        if (detailTask && !actionBusy) setDetailTask(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalOpen, submitting, detailTask, actionBusy]);

  const openDetailModal = (task) => {
    setDetailTask(task);
    setDetailError('');
    setProgressDraft(Math.min(90, task.progress || 0));
    setBlockerInputOpen(false);
    setBlockerReasonText('');
    setChangesInputOpen(false);
    setFeedbackText('');
    setAdjustedProgress(Math.min(85, task.progress || 75));
    setResolveNote('');
    setCommentText('');
  };

  const handleLifecycleAction = async (taskId, action, payload = {}) => {
    if (actionBusy) return;
    try {
      setActionBusy(true);
      setDetailError('');
      const res = await api.post(`/tasks/${taskId}/action`, { action, ...payload });
      if (res.success && res.task) {
        syncTaskInState(res.task);
        setProgressDraft(Math.min(90, res.task.progress || 0));
        setBlockerInputOpen(false);
        setBlockerReasonText('');
        setChangesInputOpen(false);
        setFeedbackText('');
        setResolveNote('');
        setBannerMsg(res.message || 'Task updated');
      }
    } catch (e) {
      if (detailTask) setDetailError(e.message || 'Action failed');
      else setError(e.message || 'Action failed');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddComment = async (e) => {
    e.preventDefault();
    if (!detailTask || actionBusy) return;
    if (!commentText.trim()) {
      setDetailError('Please enter a comment before posting.');
      return;
    }
    try {
      setActionBusy(true);
      setDetailError('');
      const res = await api.post(`/tasks/${detailTask._id}/comments`, { text: commentText.trim() });
      if (res.success && res.task) {
        syncTaskInState(res.task);
        setCommentText('');
      }
    } catch (e2) {
      setDetailError(e2.message || 'Failed to add comment');
    } finally {
      setActionBusy(false);
    }
  };

  const handleOpenAdd = () => {
    setIsEditMode(false);
    setEditTaskId(null);
    setFormError('');
    setFormData({
      title: '',
      description: '',
      assignedTo: '',
      department: '',
      reportingManager: '',
      startDate: new Date().toISOString().split('T')[0],
      dueDate: '',
      priority: 'Medium',
    });
    setModalOpen(true);
  };

  const handleOpenEdit = (task) => {
    setIsEditMode(true);
    setEditTaskId(task._id);
    setFormError('');
    setFormData({
      title: task.title,
      description: task.description || '',
      assignedTo: task.assignedTo?._id || task.assignedTo || '',
      department: task.department?._id || task.assignedTo?.department?._id || '',
      reportingManager: task.reportingManager?._id || '',
      startDate: task.startDate ? new Date(task.startDate).toISOString().split('T')[0] : '',
      dueDate: task.dueDate ? new Date(task.dueDate).toISOString().split('T')[0] : '',
      priority: task.priority || 'Medium',
    });
    setModalOpen(true);
  };

  const handleDeleteTask = async (id) => {
    if (!window.confirm('Are you sure you want to delete this task?')) return;
    try {
      const res = await api.delete(`/tasks/${id}`);
      if (res.success) {
        if (detailTask?._id === id) setDetailTask(null);
        fetchTasks();
      }
    } catch (e) {
      setError(e.message || 'Failed to delete task');
    }
  };

  const handleCreateTask = async (e) => {
    e.preventDefault();
    if (submitting) return;
    if (!formData.title?.trim() || !formData.assignedTo) {
      setFormError('Title and employee are required');
      return;
    }
    try {
      setSubmitting(true);
      setFormError('');
      const payload = { ...formData, title: formData.title.trim() };
      if (!payload.department) delete payload.department;
      if (!payload.reportingManager) delete payload.reportingManager;

      const res = isEditMode
        ? await api.put(`/tasks/${editTaskId}`, payload)
        : await api.post('/tasks', payload);

      if (res.success) {
        setModalOpen(false);
        setIsEditMode(false);
        setEditTaskId(null);
        setBannerMsg(isEditMode ? 'Task updated successfully!' : 'Task assigned successfully!');
        fetchTasks(true);
      } else {
        setFormError(res.message || 'Failed to save task');
      }
    } catch (e) {
      setFormError(e.message || 'Failed to save task');
    } finally {
      setSubmitting(false);
    }
  };

  const counts = useMemo(() => {
    const map = { All: tasks.length, overdue: 0 };
    for (const tab of LIFECYCLE_TABS.slice(1)) {
      map[tab] = tasks.filter((t) => normalizeStatus(t.status) === tab).length;
    }
    map.overdue = tasks.filter(isTaskOverdue).length;
    return map;
  }, [tasks]);

  const pendingReviews = useMemo(
    () => tasks.filter((t) => normalizeStatus(t.status) === 'Ready for Review'),
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    const list = tasks.filter((t) => {
      const st = normalizeStatus(t.status);
      if (filterStatus !== 'All' && st !== filterStatus) return false;
      if (filterPriority && t.priority !== filterPriority) return false;
      if (filterEmployee && String(t.assignedTo?._id || t.assignedTo) !== filterEmployee) return false;
      const deptId = String(t.department?._id || t.assignedTo?.department?._id || '');
      if (filterDepartment && deptId !== filterDepartment) return false;

      if (filterDueDate === 'overdue' && !isTaskOverdue(t)) return false;
      if (filterDueDate === 'today') {
        if (!t.dueDate) return false;
        const d = new Date(t.dueDate);
        if (d < startOfToday || d > endOfToday) return false;
      }
      if (filterDueDate === 'upcoming') {
        if (!t.dueDate || new Date(t.dueDate) <= endOfToday) return false;
      }

      if (q) {
        const empName = `${t.assignedTo?.firstName || ''} ${t.assignedTo?.lastName || ''}`.toLowerCase();
        const hay = `${t.taskCode || ''} ${t.title || ''} ${t.description || ''} ${empName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'priority') {
        return (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0);
      }
      if (sortBy === 'progress') {
        return (b.progress || 0) - (a.progress || 0);
      }
      if (sortBy === 'newest') {
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      }
      // dueDate ascending (missing due dates last)
      const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      return da - db;
    });
  }, [tasks, filterStatus, filterPriority, filterEmployee, filterDepartment, filterDueDate, sortBy, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredTasks.length / PAGE_SIZE));
  const paginatedTasks = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredTasks.slice(start, start + PAGE_SIZE);
  }, [filteredTasks, currentPage]);

  const resetAllFilters = () => {
    setFilterStatus('All');
    setFilterPriority('');
    setFilterEmployee('');
    setFilterDepartment('');
    setFilterDueDate('');
    setSortBy('dueDate');
    setSearchTerm('');
  };

  return (
    <div className="page-container page-enter">
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.75rem', flexWrap: 'wrap' }}>
        <div style={{
          width: '48px', height: '48px', borderRadius: '14px',
          background: 'linear-gradient(135deg, #6777ef 0%, #a78bfa 100%)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 4px 15px rgba(103,119,239,0.3)',
        }}>
          <ClipboardList size={22} color="white" />
        </div>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Task Management</h1>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0 }}>
            {isHRPlus
              ? 'Manager Dashboard: assign tasks, resolve blockers, and review submissions before completion'
              : 'Employee Dashboard: track assigned tasks (0–90%), report blockers, and submit for manager review'}
          </p>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
          {isHRPlus && (
            <div style={{
              display: 'inline-flex',
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              padding: '0.2rem',
              gap: '0.2rem',
            }}>
              {[
                { id: 'all', label: 'Team / All' },
                { id: 'my', label: 'My Tasks' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setTaskScope(opt.id);
                    fetchTasks(true, opt.id);
                  }}
                  style={{
                    padding: '0.38rem 0.75rem',
                    borderRadius: '7px',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    background: taskScope === opt.id ? 'var(--primary-accent)' : 'transparent',
                    color: taskScope === opt.id ? '#fff' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          <div style={{
            display: 'inline-flex',
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-color)',
            borderRadius: '10px',
            padding: '0.2rem',
            gap: '0.2rem',
          }}>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              style={{
                padding: '0.38rem 0.75rem',
                borderRadius: '7px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.78rem',
                fontWeight: 700,
                background: viewMode === 'list' ? 'var(--primary-accent)' : 'transparent',
                color: viewMode === 'list' ? '#fff' : 'var(--text-secondary)',
              }}
            >
              List View
            </button>
            <button
              type="button"
              onClick={() => setViewMode('board')}
              style={{
                padding: '0.38rem 0.75rem',
                borderRadius: '7px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.78rem',
                fontWeight: 700,
                background: viewMode === 'board' ? 'var(--primary-accent)' : 'transparent',
                color: viewMode === 'board' ? '#fff' : 'var(--text-secondary)',
              }}
            >
              Board View
            </button>
          </div>
          {isHRPlus && (
            <button onClick={handleOpenAdd} className="btn btn-primary">
              <Plus size={18} /> Assign Task
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <AlertCircle size={16} /> <span>{error}</span>
          <button type="button" onClick={() => setError('')} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {bannerMsg && (
        <div
          style={{
            marginBottom: '1rem',
            padding: '0.75rem 1rem',
            borderRadius: '10px',
            background: 'rgba(16,185,129,0.12)',
            border: '1px solid rgba(16,185,129,0.3)',
            color: '#10b981',
            fontWeight: 600,
            fontSize: '0.85rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <CheckCircle2 size={16} /> <span>{bannerMsg}</span>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: '0.8rem', marginBottom: '1.25rem' }}>
        {[
          { label: isHRPlus ? 'Total Tasks' : 'My Total Tasks', value: counts.All, color: 'var(--primary-accent)', active: filterStatus === 'All' && !filterDueDate, onClick: () => { setFilterStatus('All'); setFilterDueDate(''); } },
          { label: 'Assigned', value: counts.Assigned || 0, color: '#64748b', active: filterStatus === 'Assigned' && !filterDueDate, onClick: () => { setFilterStatus('Assigned'); setFilterDueDate(''); } },
          { label: 'In Progress', value: counts['In Progress'] || 0, color: '#2563eb', active: filterStatus === 'In Progress' && !filterDueDate, onClick: () => { setFilterStatus('In Progress'); setFilterDueDate(''); } },
          { label: 'On Hold', value: counts['On Hold'] || 0, color: '#f59e0b', active: filterStatus === 'On Hold' && !filterDueDate, onClick: () => { setFilterStatus('On Hold'); setFilterDueDate(''); } },
          { label: 'Blocked', value: counts.Blocked || 0, color: '#ef4444', active: filterStatus === 'Blocked' && !filterDueDate, onClick: () => { setFilterStatus('Blocked'); setFilterDueDate(''); } },
          { label: 'Ready for Review', value: counts['Ready for Review'] || 0, color: '#8b5cf6', active: filterStatus === 'Ready for Review' && !filterDueDate, onClick: () => { setFilterStatus('Ready for Review'); setFilterDueDate(''); } },
          { label: 'Completed', value: counts.Completed || 0, color: '#10b981', active: filterStatus === 'Completed' && !filterDueDate, onClick: () => { setFilterStatus('Completed'); setFilterDueDate(''); } },
          { label: 'Overdue', value: counts.overdue || 0, color: '#dc2626', active: filterDueDate === 'overdue', onClick: () => { setFilterStatus('All'); setFilterDueDate('overdue'); } },
        ].map((s) => (
          <div
            key={s.label}
            className="card"
            onClick={s.onClick}
            style={{
              textAlign: 'center',
              padding: '0.95rem 0.65rem',
              cursor: 'pointer',
              border: s.active ? `2px solid ${s.color}` : undefined,
              boxShadow: s.active ? `0 0 0 3px ${s.color}20` : undefined,
            }}
          >
            <div style={{ fontSize: '1.55rem', fontWeight: 800, color: s.color }}>{s.value}</div>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', fontWeight: 600, marginTop: '0.2rem' }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Dedicated Pending Reviews Section for Managers */}
      {isHRPlus && pendingReviews.length > 0 && (
        <div
          className="card"
          style={{
            padding: '1rem 1.25rem',
            marginBottom: '1.25rem',
            borderLeft: '4px solid #8b5cf6',
            background: 'rgba(139, 92, 246, 0.05)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 800, fontSize: '0.92rem', color: '#8b5cf6' }}>
              <Send size={16} />
              <span>Pending Manager Reviews ({pendingReviews.length})</span>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ fontSize: '0.74rem', padding: '0.3rem 0.7rem' }}
              onClick={() => setFilterStatus('Ready for Review')}
            >
              Filter Ready for Review
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.65rem' }}>
            {pendingReviews.slice(0, 4).map((rt) => (
              <div
                key={rt._id}
                style={{
                  padding: '0.75rem 0.9rem',
                  borderRadius: '10px',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#8b5cf6' }}>{rt.taskCode || 'TASK'} · {rt.progress}%</div>
                  <div style={{ fontSize: '0.84rem', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{rt.title}</div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                    {rt.assignedTo?.firstName} {rt.assignedTo?.lastName}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ fontSize: '0.74rem', padding: '0.35rem 0.7rem', background: '#8b5cf6', borderColor: '#8b5cf6', flexShrink: 0 }}
                  onClick={() => openDetailModal(rt)}
                >
                  Review
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Status Tabs & Search / Multi-Filters */}
      <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          {LIFECYCLE_TABS.map((tab) => {
            const active = filterStatus === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterStatus(tab)}
                style={{
                  padding: '0.38rem 0.8rem',
                  borderRadius: '999px',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  border: active ? '1px solid var(--primary-accent)' : '1px solid var(--border-color)',
                  background: active ? 'rgba(37,99,235,0.12)' : 'var(--bg-primary)',
                  color: active ? 'var(--primary-accent)' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                }}
              >
                <span>{tab}</span>
                <span style={{ fontSize: '0.7rem', opacity: 0.85 }}>({counts[tab] || 0})</span>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 200px', minWidth: '180px' }}>
            <Search size={15} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
            <input
              type="text"
              className="form-control"
              placeholder="Search TASK ID, title, or employee..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              style={{ paddingLeft: '2.2rem' }}
            />
          </div>
          <select className="form-control" value={filterPriority} onChange={(e) => setFilterPriority(e.target.value)} style={{ width: '145px' }}>
            <option value="">All Priorities</option>
            {['Low', 'Medium', 'High', 'Critical'].map((p) => <option key={p}>{p}</option>)}
          </select>
          {isHRPlus && (
            <>
              <select className="form-control" value={filterEmployee} onChange={(e) => setFilterEmployee(e.target.value)} style={{ width: '165px' }}>
                <option value="">All Employees</option>
                {employees.map((e) => (
                  <option key={e._id} value={e._id}>{e.firstName} {e.lastName}</option>
                ))}
              </select>
              <select className="form-control" value={filterDepartment} onChange={(e) => setFilterDepartment(e.target.value)} style={{ width: '160px' }}>
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d._id} value={d._id}>{d.name}</option>
                ))}
              </select>
            </>
          )}
          <select className="form-control" value={filterDueDate} onChange={(e) => setFilterDueDate(e.target.value)} style={{ width: '145px' }}>
            <option value="">All Due Dates</option>
            <option value="overdue">Overdue</option>
            <option value="today">Due Today</option>
            <option value="upcoming">Upcoming</option>
          </select>
          <select className="form-control" value={sortBy} onChange={(e) => setSortBy(e.target.value)} style={{ width: '150px' }}>
            <option value="dueDate">Sort: Due Date</option>
            <option value="priority">Sort: Priority</option>
            <option value="progress">Sort: Progress</option>
            <option value="newest">Sort: Newest</option>
          </select>
          {(filterStatus !== 'All' || filterPriority || filterEmployee || filterDepartment || filterDueDate || searchTerm) && (
            <button className="btn btn-secondary" onClick={resetAllFilters}>
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Task List */}
      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card" style={{ padding: '1.25rem 1.5rem', display: 'flex', alignItems: 'flex-start', gap: '1rem' }}>
              <SkeletonBlock width="40px" height="40px" borderRadius="12px" />
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <SkeletonBlock height="16px" width="60%" />
                <SkeletonBlock height="11px" width="80%" />
                <SkeletonBlock height="6px" />
              </div>
              <SkeletonBlock width="70px" height="28px" borderRadius="8px" />
            </div>
          ))}
        </div>
      ) : paginatedTasks.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '3rem' }}>
          <ClipboardList size={48} style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }} />
          <p style={{ color: 'var(--text-secondary)', margin: 0 }}>No tasks match the selected filters</p>
        </div>
      ) : viewMode === 'board' ? (
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: '0.9rem',
          alignItems: 'start',
        }}>
          {LIFECYCLE_TABS.slice(1).map((colStatus) => {
            const colTasks = filteredTasks.filter((t) => normalizeStatus(t.status) === colStatus);
            const colMeta = STATUS_META[colStatus] || STATUS_META.Assigned;
            return (
              <div
                key={colStatus}
                className="card"
                style={{
                  padding: '0.85rem',
                  background: 'var(--bg-secondary)',
                  borderTop: `3px solid ${colMeta.color}`,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                  <span style={{ fontSize: '0.82rem', fontWeight: 800, color: colMeta.color }}>{colStatus}</span>
                  <span style={{
                    fontSize: '0.72rem', fontWeight: 700, padding: '0.12rem 0.5rem',
                    borderRadius: '999px', background: colMeta.bg, color: colMeta.color,
                  }}>
                    {colTasks.length}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                  {colTasks.length === 0 ? (
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textAlign: 'center', padding: '1rem 0.5rem' }}>
                      No tasks
                    </div>
                  ) : (
                    colTasks.map((task) => {
                      const pColor = PRIORITY_COLORS[task.priority] || PRIORITY_COLORS.Medium;
                      const overdue = isTaskOverdue(task);
                      return (
                        <div
                          key={task._id}
                          onClick={() => openDetailModal(task)}
                          style={{
                            padding: '0.75rem',
                            borderRadius: '10px',
                            background: 'var(--bg-card)',
                            border: '1px solid var(--border-color)',
                            borderLeft: `3px solid ${pColor.color}`,
                            cursor: 'pointer',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', marginBottom: '0.3rem' }}>
                            <span style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
                              {task.taskCode || 'TASK'}
                            </span>
                            <span style={{ fontSize: '0.65rem', fontWeight: 700, color: pColor.color }}>
                              {task.priority}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.84rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                            {task.title}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: '0.45rem' }}>
                            {task.assignedTo?.firstName ? `${task.assignedTo.firstName} ${task.assignedTo.lastName || ''}`.trim() : 'Unassigned'}
                            {task.dueDate && (
                              <span style={{ color: overdue ? '#ef4444' : undefined }}>
                                {' · '}Due {new Date(task.dueDate).toLocaleDateString('en-IN')}
                              </span>
                            )}
                          </div>
                          <div style={{ height: '5px', borderRadius: '999px', background: 'var(--border-color)', overflow: 'hidden' }}>
                            <div style={{
                              width: `${Math.min(100, Math.max(0, task.progress || 0))}%`,
                              height: '100%',
                              background: colMeta.color,
                            }} />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          {paginatedTasks.map((task) => {
            const pColor = PRIORITY_COLORS[task.priority] || PRIORITY_COLORS.Medium;
            const normStatus = normalizeStatus(task.status);
            const sMeta = STATUS_META[normStatus] || STATUS_META.Assigned;
            const overdue = isTaskOverdue(task);
            const deptName = task.department?.name || task.assignedTo?.department?.name;
            const mgrName = task.reportingManager?.firstName
              ? `${task.reportingManager.firstName} ${task.reportingManager.lastName || ''}`.trim()
              : (task.assignedBy?.username || 'System');

            return (
              <div
                key={task._id}
                className="card"
                style={{
                  padding: '1.2rem 1.4rem',
                  borderLeft: `3.5px solid ${pColor.color}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '1rem',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.45rem', flexWrap: 'wrap' }}>
                    {task.taskCode && (
                      <span style={{
                        padding: '0.15rem 0.55rem',
                        borderRadius: '6px',
                        fontSize: '0.7rem',
                        fontWeight: 800,
                        background: 'var(--bg-primary)',
                        border: '1px solid var(--border-color)',
                        color: 'var(--text-secondary)',
                      }}>
                        {task.taskCode}
                      </span>
                    )}
                    <h3
                      onClick={() => openDetailModal(task)}
                      style={{ fontSize: '1.02rem', fontWeight: 700, margin: 0, cursor: 'pointer' }}
                    >
                      {task.title}
                    </h3>
                    <span style={{
                      padding: '0.15rem 0.6rem', borderRadius: '99px', fontSize: '0.7rem', fontWeight: 700,
                      background: pColor.bg, color: pColor.color, display: 'inline-flex', alignItems: 'center', gap: '3px',
                    }}>
                      <PriorityIcon priority={task.priority} /> {task.priority}
                    </span>
                    <span style={{
                      padding: '0.15rem 0.65rem', borderRadius: '99px', fontSize: '0.72rem', fontWeight: 700,
                      background: sMeta.bg, color: sMeta.color,
                    }}>
                      {sMeta.label}
                    </span>
                    {overdue && (
                      <span style={{ padding: '0.15rem 0.6rem', borderRadius: '99px', fontSize: '0.7rem', fontWeight: 700, background: 'rgba(239,68,68,0.12)', color: '#ef4444' }}>
                        ⚠ Overdue
                      </span>
                    )}
                  </div>

                  {task.description && (
                    <p style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', margin: '0 0 0.65rem', lineHeight: 1.5 }}>
                      {task.description}
                    </p>
                  )}

                  {normStatus === 'Blocked' && task.blockerReason && (
                    <div style={{
                      marginBottom: '0.65rem',
                      padding: '0.5rem 0.75rem',
                      borderRadius: '8px',
                      background: 'rgba(239,68,68,0.09)',
                      border: '1px solid rgba(239,68,68,0.24)',
                      color: '#ef4444',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.45rem',
                    }}>
                      <ShieldAlert size={14} style={{ flexShrink: 0 }} />
                      <span>Blocker: {task.blockerReason}</span>
                    </div>
                  )}

                  {normStatus === 'In Progress' && task.reviewFeedback && (
                    <div style={{
                      marginBottom: '0.65rem',
                      padding: '0.5rem 0.75rem',
                      borderRadius: '8px',
                      background: 'rgba(245,158,11,0.1)',
                      border: '1px solid rgba(245,158,11,0.28)',
                      color: '#d97706',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                    }}>
                      Manager Feedback: {task.reviewFeedback}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '1rem', fontSize: '0.77rem', color: 'var(--text-secondary)', flexWrap: 'wrap' }}>
                    <span>
                      <User size={12} style={{ verticalAlign: 'middle' }} />{' '}
                      {task.assignedTo?.firstName ? `${task.assignedTo.firstName} ${task.assignedTo.lastName || ''}`.trim() : 'Unassigned'}
                    </span>
                    {deptName && (
                      <span>
                        <Building2 size={12} style={{ verticalAlign: 'middle' }} /> {deptName}
                      </span>
                    )}
                    {task.dueDate && (
                      <span style={{ color: overdue ? '#ef4444' : undefined }}>
                        <Calendar size={12} style={{ verticalAlign: 'middle' }} /> Due: {new Date(task.dueDate).toLocaleDateString('en-IN')}
                      </span>
                    )}
                    <span>Manager: {mgrName}</span>
                    <span>
                      <MessageSquare size={12} style={{ verticalAlign: 'middle' }} /> {(task.comments || []).length}
                    </span>
                  </div>

                  {/* Progress Bar */}
                  <div style={{ marginTop: '0.75rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                      <span>{normStatus === 'Completed' ? 'Manager Approved Completion' : 'Work Progress (0–90% before review)'}</span>
                      <strong style={{ color: normStatus === 'Completed' ? '#10b981' : 'var(--text-primary)' }}>{task.progress || 0}%</strong>
                    </div>
                    <div style={{ height: '7px', background: 'var(--border-color)', borderRadius: '99px', overflow: 'hidden' }}>
                      <div style={{
                        height: '100%',
                        width: `${task.progress || 0}%`,
                        background: normStatus === 'Completed' ? '#10b981' : normStatus === 'Blocked' ? '#ef4444' : normStatus === 'On Hold' ? '#f59e0b' : 'var(--primary-accent)',
                        borderRadius: '99px',
                        transition: 'width 0.35s ease',
                      }} />
                    </div>
                  </div>
                </div>

                {/* Action Column */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '0.5rem', flexShrink: 0 }}>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {normStatus === 'Assigned' && (
                      <button
                        className="btn btn-primary"
                        style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem' }}
                        disabled={actionBusy}
                        onClick={() => handleLifecycleAction(task._id, 'start')}
                      >
                        <Play size={13} /> Start Task
                      </button>
                    )}

                    {normStatus === 'In Progress' && (
                      <>
                        <button
                          className="btn btn-secondary"
                          style={{ fontSize: '0.75rem', padding: '0.35rem 0.7rem' }}
                          disabled={actionBusy}
                          onClick={() => handleLifecycleAction(task._id, 'hold')}
                        >
                          <Pause size={13} /> Hold
                        </button>
                        {(task.progress || 0) > 0 && (
                          <button
                            className="btn btn-primary"
                            style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem', background: '#8b5cf6', borderColor: '#8b5cf6' }}
                            disabled={actionBusy}
                            onClick={() => handleLifecycleAction(task._id, 'submit_review')}
                          >
                            <Send size={13} /> Submit Review
                          </button>
                        )}
                      </>
                    )}

                    {normStatus === 'On Hold' && (
                      <button
                        className="btn btn-primary"
                        style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem' }}
                        disabled={actionBusy}
                        onClick={() => handleLifecycleAction(task._id, 'resume')}
                      >
                        <Play size={13} /> Resume
                      </button>
                    )}

                    {isHRPlus && normStatus === 'Blocked' && (
                      <button
                        className="btn btn-primary"
                        style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem', background: '#f59e0b', borderColor: '#f59e0b' }}
                        disabled={actionBusy}
                        onClick={() => handleLifecycleAction(task._id, 'resolve_blocker')}
                      >
                        <Check size={13} /> Resolve Blocker
                      </button>
                    )}

                    {isHRPlus && normStatus === 'Ready for Review' && (
                      <button
                        className="btn btn-primary"
                        style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem', background: '#10b981', borderColor: '#10b981' }}
                        disabled={actionBusy}
                        onClick={() => handleLifecycleAction(task._id, 'approve')}
                      >
                        <CheckCircle2 size={13} /> Approve (100%)
                      </button>
                    )}

                    <button
                      className="btn btn-secondary"
                      style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem' }}
                      onClick={() => openDetailModal(task)}
                    >
                      <History size={13} /> Details & Controls
                    </button>
                  </div>

                  {isHRPlus && (
                    <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.25rem' }}>
                      {normStatus !== 'Completed' && (
                        <button
                          onClick={() => handleOpenEdit(task)}
                          className="btn btn-secondary btn-icon"
                          title="Edit Task"
                          style={{ padding: '0.25rem', height: '26px', width: '26px', minWidth: '26px' }}
                        >
                          <Edit size={13} style={{ color: 'var(--primary-accent)' }} />
                        </button>
                      )}
                      <button
                        onClick={() => handleDeleteTask(task._id)}
                        className="btn btn-secondary btn-icon"
                        title="Delete Task"
                        style={{ padding: '0.25rem', height: '26px', width: '26px', minWidth: '26px' }}
                      >
                        <Trash2 size={13} style={{ color: 'var(--danger)' }} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* Pagination */}
          {totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.5rem', flexWrap: 'wrap', gap: '0.75rem' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredTasks.length)} of {filteredTasks.length} tasks
              </span>
              <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem' }}
                >
                  <ChevronLeft size={14} /> Prev
                </button>
                <span style={{ fontSize: '0.8rem', fontWeight: 700, padding: '0 0.4rem' }}>
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem' }}
                >
                  Next <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Task Detail, Lifecycle Controls, Blockers, Comments & Activity Timeline Modal */}
      {detailTask && createPortal(
        <div
          className="modal-overlay"
          onClick={(e) => { if (e.target === e.currentTarget && !actionBusy) setDetailTask(null); }}
          style={{
            position: 'fixed', inset: 0, zIndex: 99999,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(8px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div className="card" style={{
            width: '100%', maxWidth: '720px', maxHeight: '90vh', overflowY: 'auto',
            padding: '1.5rem', borderRadius: '16px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.45)',
          }}>
            {(() => {
              const dStatus = normalizeStatus(detailTask.status);
              const dMeta = STATUS_META[dStatus] || STATUS_META.Assigned;
              const dDept = detailTask.department?.name || detailTask.assignedTo?.department?.name || '—';
              const dMgr = detailTask.reportingManager?.firstName
                ? `${detailTask.reportingManager.firstName} ${detailTask.reportingManager.lastName || ''}`.trim()
                : (detailTask.assignedBy?.username || 'System');
              return (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '0.85rem' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
                        {detailTask.taskCode && (
                          <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--primary-accent)' }}>
                            {detailTask.taskCode}
                          </span>
                        )}
                        <span style={{ padding: '0.15rem 0.6rem', borderRadius: '99px', fontSize: '0.72rem', fontWeight: 700, background: dMeta.bg, color: dMeta.color }}>
                          {dMeta.label}
                        </span>
                        <span style={{ fontSize: '0.74rem', fontWeight: 700, color: (PRIORITY_COLORS[detailTask.priority] || PRIORITY_COLORS.Medium).color }}>
                          {detailTask.priority} Priority
                        </span>
                      </div>
                      <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800 }}>{detailTask.title}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => !actionBusy && setDetailTask(null)}
                      style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderRadius: '8px', width: '32px', height: '32px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {/* Metadata Grid */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.55rem', padding: '0.75rem', borderRadius: '10px', background: 'var(--bg-primary)', border: '1px solid var(--border-color)', marginBottom: '0.9rem', fontSize: '0.78rem' }}>
                    <div><span style={{ color: 'var(--text-secondary)' }}>Employee:</span> <strong>{detailTask.assignedTo?.firstName} {detailTask.assignedTo?.lastName}</strong></div>
                    <div><span style={{ color: 'var(--text-secondary)' }}>Manager:</span> <strong>{dMgr}</strong></div>
                    <div><span style={{ color: 'var(--text-secondary)' }}>Department:</span> <strong>{dDept}</strong></div>
                    <div><span style={{ color: 'var(--text-secondary)' }}>Start Date:</span> <strong>{detailTask.startDate ? new Date(detailTask.startDate).toLocaleDateString('en-IN') : '—'}</strong></div>
                    <div><span style={{ color: 'var(--text-secondary)' }}>Due Date:</span> <strong>{detailTask.dueDate ? new Date(detailTask.dueDate).toLocaleDateString('en-IN') : '—'}</strong></div>
                  </div>

                  {detailTask.description && (
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 1rem', lineHeight: 1.55 }}>
                      {detailTask.description}
                    </p>
                  )}

                  {detailError && (
                    <div className="alert alert-danger" style={{ marginBottom: '1rem', fontSize: '0.82rem' }}>
                      <AlertCircle size={15} /> {detailError}
                    </div>
                  )}

                  {/* Progress & Lifecycle Controls */}
                  {Array.isArray(detailTask.subtasks) && detailTask.subtasks.length > 0 ? (
                    (() => {
                      const totalSteps = detailTask.subtasks.length;
                      const doneSteps = detailTask.subtasks.filter((s) => s.completed).length;
                      const remainingSteps = totalSteps - doneSteps;
                      const pct = detailTask.progress || 0;
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem', marginBottom: '1rem' }}>
                          {/* Work progression card */}
                          <div style={{ padding: '1rem 1.1rem', borderRadius: '14px', background: 'var(--bg-primary)', border: '1px solid var(--border-color)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.55rem' }}>
                              <span style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-primary)' }}>Work progression</span>
                              <span style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--primary-accent)' }}>{pct}%</span>
                            </div>
                            <div style={{ width: '100%', height: '8px', borderRadius: '999px', background: 'var(--border-color)', overflow: 'hidden', marginBottom: '0.55rem' }}>
                              <div style={{ width: `${pct}%`, height: '100%', background: 'var(--primary-accent)', borderRadius: '999px', transition: 'width 0.25s ease' }} />
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
                              <span>{doneSteps} of {totalSteps} compulsory steps done</span>
                              <span>{remainingSteps} remaining</span>
                            </div>
                            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
                              Employee checklist contributes up to 90%. Manager sign-off adds the final 10%.
                            </div>
                          </div>

                          {/* Compulsory work checklist */}
                          <div style={{ padding: '1rem 1.1rem', borderRadius: '14px', background: 'var(--bg-primary)', border: '1px solid var(--border-color)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <span style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-primary)' }}>Compulsory work checklist</span>
                              <span style={{
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                padding: '0.2rem 0.6rem',
                                borderRadius: '999px',
                                background: 'rgba(103,119,239,0.12)',
                                color: 'var(--primary-accent)',
                              }}>
                                {totalSteps} {totalSteps === 1 ? 'step' : 'steps'}
                              </span>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                              {detailTask.subtasks.map((sub, idx) => {
                                const done = Boolean(sub.completed);
                                return (
                                  <button
                                    key={sub._id || idx}
                                    type="button"
                                    disabled={actionBusy || dStatus === 'Completed'}
                                    onClick={() => handleLifecycleAction(detailTask._id, 'toggle_subtask', { subtaskId: sub._id })}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '0.75rem',
                                      width: '100%',
                                      textAlign: 'left',
                                      background: 'transparent',
                                      border: 'none',
                                      padding: '0.2rem 0',
                                      cursor: actionBusy || dStatus === 'Completed' ? 'default' : 'pointer',
                                    }}
                                  >
                                    <span style={{
                                      width: '22px',
                                      height: '22px',
                                      borderRadius: '50%',
                                      flexShrink: 0,
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      background: done ? 'var(--text-primary)' : 'transparent',
                                      border: done ? 'none' : '2px solid var(--border-color)',
                                      color: 'var(--bg-primary)',
                                    }}>
                                      {done && <Check size={13} strokeWidth={3} />}
                                    </span>
                                    <div style={{ flex: 1 }}>
                                      <div style={{
                                        fontSize: '0.86rem',
                                        fontWeight: 600,
                                        color: done ? 'var(--text-secondary)' : 'var(--text-primary)',
                                        textDecoration: done ? 'line-through' : 'none',
                                      }}>
                                        {sub.title}
                                      </div>
                                      <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                                        Step {idx + 1} · {done ? 'Completed' : 'Pending'}
                                      </div>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                  <div style={{ padding: '1rem', borderRadius: '12px', background: 'var(--bg-primary)', border: '1px solid var(--border-color)', marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', fontWeight: 700, marginBottom: '0.45rem' }}>
                      <span>Task Progress</span>
                      <span>{detailTask.progress || 0}%</span>
                    </div>

                    {dStatus === 'In Progress' && (
                      <div style={{ marginBottom: '0.9rem' }}>
                        <div style={{ display: 'flex', gap: '0.85rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          <div style={{ flex: 1, minWidth: '210px', position: 'relative', padding: '0.5rem 0' }}>
                            {/* Background & Active Track */}
                            <div style={{
                              position: 'absolute',
                              top: '50%',
                              left: '10px',
                              right: '10px',
                              height: '4px',
                              transform: 'translateY(-50%)',
                              background: 'var(--border-color)',
                              borderRadius: '999px',
                              zIndex: 0,
                            }}>
                              <div style={{
                                width: `${(progressDraft / 90) * 100}%`,
                                height: '100%',
                                background: 'var(--primary-accent)',
                                borderRadius: '999px',
                                transition: 'width 0.2s ease',
                              }} />
                            </div>
                            {/* Milestone Points */}
                            <div style={{ position: 'relative', zIndex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              {[0, 25, 50, 75, 90].map((pt) => {
                                const reached = progressDraft >= pt;
                                const isSelected = progressDraft === pt;
                                return (
                                  <button
                                    key={pt}
                                    type="button"
                                    onClick={() => setProgressDraft(pt)}
                                    title={`Set progress to ${pt}%`}
                                    style={{
                                      display: 'flex',
                                      flexDirection: 'column',
                                      alignItems: 'center',
                                      gap: '0.25rem',
                                      background: 'transparent',
                                      border: 'none',
                                      cursor: 'pointer',
                                      padding: 0,
                                    }}
                                  >
                                    <span style={{
                                      width: isSelected ? '18px' : '14px',
                                      height: isSelected ? '18px' : '14px',
                                      borderRadius: '50%',
                                      background: reached ? 'var(--primary-accent)' : 'var(--bg-secondary)',
                                      border: `2px solid ${reached ? 'var(--primary-accent)' : 'var(--border-color)'}`,
                                      boxShadow: isSelected ? '0 0 0 3px rgba(103,119,239,0.22)' : 'none',
                                      transition: 'all 0.15s ease',
                                    }} />
                                    <span style={{
                                      fontSize: '0.7rem',
                                      fontWeight: isSelected ? 800 : 600,
                                      color: isSelected ? 'var(--primary-accent)' : 'var(--text-secondary)',
                                    }}>
                                      {pt}%
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            disabled={actionBusy}
                            onClick={() => handleLifecycleAction(detailTask._id, 'progress', { progress: progressDraft })}
                            style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem' }}
                          >
                            Save Progress
                          </button>
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
                          Employees can update progress in points from 0% to 90%. Submit for Manager Review to reach 100%.
                        </div>
                      </div>
                    )}

                    </div>
                  )}

                    {/* Action Buttons */}
                    {(() => {
                      const myEmpId = String(user?.employee?._id || user?.employee || '');
                      const assignedEmpId = String(detailTask.assignedTo?._id || detailTask.assignedTo || '');
                      const assignerId = String(detailTask.assignedBy?._id || detailTask.assignedBy || '');
                      const isAssignedToMe = Boolean(myEmpId && assignedEmpId && myEmpId === assignedEmpId);
                      const isAssigner = Boolean(user?._id && assignerId && String(user._id) === assignerId);
                      return (
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      {dStatus === 'Assigned' && isAssignedToMe && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={actionBusy}
                          onClick={() => handleLifecycleAction(detailTask._id, 'start')}
                        >
                          <Play size={14} /> Start Task
                        </button>
                      )}

                      {dStatus === 'In Progress' && (
                        <>
                          {isAssignedToMe && (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              disabled={actionBusy}
                              onClick={() => handleLifecycleAction(detailTask._id, 'hold')}
                            >
                              <Pause size={14} /> Put On Hold
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.35)' }}
                            disabled={actionBusy}
                            onClick={() => { setBlockerInputOpen((v) => !v); setChangesInputOpen(false); }}
                          >
                            <ShieldAlert size={14} /> Report Blocker
                          </button>
                          {(isAssignedToMe || isAssigner) && (
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ background: '#8b5cf6', borderColor: '#8b5cf6' }}
                              disabled={actionBusy || (detailTask.progress || 0) <= 0}
                              onClick={() => handleLifecycleAction(detailTask._id, 'submit_review')}
                            >
                              <Send size={14} /> Submit for Review
                            </button>
                          )}
                        </>
                      )}

                      {dStatus === 'On Hold' && (
                        <>
                          {isAssignedToMe && (
                            <button
                              type="button"
                              className="btn btn-primary"
                              disabled={actionBusy}
                              onClick={() => handleLifecycleAction(detailTask._id, 'resume')}
                            >
                              <Play size={14} /> Resume Task
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.35)' }}
                            disabled={actionBusy}
                            onClick={() => setBlockerInputOpen((v) => !v)}
                          >
                            <ShieldAlert size={14} /> Report Blocker
                          </button>
                        </>
                      )}

                      {isHRPlus && dStatus === 'Blocked' && (
                        <div style={{ width: '100%', display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
                          <input
                            type="text"
                            className="form-control"
                            placeholder="Resolution comments (optional)"
                            value={resolveNote}
                            onChange={(e) => setResolveNote(e.target.value)}
                            style={{ flex: 1, minWidth: '180px' }}
                          />
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ background: '#f59e0b', borderColor: '#f59e0b' }}
                            disabled={actionBusy}
                            onClick={() => handleLifecycleAction(detailTask._id, 'resolve_blocker', { note: resolveNote })}
                          >
                            <Check size={14} /> Resolve Blocker
                          </button>
                        </div>
                      )}

                      {isHRPlus && dStatus === 'Ready for Review' && (
                        <>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ background: '#10b981', borderColor: '#10b981' }}
                            disabled={actionBusy}
                            onClick={() => handleLifecycleAction(detailTask._id, 'approve')}
                          >
                            <CheckCircle2 size={14} /> Approve (100%)
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ color: '#d97706', borderColor: 'rgba(245,158,11,0.4)' }}
                            disabled={actionBusy}
                            onClick={() => setChangesInputOpen((v) => !v)}
                          >
                            <RotateCcw size={14} /> Request Changes
                          </button>
                        </>
                      )}

                      {isHRPlus && (dStatus === 'Completed' || dStatus === 'Cancelled') && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={actionBusy}
                          onClick={() => handleLifecycleAction(detailTask._id, 'reopen')}
                        >
                          <RotateCcw size={14} /> Reopen Task
                        </button>
                      )}
                    </div>
                      );
                    })()}

                    {blockerInputOpen && (
                      <div style={{ marginTop: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <textarea
                          className="form-control"
                          rows={2}
                          placeholder="Describe the blocker clearly (required)..."
                          value={blockerReasonText}
                          onChange={(e) => setBlockerReasonText(e.target.value)}
                        />
                        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                          <button type="button" className="btn btn-secondary" onClick={() => setBlockerInputOpen(false)}>Cancel</button>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ background: '#ef4444', borderColor: '#ef4444' }}
                            disabled={actionBusy}
                            onClick={() => handleLifecycleAction(detailTask._id, 'block', { reason: blockerReasonText })}
                          >
                            Submit Blocker
                          </button>
                        </div>
                      </div>
                    )}

                    {changesInputOpen && isHRPlus && (
                      <div style={{ marginTop: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <textarea
                          className="form-control"
                          rows={2}
                          placeholder="Enter manager feedback for requested changes (required)..."
                          value={feedbackText}
                          onChange={(e) => setFeedbackText(e.target.value)}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Adjust Progress:</span>
                          <input
                            type="number"
                            className="form-control"
                            min={0}
                            max={90}
                            value={adjustedProgress}
                            onChange={(e) => setAdjustedProgress(Number(e.target.value))}
                            style={{ width: '90px' }}
                          />
                          <div style={{ marginLeft: 'auto', display: 'flex', gap: '0.5rem' }}>
                            <button type="button" className="btn btn-secondary" onClick={() => setChangesInputOpen(false)}>Cancel</button>
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ background: '#f59e0b', borderColor: '#f59e0b' }}
                              disabled={actionBusy}
                              onClick={() => handleLifecycleAction(detailTask._id, 'request_changes', { feedback: feedbackText, progress: adjustedProgress })}
                            >
                              Send Feedback
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  {/* Structured Blocker History */}
                  {(detailTask.blockers || []).length > 0 && (
                    <div style={{ marginBottom: '1rem' }}>
                      <h4 style={{ fontSize: '0.86rem', fontWeight: 800, margin: '0 0 0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <ShieldAlert size={15} color="#ef4444" /> Blocker History ({detailTask.blockers.length})
                      </h4>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                        {detailTask.blockers.map((b, idx) => (
                          <div key={b._id || idx} style={{
                            padding: '0.55rem 0.75rem',
                            borderRadius: '8px',
                            background: 'var(--bg-primary)',
                            border: '1px solid var(--border-color)',
                            fontSize: '0.78rem',
                          }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
                              <strong>{b.blockerId} · {b.reportedByName}</strong>
                              <span style={{
                                fontSize: '0.7rem', fontWeight: 700,
                                color: b.resolutionStatus === 'Resolved' ? '#10b981' : '#ef4444',
                              }}>
                                {b.resolutionStatus}
                              </span>
                            </div>
                            <div>{b.description}</div>
                            {b.managerComments && (
                              <div style={{ marginTop: '0.25rem', color: '#10b981', fontSize: '0.74rem' }}>
                                Resolution: {b.managerComments} ({b.resolvedByName || 'Manager'})
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Comments */}
                  <div style={{ marginBottom: '1.1rem' }}>
                    <h4 style={{ fontSize: '0.86rem', fontWeight: 800, margin: '0 0 0.55rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <MessageSquare size={15} /> Comments ({(detailTask.comments || []).length})
                    </h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '150px', overflowY: 'auto', marginBottom: '0.6rem' }}>
                      {(detailTask.comments || []).length === 0 ? (
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>No comments yet.</div>
                      ) : (
                        detailTask.comments.map((c, idx) => (
                          <div key={c._id || idx} style={{ padding: '0.55rem 0.75rem', borderRadius: '8px', background: 'var(--bg-primary)', border: '1px solid var(--border-color)', fontSize: '0.8rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.2rem', fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                              <strong style={{ color: 'var(--text-primary)' }}>{c.authorName} ({c.authorRole})</strong>
                              <span>{new Date(c.createdAt).toLocaleString('en-IN')}</span>
                            </div>
                            <div>{c.text}</div>
                          </div>
                        ))
                      )}
                    </div>
                    <form onSubmit={handleAddComment} style={{ display: 'flex', gap: '0.5rem' }}>
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Add a task update or comment..."
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                      />
                      <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                        Post
                      </button>
                    </form>
                  </div>

                  {/* Activity Timeline */}
                  <div>
                    <h4 style={{ fontSize: '0.86rem', fontWeight: 800, margin: '0 0 0.55rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <History size={15} /> Activity Timeline ({(detailTask.activityTimeline || []).length})
                    </h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '180px', overflowY: 'auto' }}>
                      {(detailTask.activityTimeline || []).length === 0 ? (
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>No recorded activity yet.</div>
                      ) : (
                        [...(detailTask.activityTimeline || [])].reverse().map((ev, idx) => (
                          <div key={ev._id || idx} style={{
                            padding: '0.5rem 0.75rem',
                            borderLeft: '2.5px solid var(--primary-accent)',
                            background: 'var(--bg-primary)',
                            borderRadius: '0 8px 8px 0',
                            fontSize: '0.78rem',
                          }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                              <strong>{ev.action}</strong>
                              <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                                {new Date(ev.timestamp).toLocaleString('en-IN')}
                              </span>
                            </div>
                            <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                              By {ev.actorName} ({ev.actorRole})
                              {ev.newStatus ? ` · Status: ${ev.newStatus}` : ''}
                              {ev.progress !== undefined ? ` · ${ev.progress}%` : ''}
                            </div>
                            {ev.note && <div style={{ marginTop: '0.2rem' }}>{ev.note}</div>}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>,
        document.body
      )}

      {/* Create / Edit Task Modal */}
      {modalOpen && createPortal(
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setModalOpen(false);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99999,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.25rem',
            animation: 'fadeIn 0.2s ease-out',
          }}
        >
          <div className="card" style={{
            width: '100%',
            maxWidth: '540px',
            maxHeight: '90vh',
            overflowY: 'auto',
            borderRadius: '16px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.45)',
            position: 'relative',
            padding: '1.75rem',
            margin: 'auto',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ margin: 0, fontWeight: 700, fontSize: '1.15rem' }}>
                {isEditMode ? 'Edit Task' : 'Assign New Task'}
              </h3>
              <button
                type="button"
                onClick={() => !submitting && setModalOpen(false)}
                aria-label="Close modal"
                style={{
                  background: 'var(--bg-primary)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <X size={16} />
              </button>
            </div>
            {formError && <div className="alert alert-danger" style={{ marginBottom: '1rem' }}><AlertTriangle size={14} /> {formError}</div>}
            <form onSubmit={handleCreateTask} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div>
                <label className="form-label">Task Title *</label>
                <input className="form-control" required value={formData.title} onChange={(e) => setFormData({ ...formData, title: e.target.value })} placeholder="e.g. Implement Login API" />
              </div>
              <div>
                <label className="form-label">Description</label>
                <textarea className="form-control" rows={3} value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} placeholder="Task details..." />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
                <div>
                  <label className="form-label">Assign To *</label>
                  <select className="form-control" required value={formData.assignedTo} onChange={(e) => {
                    const empId = e.target.value;
                    const empObj = employees.find((x) => x._id === empId);
                    setFormData({
                      ...formData,
                      assignedTo: empId,
                      department: empObj?.department?._id || empObj?.department || formData.department,
                    });
                  }}>
                    <option value="">Select Employee</option>
                    {employees.map((e) => (
                      <option key={e._id} value={e._id}>{e.firstName} {e.lastName} ({e.employeeId})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="form-label">Department</label>
                  <select className="form-control" value={formData.department} onChange={(e) => setFormData({ ...formData, department: e.target.value })}>
                    <option value="">Auto from Employee</option>
                    {departments.map((d) => (
                      <option key={d._id} value={d._id}>{d.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
                <div>
                  <label className="form-label">Reporting Manager</label>
                  <select className="form-control" value={formData.reportingManager} onChange={(e) => setFormData({ ...formData, reportingManager: e.target.value })}>
                    <option value="">Auto (Dept Head / Assigner)</option>
                    {employees.map((e) => (
                      <option key={e._id} value={e._id}>{e.firstName} {e.lastName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="form-label">Priority *</label>
                  <select className="form-control" value={formData.priority} onChange={(e) => setFormData({ ...formData, priority: e.target.value })}>
                    {['Low', 'Medium', 'High', 'Critical'].map((p) => <option key={p}>{p}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
                <div>
                  <label className="form-label">Start Date</label>
                  <input className="form-control" type="date" value={formData.startDate} onChange={(e) => setFormData({ ...formData, startDate: e.target.value })} />
                </div>
                <div>
                  <label className="form-label">Due Date</label>
                  <input className="form-control" type="date" value={formData.dueDate} onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })} />
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)} disabled={submitting}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? 'Saving...' : (isEditMode ? 'Save Changes' : 'Assign Task')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default Tasks;
