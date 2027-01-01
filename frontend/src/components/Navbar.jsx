import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { api } from '../utils/api';
import {
  Sun, Moon, Menu, Bell, Gift, Cake, CheckSquare,
  Megaphone, TrendingUp, Users, Clock, AlertCircle,
  RefreshCw, Zap, ChevronRight, ShieldCheck, Wifi, WifiOff,
  UserCheck, ShieldAlert, Send, X, Check, ExternalLink,
} from 'lucide-react';
import useRealtimeNotifications from '../hooks/useRealtimeNotifications';

/* ─────────────── tiny helpers ───────────────── */
const timeAgo = (ms) => {
  const s = Math.floor(ms / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
};

/* ─────────────── reusable pieces ───────────── */
const PulsingDot = ({ color = '#ff5b5b', size = 10 }) => (
  <span style={{ position: 'relative', display: 'inline-flex', width: size, height: size, flexShrink: 0 }}>
    <span style={{
      position: 'absolute', inset: 0, borderRadius: '50%', background: color,
      animation: 'notif-ping 1.5s ease-out infinite', opacity: 0.55,
    }} />
    <span style={{ width: size, height: size, borderRadius: '50%', background: color, position: 'relative' }} />
  </span>
);

const SectionLabel = ({ icon: Icon, children }) => (
  <div style={{
    fontSize: '0.62rem', fontWeight: 800, color: 'var(--text-secondary)',
    textTransform: 'uppercase', letterSpacing: '0.8px',
    display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.4rem',
  }}>
    {Icon && <Icon size={10} />}
    {children}
  </div>
);

const resolveColor = (color) => {
  if (color && color.startsWith('var(')) {
    const varName = color.slice(4, -1);
    const map = {
      '--primary-accent': '#2563eb',
      '--success': '#10b981',
      '--warning': '#f59e0b',
      '--danger': '#ef4444',
      '--info': '#0284c7'
    };
    return map[varName] || '#2563eb';
  }
  return color;
};

const NotifRow = ({ icon: Icon, iconColor, title, subtitle, tag, tagColor, pulse, onClick }) => {
  const resolvedIconColor = resolveColor(iconColor);
  const resolvedTagColor = resolveColor(tagColor);
  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      style={{
        display: 'flex', alignItems: 'center', gap: '0.7rem',
        padding: '0.55rem 0.8rem', borderRadius: 10,
        background: 'var(--bg-primary)', border: '1px solid var(--border-color)',
        cursor: onClick ? 'pointer' : 'default', transition: 'background 0.18s',
      }}
      onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-sidebar-active)'; }}
      onMouseLeave={e => { e.currentTarget.style.background = 'var(--bg-primary)'; }}
    >
      <span style={{
        width: 28, height: 28, borderRadius: 8, flexShrink: 0,
        background: `${resolvedIconColor}1a`, display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {pulse
          ? <PulsingDot color={iconColor} size={8} />
          : <Icon size={13} style={{ color: iconColor }} />}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <span style={{
          fontSize: '0.78rem', fontWeight: 600, display: 'block',
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>{title}</span>
        {subtitle && (
          <span style={{ fontSize: '0.68rem', color: 'var(--text-secondary)' }}>{subtitle}</span>
        )}
      </div>
      {tag && (
        <span style={{
          fontSize: '0.6rem', fontWeight: 800, padding: '0.18rem 0.45rem',
          borderRadius: 20, background: `${resolvedTagColor}22`, color: tagColor,
          flexShrink: 0, letterSpacing: '0.3px',
        }}>{tag}</span>
      )}
    </div>
  );
};

const StatCard = ({ label, value, icon: Icon, color, alert }) => {
  const resolvedColor = resolveColor(color);
  return (
    <div style={{
      padding: '0.6rem 0.75rem', borderRadius: 10, flex: 1,
      background: `${resolvedColor}10`, border: `1px solid ${resolvedColor}28`,
    }}>
      <div style={{ fontSize: '0.6rem', color: 'var(--text-secondary)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4, marginBottom: 3 }}>
        <Icon size={10} style={{ color }} />
        {label}
      </div>
      <div style={{ fontSize: '1.1rem', fontWeight: 800, color: alert ? 'var(--danger)' : color }}>
        {value}
      </div>
    </div>
  );
};

/* ─────────────── connection badge ──────────── */
const ConnectionBadge = ({ status }) => {
  const cfg = {
    live: { color: 'var(--success)', icon: Wifi, label: 'Live' },
    polling: { color: 'var(--warning)', icon: WifiOff, label: 'Polling' },
    connecting: { color: 'var(--info)', icon: Wifi, label: 'Connecting…' },
    error: { color: 'var(--danger)', icon: WifiOff, label: 'Offline' },
  }[status] || { color: 'var(--text-secondary)', icon: WifiOff, label: status };

  const Icon = cfg.icon;
  return (
    <span className="navbar-connection-badge" style={{
      display: 'flex', alignItems: 'center', gap: 4,
      fontSize: '0.65rem', color: cfg.color, fontWeight: 600,
    }}>
      {status === 'live' && <PulsingDot color={cfg.color} size={8} />}
      {(status !== 'live') && <Icon size={10} />}
      <span className="navbar-connection-text">{cfg.label}</span>
    </span>
  );
};

const ROLE_MAP = {
  admin: { label: 'SUPER ADMIN', color: '#ff5b5b', bg: 'rgba(255,91,91,0.12)', border: 'rgba(255,91,91,0.25)' },
  hr: { label: 'HR ADMIN', color: '#ffb119', bg: 'rgba(255,177,25,0.12)', border: 'rgba(255,177,25,0.25)' },
  manager: { label: 'MANAGER', color: '#a78bfa', bg: 'rgba(167,139,250,0.12)', border: 'rgba(167,139,250,0.25)' },
  employee: { label: 'EMPLOYEE', color: '#2ebd7f', bg: 'rgba(46,189,127,0.12)', border: 'rgba(46,189,127,0.25)' },
};

/* ═══════════════ NAVBAR ══════════════════════ */
const Navbar = ({ collapsed, setCollapsed, mobileOpen, setMobileOpen }) => {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();

  const isAuthorized = !!user;

  /* real-time notifications via SSE */
  const { data: notif, connectionStatus, lastUpdated, newAlert, clearNewAlert, refresh } = useRealtimeNotifications(user);

  const [showDropdown, setShowDropdown] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [bellShaking, setBellShaking] = useState(false);
  const [previewItem, setPreviewItem] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const dropdownRef = useRef(null);

  const isHRPlus = ['admin', 'hr', 'manager'].includes(user?.role);
  const isManager = user?.role === 'manager';

  /* Clear preview modal and dropdown immediately if user logs out or switches accounts */
  useEffect(() => {
    setPreviewItem(null);
    setShowDropdown(false);
    setPreviewError('');
  }, [user?._id, user?.role]);

  const openPreview = (kind, item) => {
    setPreviewError('');
    setPreviewItem({ kind, item });
    setShowDropdown(false);
  };

  const handleQuickAction = async (kind, id, statusOrAction) => {
    if (previewBusy || !id) return;
    try {
      setPreviewBusy(true);
      setPreviewError('');
      if (kind === 'leave') {
        await api.put(`/leaves/${id}`, { status: statusOrAction });
      } else if (kind === 'correction') {
        await api.put(`/attendance/regularize/${id}`, { status: statusOrAction });
      } else if (kind === 'blocked_task' || kind === 'review_task') {
        await api.post(`/tasks/${id}/action`, { action: statusOrAction });
      }
      await refresh();
      setPreviewItem(null);
    } catch (err) {
      setPreviewError(err.message || 'Action failed');
    } finally {
      setPreviewBusy(false);
    }
  };

  const currentRole = ROLE_MAP[user?.role] || { label: user?.role?.toUpperCase() || 'STAFF', color: 'var(--primary-accent)', bg: 'rgba(103,119,239,0.12)', border: 'rgba(103,119,239,0.25)' };

  /* Shake bell whenever a new alert fires */
  useEffect(() => {
    if (newAlert) {
      setBellShaking(true);
      const t = setTimeout(() => setBellShaking(false), 700);
      return () => clearTimeout(t);
    }
  }, [newAlert]);

  /* Click outside → close dropdown */
  useEffect(() => {
    const handler = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const handleBellClick = () => {
    setShowDropdown(v => !v);
    clearNewAlert();
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await refresh();
    setTimeout(() => setRefreshing(false), 600);
  };

  const handleToggleSidebar = () => {
    if (window.innerWidth <= 1024) {
      if (setMobileOpen) setMobileOpen(!mobileOpen);
    } else {
      if (setCollapsed) setCollapsed(!collapsed);
    }
  };

  const getPageTitle = () => {
    const p = location.pathname;
    if (p.startsWith('/dashboard')) return 'Dashboard Analytics';
    if (p.startsWith('/employees')) return 'Employee Directory';
    if (p.startsWith('/departments')) return 'Department Directory';
    if (p.startsWith('/attendance')) return 'Attendance Logs';
    if (p.startsWith('/leaves')) return 'Leave Management';
    if (p.startsWith('/payroll')) return 'Payroll Board';
    if (p.startsWith('/recruitment')) return 'Recruitment Center';
    if (p.startsWith('/performance')) return 'Performance Reviews';
    if (p.startsWith('/tasks')) return 'Task Manager';
    if (p.startsWith('/training')) return 'Training & Development';
    if (p.startsWith('/documents')) return 'Document Vault';
    if (p.startsWith('/complaints')) return 'Grievance & Complaints';
    if (p.startsWith('/resignations')) return 'Resignations & Offboarding';
    if (p.startsWith('/directory')) return 'Colleague Directory';
    if (p.startsWith('/shifts')) return 'Shift Planner & Roster';
    if (p.startsWith('/rewards')) return 'Rewards & Recognitions';
    if (p.startsWith('/self-service')) return 'Employee Self Service';
    if (p.startsWith('/assets')) return 'Asset Inventory';
    if (p.startsWith('/expenses')) return 'Expense Claims';
    if (p.startsWith('/chat')) return 'Team Chatroom';
    if (p.startsWith('/admin')) return 'Admin Panel';
    if (p.startsWith('/profile')) return 'My Corporate Profile';
    if (p.startsWith('/reports/standardreport/insummaryreports')) return 'In Summary Report';
    if (p.startsWith('/reports/standardreport/employeedirectory')) return 'Employee Directory Report';
    if (p.startsWith('/reports/standardreport/attendanceaudit')) return 'Attendance Audit Sheet';
    if (p.startsWith('/reports/standardreport/payrollledger')) return 'Payroll Ledger Report';
    if (p.startsWith('/reports/standardreport/leaveallocation')) return 'Leave Allocation Sheet';
    if (p.startsWith('/reports/standardreport/productivity')) return 'Productivity Analysis Sheet';
    if (p.startsWith('/reports')) return 'System Reports Console';
    return 'EMS Hub';
  };

  /* badge count */
  const totalCount = isHRPlus
    ? (notif.pendingLeaves || 0) +
      (notif.pendingCorrections || 0) +
      (notif.blockedTasks || 0) +
      (notif.reviewTasks || 0) +
      (notif.unreadChatCount || 0) +
      (notif.upcomingBirthdays?.length || 0) +
      (notif.workAnniversaries?.length || 0)
    : (notif.myTaskAlerts?.length || 0) +
      (notif.pendingLeaves || 0) +
      (notif.pendingCorrections || 0) +
      (notif.unreadChatCount || 0) +
      (notif.upcomingBirthdays?.length || 0) +
      (notif.workAnniversaries?.length || 0);

  /* smart suggestions */
  const suggestions = isHRPlus
    ? [
        notif.pendingLeaves > 0 && {
          id: 's1', icon: AlertCircle,
          text: `${notif.pendingLeaves} leave request${notif.pendingLeaves > 1 ? 's' : ''} awaiting review`,
          color: 'var(--warning)',
          route: '/leaves',
        },
        (notif.blockedTasks > 0 || notif.reviewTasks > 0) && {
          id: 's5', icon: ShieldAlert,
          text: `${notif.blockedTasks} blocked · ${notif.reviewTasks} pending task review`,
          color: 'var(--primary-accent)',
          route: '/tasks',
        },
        notif.pendingCorrections > 0 && {
          id: 's6', icon: Clock,
          text: `${notif.pendingCorrections} attendance correction${notif.pendingCorrections > 1 ? 's' : ''} pending`,
          color: 'var(--info)',
          route: '/attendance',
        },
        notif.attendanceRate < 75 && notif.attendanceRate > 0 && {
          id: 's2', icon: TrendingUp,
          text: `Attendance at ${notif.attendanceRate}% — below threshold`,
          color: 'var(--danger)',
          route: '/attendance',
        },
        notif.upcomingBirthdays.some(b => b.isToday) && {
          id: 's3', icon: Cake,
          text: 'Send birthday wishes to your team member 🎉',
          color: 'var(--success)',
          route: '/employees',
        },
      ].filter(Boolean)
    : [
        notif.myTaskAlerts?.length > 0 && {
          id: 'e1', icon: CheckSquare,
          text: `You have ${notif.myTaskAlerts.length} active task update${notif.myTaskAlerts.length > 1 ? 's' : ''}`,
          color: 'var(--primary-accent)',
          route: '/tasks',
        },
        notif.pendingLeaves > 0 && {
          id: 'e2', icon: Clock,
          text: `${notif.pendingLeaves} pending leave request${notif.pendingLeaves > 1 ? 's' : ''}`,
          color: 'var(--warning)',
          route: '/leaves',
        },
        notif.pendingCorrections > 0 && {
          id: 'e3', icon: AlertCircle,
          text: `${notif.pendingCorrections} attendance correction request${notif.pendingCorrections > 1 ? 's' : ''}`,
          color: 'var(--info)',
          route: '/attendance',
        },
      ].filter(Boolean);

  return (
    <>
      {/* ── CSS Keyframes (injected once) ── */}
      <style>{`
        @keyframes notif-ping {
          0%   { transform: scale(1);   opacity: 0.55; }
          80%  { transform: scale(2.4); opacity: 0;    }
          100% { transform: scale(2.4); opacity: 0;    }
        }
        @keyframes bell-shake {
          0%,100% { transform: rotate(0);    }
          15%     { transform: rotate(18deg); }
          30%     { transform: rotate(-14deg);}
          45%     { transform: rotate(11deg); }
          60%     { transform: rotate(-8deg); }
          75%     { transform: rotate(5deg);  }
        }
        @keyframes dropdown-in {
          from { opacity:0; transform: translateY(-8px) scale(0.97); }
          to   { opacity:1; transform: translateY(0)    scale(1);    }
        }
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
        .bell-shake  { animation: bell-shake 0.65s ease; }
        .spin        { animation: spin 0.5s linear; }
        .dropdown-in { animation: dropdown-in 0.2s cubic-bezier(0.34,1.46,0.64,1) forwards; }
        .notif-scroll::-webkit-scrollbar       { width: 4px; }
        .notif-scroll::-webkit-scrollbar-track { background: transparent; }
        .notif-scroll::-webkit-scrollbar-thumb { background: var(--border-color); border-radius: 4px; }
        .bell-btn:hover { background: var(--bg-sidebar-active) !important; color: var(--primary-accent) !important; }
      `}</style>

      <header className="navbar">
        {/* ── Left ── */}
        <div className="navbar-left">
          <button className="sidebar-toggle-btn" onClick={handleToggleSidebar} title="Toggle Sidebar">
            <Menu size={22} />
          </button>
          <h1 className="navbar-page-title">{getPageTitle()}</h1>
        </div>

        {/* ── Right ── */}
        <div className="navbar-right" style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>

          {/* Theme toggle */}
          <button className="theme-toggle-btn" onClick={toggleTheme}
            title={`Switch to ${theme === 'light' ? 'Dark' : 'Light'} Mode`}>
            {theme === 'light' ? <Moon size={20} /> : <Sun size={20} />}
          </button>

          {/* ── Bell icon (all roles) ── */}
          {isAuthorized && (
            <div ref={dropdownRef} style={{ position: 'relative' }}>

              {/* Bell Button */}
              <button
                id="navbar-notification-bell"
                className="bell-btn"
                onClick={handleBellClick}
                style={{
                  background: showDropdown ? 'var(--bg-sidebar-active)' : 'transparent',
                  border: 'none', cursor: 'pointer',
                  color: showDropdown ? 'var(--primary-accent)' : 'var(--text-secondary)',
                  position: 'relative', display: 'flex', alignItems: 'center',
                  padding: '0.5rem', borderRadius: '50%', transition: 'all 0.2s',
                }}
                title="Notifications & Alerts"
              >
                <Bell size={22} className={bellShaking ? 'bell-shake' : ''} />

                {/* Count badge */}
                {totalCount > 0 && (
                  <span style={{
                    position: 'absolute', top: 4, right: 4,
                    background: 'var(--danger)', color: '#fff',
                    borderRadius: '50%', minWidth: 18, height: 18, padding: '0 2px',
                    fontSize: '0.6rem', fontWeight: 800,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    border: '2px solid var(--bg-secondary)',
                    boxShadow: '0 2px 8px rgba(255,91,91,0.45)',
                  }}>
                    {totalCount > 99 ? '99+' : totalCount}
                  </span>
                )}

                {/* New-alert pulse ring */}
                {newAlert && (
                  <span style={{ position: 'absolute', top: 3, right: 3 }}>
                    <PulsingDot color="var(--danger)" size={9} />
                  </span>
                )}
              </button>

              {/* ── Dropdown Panel ── */}
              {showDropdown && (
                <div
                  className="dropdown-in notif-scroll navbar-notif-dropdown"
                  style={{
                    position: 'absolute', top: 'calc(100% + 12px)', right: 0,
                    width: 360, maxHeight: 540, overflowY: 'auto',
                    zIndex: 9999,
                    background: 'var(--bg-secondary)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 18,
                    boxShadow: 'var(--shadow-lg), 0 0 40px rgba(103,119,239,0.12)',
                    display: 'flex', flexDirection: 'column',
                  }}
                >
                  {/* ── Panel Header ── */}
                  <div style={{
                    padding: '1rem 1.1rem 0.8rem',
                    borderBottom: '1px solid var(--border-color)',
                    background: 'linear-gradient(135deg, rgba(103,119,239,0.07) 0%, transparent 100%)',
                    borderRadius: '18px 18px 0 0',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                      <span style={{
                        width: 34, height: 34, borderRadius: 10,
                        background: 'var(--primary-gradient)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        boxShadow: '0 4px 10px rgba(103,119,239,0.3)',
                      }}>
                        <Bell size={16} color="#fff" />
                      </span>
                      <div>
                        <div style={{ fontSize: '0.95rem', fontWeight: 700, lineHeight: 1.2 }}>
                          Notifications
                        </div>
                        <div style={{ fontSize: '0.67rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }}>
                          <ConnectionBadge status={connectionStatus} />
                          {lastUpdated && (
                            <span>· updated {timeAgo(Date.now() - lastUpdated)}</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                      <button
                        type="button"
                        onClick={() => { setOpen(false); navigate('/dashboard'); }}
                        style={{
                          background: 'none', border: 'none', cursor: 'pointer',
                          color: 'var(--primary-accent)', fontSize: '0.78rem', fontWeight: 700,
                          padding: '0.2rem 0.35rem',
                        }}
                      >
                        View All →
                      </button>
                      <button onClick={handleRefresh} style={{
                        background: 'none', border: 'none', cursor: 'pointer',
                        color: 'var(--text-secondary)', padding: '0.35rem',
                        borderRadius: 8, display: 'flex', alignItems: 'center',
                        transition: 'color 0.2s',
                      }} title="Refresh now">
                        <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
                      </button>
                    </div>
                  </div>

                  {/* ── Body ── */}
                  <div style={{ padding: '0.85rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>

                    {/* Quick Stats */}
                    {isHRPlus ? (
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <StatCard
                          label={isManager ? 'Dept Team' : 'Employees'} value={notif.totalEmployees}
                          icon={Users} color="var(--primary-accent)"
                        />
                        <StatCard
                          label={isManager ? 'Dept Attendance' : "Today's Attendance"} value={`${notif.attendanceRate}%`}
                          icon={UserCheck}
                          color={notif.attendanceRate >= 75 ? 'var(--success)' : 'var(--danger)'}
                          alert={notif.attendanceRate < 75 && notif.attendanceRate > 0}
                        />
                        <StatCard
                          label={isManager ? 'Dept Leaves' : 'Pending Leaves'} value={notif.pendingLeaves}
                          icon={CheckSquare}
                          color={notif.pendingLeaves > 0 ? 'var(--warning)' : 'var(--success)'}
                          alert={notif.pendingLeaves > 3}
                        />
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <StatCard
                          label="My Tasks" value={notif.myTaskAlerts?.length || 0}
                          icon={CheckSquare} color="var(--primary-accent)"
                        />
                        <StatCard
                          label="My Leaves" value={notif.pendingLeaves}
                          icon={Clock} color={notif.pendingLeaves > 0 ? 'var(--warning)' : 'var(--success)'}
                        />
                        <StatCard
                          label="My Corrections" value={notif.pendingCorrections || 0}
                          icon={AlertCircle} color={notif.pendingCorrections > 0 ? 'var(--info)' : 'var(--success)'}
                        />
                      </div>
                    )}

                    {/* Team Chat Unread Messages (All Roles) */}
                    {notif.unreadChatMessages?.length > 0 && (
                      <div>
                        <SectionLabel icon={MessageSquare}>Team Chat Messages</SectionLabel>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {notif.unreadChatMessages.map((msg) => (
                            <NotifRow
                              key={msg._id}
                              icon={MessageSquare}
                              iconColor="#ec4899"
                              title={`${msg.sender?.username || msg.sender?.email || 'User'} (${msg.sender?.role || 'staff'})`}
                              subtitle={msg.message?.length > 46 ? `${msg.message.substring(0, 46)}…` : msg.message}
                              tag="NEW MSG"
                              tagColor="#ec4899"
                              onClick={() => {
                                setShowDropdown(false);
                                navigate(`/chat?userId=${msg.sender?._id || ''}`);
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Pending Leave Requests (clickable to preview & approve/reject) */}
                    {(notif.pendingLeaveList?.length > 0 || notif.newLeaveRequests?.length > 0) && (
                      <div>
                        <SectionLabel icon={CheckSquare}>
                          {isHRPlus ? 'Leave Requests Awaiting Review' : 'My Recent Leave Requests'}
                        </SectionLabel>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {(notif.pendingLeaveList?.length ? notif.pendingLeaveList : notif.newLeaveRequests).map((lr) => (
                            <NotifRow
                              key={lr._id}
                              icon={CheckSquare}
                              iconColor={lr.status === 'Approved' ? 'var(--success)' : lr.status === 'Rejected' ? 'var(--danger)' : 'var(--warning)'}
                              title={`${lr.employee?.firstName || ''} ${lr.employee?.lastName || ''} · ${lr.leaveType}`.trim()}
                              subtitle={`${lr.reason?.substring(0, 42) || 'Click to view details'}${lr.reason?.length > 42 ? '…' : ''}`}
                              tag={lr.status?.toUpperCase() || 'PENDING'}
                              tagColor={lr.status === 'Approved' ? 'var(--success)' : lr.status === 'Rejected' ? 'var(--danger)' : 'var(--warning)'}
                              onClick={() => openPreview('leave', lr)}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Attendance Correction Requests */}
                    {notif.pendingCorrectionList?.length > 0 && (
                      <div>
                        <SectionLabel icon={Clock}>
                          {isHRPlus ? 'Attendance Correction Requests' : 'My Correction Requests'}
                        </SectionLabel>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {notif.pendingCorrectionList.map((cr) => (
                            <NotifRow
                              key={cr._id}
                              icon={Clock}
                              iconColor={cr.status === 'Approved' ? 'var(--success)' : cr.status === 'Rejected' ? 'var(--danger)' : 'var(--info)'}
                              title={`${cr.employee?.firstName || ''} ${cr.employee?.lastName || ''} · ${cr.requestType || 'Correction'}`.trim()}
                              subtitle={cr.reason?.substring(0, 44) || new Date(cr.date).toLocaleDateString('en-IN')}
                              tag={cr.status?.toUpperCase() || 'PENDING'}
                              tagColor={cr.status === 'Approved' ? 'var(--success)' : cr.status === 'Rejected' ? 'var(--danger)' : 'var(--info)'}
                              onClick={() => openPreview('correction', cr)}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Blocked Tasks (Manager / HR / Admin) */}
                    {isHRPlus && notif.blockedTaskList?.length > 0 && (
                      <div>
                        <SectionLabel icon={ShieldAlert}>Blocked Tasks</SectionLabel>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {notif.blockedTaskList.map((t) => (
                            <NotifRow
                              key={t._id}
                              icon={ShieldAlert}
                              iconColor="var(--danger)"
                              title={`${t.taskCode || 'TASK'} · ${t.title}`}
                              subtitle={`${t.assignedTo?.firstName || ''} ${t.assignedTo?.lastName || ''} — ${t.blockerReason?.substring(0, 34) || 'Blocked'}`}
                              tag="BLOCKED"
                              tagColor="var(--danger)"
                              onClick={() => openPreview('blocked_task', t)}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Pending Task Reviews (Manager / HR / Admin) */}
                    {isHRPlus && notif.reviewTaskList?.length > 0 && (
                      <div>
                        <SectionLabel icon={Send}>Pending Task Reviews</SectionLabel>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {notif.reviewTaskList.map((t) => (
                            <NotifRow
                              key={t._id}
                              icon={Send}
                              iconColor="var(--primary-accent)"
                              title={`${t.taskCode || 'TASK'} · ${t.title}`}
                              subtitle={`${t.assignedTo?.firstName || ''} ${t.assignedTo?.lastName || ''} · ${t.progress || 0}%`}
                              tag="REVIEW"
                              tagColor="var(--primary-accent)"
                              onClick={() => openPreview('review_task', t)}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Employee Task Updates */}
                    {!isHRPlus && notif.myTaskAlerts?.length > 0 && (
                      <div>
                        <SectionLabel icon={CheckSquare}>My Task Updates</SectionLabel>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {notif.myTaskAlerts.map((t) => (
                            <NotifRow
                              key={t._id}
                              icon={t.status === 'Blocked' ? ShieldAlert : CheckSquare}
                              iconColor={t.status === 'Blocked' ? 'var(--danger)' : 'var(--primary-accent)'}
                              title={`${t.taskCode || 'TASK'} · ${t.title}`}
                              subtitle={t.reviewFeedback ? `Feedback: ${t.reviewFeedback.substring(0, 36)}` : `Status: ${t.status} · ${t.progress || 0}%`}
                              tag={t.status?.toUpperCase()}
                              tagColor={t.status === 'Blocked' ? 'var(--danger)' : 'var(--primary-accent)'}
                              onClick={() => openPreview('my_task', t)}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Birthdays (Manager / HR / Admin scope only) */}
                    {isHRPlus && notif.upcomingBirthdays.length > 0 && (
                      <div>
                        <SectionLabel>🎂 {isManager ? 'Department Birthdays' : 'Upcoming Birthdays'}</SectionLabel>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {notif.upcomingBirthdays.map((emp) => (
                            <NotifRow
                              key={emp._id}
                              icon={Cake}
                              iconColor={emp.isToday ? 'var(--success)' : 'var(--primary-accent)'}
                              title={`${emp.firstName} ${emp.lastName}`}
                              subtitle={emp.department?.name || emp.birthdayDate}
                              tag={emp.isToday ? '🎉 TODAY' : 'SOON'}
                              tagColor={emp.isToday ? 'var(--success)' : 'var(--info)'}
                              onClick={() => { setShowDropdown(false); navigate('/employees'); }}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Work Anniversaries (Manager / HR / Admin scope only) */}
                    {isHRPlus && notif.workAnniversaries.length > 0 && (
                      <div>
                        <SectionLabel icon={Gift}>{isManager ? 'Department Anniversaries' : 'Work Anniversaries'}</SectionLabel>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {notif.workAnniversaries.map((emp) => (
                            <NotifRow
                              key={emp._id}
                              icon={Gift}
                              iconColor="var(--info)"
                              title={`${emp.firstName} ${emp.lastName}`}
                              subtitle={`${emp.yearsCompleted} year${emp.yearsCompleted !== 1 ? 's' : ''} at the company`}
                              tag="MILESTONE"
                              tagColor="var(--info)"
                              onClick={() => { setShowDropdown(false); navigate('/employees'); }}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Smart Suggestions (clickable) */}
                    {suggestions.length > 0 && (
                      <div>
                        <SectionLabel icon={Zap}>Smart Suggestions</SectionLabel>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {suggestions.map((s) => {
                            const resolvedSColor = resolveColor(s.color);
                            return (
                              <div
                                key={s.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => { setShowDropdown(false); navigate(s.route); }}
                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { setShowDropdown(false); navigate(s.route); } }}
                                style={{
                                  display: 'flex', alignItems: 'center', gap: '0.6rem',
                                  padding: '0.5rem 0.75rem', borderRadius: 10,
                                  background: `${resolvedSColor}0d`, border: `1px solid ${resolvedSColor}25`,
                                  cursor: 'pointer',
                                }}
                              >
                                <s.icon size={13} style={{ color: s.color, flexShrink: 0 }} />
                                <span style={{ fontSize: '0.73rem', fontWeight: 500, color: s.color, flex: 1 }}>
                                  {s.text}
                                </span>
                                <ChevronRight size={12} style={{ color: s.color, opacity: 0.8, flexShrink: 0 }} />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* HR Announcements (clickable) */}
                    <div>
                      <SectionLabel icon={Megaphone}>HR Announcements</SectionLabel>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                        {[
                          { id: 1, text: 'Clock in before 09:30 AM daily', type: 'warning', route: '/attendance' },
                          { id: 2, text: 'Submit leave requests 3 days in advance', type: 'info', route: '/leaves' },
                          { id: 3, text: 'Monthly performance review — 3rd week', type: 'info', route: '/performance' },
                        ].map((a) => (
                          <div
                            key={a.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => { setShowDropdown(false); navigate(a.route); }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { setShowDropdown(false); navigate(a.route); } }}
                            style={{
                              padding: '0.48rem 0.75rem', borderRadius: 9,
                              background: a.type === 'warning' ? 'var(--warning-bg)' : 'var(--info-bg)',
                              border: `1px solid ${a.type === 'warning' ? 'rgba(255,177,25,0.2)' : 'rgba(0,188,212,0.2)'}`,
                              fontSize: '0.73rem', fontWeight: 500,
                              color: a.type === 'warning' ? 'var(--warning)' : 'var(--info)',
                              display: 'flex', alignItems: 'center', gap: '0.45rem',
                              cursor: 'pointer',
                            }}
                          >
                            <Megaphone size={11} style={{ flexShrink: 0 }} />
                            <span style={{ flex: 1 }}>{a.text}</span>
                            <ChevronRight size={12} style={{ opacity: 0.7, flexShrink: 0 }} />
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* All-clear */}
                    {totalCount === 0 && notif.newLeaveRequests?.length === 0 && (
                      <div style={{
                        textAlign: 'center', padding: '1.2rem 0',
                        color: 'var(--text-secondary)', fontSize: '0.8rem',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem',
                      }}>
                        <ShieldCheck size={26} style={{ color: 'var(--success)', opacity: 0.75 }} />
                        All clear — no pending notifications
                      </div>
                    )}
                  </div>

                  {/* ── Panel Footer ── */}
                  <div style={{
                    padding: '0.6rem 1rem',
                    borderTop: '1px solid var(--border-color)',
                    borderRadius: '0 0 18px 18px',
                    background: 'linear-gradient(135deg, transparent, rgba(103,119,239,0.04))',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  }}>
                    <span style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Clock size={9} />
                      {connectionStatus === 'live' ? 'Pushed every 10s via SSE' : 'Polling every 10s'}
                    </span>
                    <span style={{ fontSize: '0.65rem', color: 'var(--primary-accent)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 3 }}>
                      <ShieldCheck size={10} /> {isHRPlus ? (isManager ? 'Department Scope' : 'Organization Portal') : 'Personal Alerts'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Quick User Profile chip */}
          {user && (
            <button
              onClick={() => navigate('/profile')}
              className="navbar-profile-btn"
              style={{
                display: 'flex', alignItems: 'center', gap: '0.55rem',
                background: 'var(--bg-primary)', border: '1px solid var(--border-color)',
                borderRadius: '10px', padding: '0.3rem 0.65rem', cursor: 'pointer',
                transition: 'all 0.2s', flexShrink: 0
              }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--primary-accent)'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border-color)'; }}
              title="View Corporate Profile"
            >
              <div style={{
                width: 28, height: 28, borderRadius: '50%',
                background: 'linear-gradient(135deg, var(--primary-accent), #818cf8)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: '#fff', fontSize: '0.75rem', fontWeight: 800, flexShrink: 0,
                overflow: 'hidden'
              }}>
                {user?.employee?.profileImage ? (
                  <img src={user.employee.profileImage} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                  (user?.username || 'U')[0].toUpperCase()
                )}
              </div>
              <span className="navbar-user-name" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-primary)', maxWidth: '90px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {user?.username || 'Profile'}
              </span>
            </button>
          )}

          {/* Role badge */}
          <span className="navbar-role-badge" style={{
            fontSize: '0.72rem',
            fontWeight: 700,
            padding: '0.35rem 0.8rem',
            borderRadius: '8px',
            background: currentRole.bg,
            color: currentRole.color,
            border: `1px solid ${currentRole.border}`,
            letterSpacing: '0.04em',
            flexShrink: 0
          }}>
            {currentRole.label}
          </span>
        </div>
      </header>

      {/* ── Notification Request / Action Preview Modal ── */}
      {previewItem && createPortal(
        <div
          className="modal-overlay"
          onClick={(e) => { if (e.target === e.currentTarget && !previewBusy) setPreviewItem(null); }}
          style={{
            position: 'fixed', inset: 0, zIndex: 99999,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(6px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div className="card" style={{ width: '100%', maxWidth: '480px', padding: '1.5rem', borderRadius: '16px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.45)' }}>
            {(() => {
              const { kind, item } = previewItem;
              const isLeave = kind === 'leave';
              const isCorrection = kind === 'correction';
              const isTask = kind === 'blocked_task' || kind === 'review_task' || kind === 'my_task';
              const empObj = isTask ? item.assignedTo : item.employee;
              const empName = empObj?.firstName ? `${empObj.firstName} ${empObj.lastName || ''}`.trim() : 'Employee';
              const targetRoute = isLeave ? '/leaves' : isCorrection ? '/attendance' : `/tasks?taskId=${item._id}`;

              return (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800 }}>
                      {isLeave ? 'Leave Request Details' : isCorrection ? 'Attendance Correction Request' : 'Task Notification Details'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => !previewBusy && setPreviewItem(null)}
                      style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderRadius: '8px', width: '30px', height: '30px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}
                    >
                      <X size={15} />
                    </button>
                  </div>

                  {previewError && (
                    <div className="alert alert-danger" style={{ marginBottom: '0.85rem', fontSize: '0.8rem' }}>
                      <AlertCircle size={14} /> {previewError}
                    </div>
                  )}

                  <div style={{ padding: '0.9rem', borderRadius: '12px', background: 'var(--bg-primary)', border: '1px solid var(--border-color)', fontSize: '0.84rem', display: 'flex', flexDirection: 'column', gap: '0.45rem', marginBottom: '1.15rem' }}>
                    <div><strong>Employee:</strong> {empName} {empObj?.employeeId ? `(${empObj.employeeId})` : ''}</div>
                    <div><strong>Status:</strong> {item.status}</div>

                    {isLeave && (
                      <>
                        <div><strong>Leave Type:</strong> {item.leaveType}</div>
                        <div><strong>Dates:</strong> {new Date(item.startDate).toLocaleDateString('en-IN')} – {new Date(item.endDate).toLocaleDateString('en-IN')}</div>
                        <div><strong>Reason:</strong> {item.reason}</div>
                      </>
                    )}

                    {isCorrection && (
                      <>
                        <div><strong>Date:</strong> {new Date(item.date).toLocaleDateString('en-IN')}</div>
                        <div><strong>Type:</strong> {item.requestType || 'Correction'}</div>
                        <div><strong>Reason:</strong> {item.reason}</div>
                      </>
                    )}

                    {isTask && (
                      <>
                        <div><strong>Task:</strong> {item.taskCode ? `${item.taskCode} · ` : ''}{item.title}</div>
                        <div><strong>Priority:</strong> {item.priority} · <strong>Progress:</strong> {item.progress || 0}%</div>
                        {item.blockerReason && <div style={{ color: '#ef4444' }}><strong>Blocker:</strong> {item.blockerReason}</div>}
                        {item.reviewFeedback && <div style={{ color: '#d97706' }}><strong>Feedback:</strong> {item.reviewFeedback}</div>}
                      </>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {isHRPlus && isLeave && item.status === 'Pending' && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.35)' }}
                          disabled={previewBusy}
                          onClick={() => handleQuickAction('leave', item._id, 'Rejected')}
                        >
                          <X size={14} /> Reject
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ background: '#10b981', borderColor: '#10b981' }}
                          disabled={previewBusy}
                          onClick={() => handleQuickAction('leave', item._id, 'Approved')}
                        >
                          <Check size={14} /> Approve
                        </button>
                      </>
                    )}

                    {isHRPlus && isCorrection && item.status === 'Pending' && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.35)' }}
                          disabled={previewBusy}
                          onClick={() => handleQuickAction('correction', item._id, 'Rejected')}
                        >
                          <X size={14} /> Reject
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ background: '#10b981', borderColor: '#10b981' }}
                          disabled={previewBusy}
                          onClick={() => handleQuickAction('correction', item._id, 'Approved')}
                        >
                          <Check size={14} /> Approve
                        </button>
                      </>
                    )}

                    {isHRPlus && kind === 'blocked_task' && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ background: '#f59e0b', borderColor: '#f59e0b' }}
                        disabled={previewBusy}
                        onClick={() => handleQuickAction('blocked_task', item._id, 'resolve_blocker')}
                      >
                        <Check size={14} /> Resolve Blocker
                      </button>
                    )}

                    {isHRPlus && kind === 'review_task' && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ background: '#10b981', borderColor: '#10b981' }}
                        disabled={previewBusy}
                        onClick={() => handleQuickAction('review_task', item._id, 'approve')}
                      >
                        <Check size={14} /> Approve (100%)
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        setPreviewItem(null);
                        navigate(targetRoute);
                      }}
                    >
                      <ExternalLink size={14} /> Open Page
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default Navbar;
