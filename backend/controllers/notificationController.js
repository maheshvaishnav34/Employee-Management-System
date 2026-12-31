const Employee = require('../models/Employee');
const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const AttendanceRegularization = require('../models/AttendanceRegularization');
const Task = require('../models/Task');
const ChatMessage = require('../models/ChatMessage');
const User = require('../models/User');
const { getMidnightDate } = require('../utils/attendanceHelper');
const { resolveLinkedEmployee, resolveManagerContext } = require('../utils/orgHelper');

// Active SSE client senders keyed by userId string
const sseClients = new Map();

const registerSseClient = (userId, sendFn) => {
  const key = String(userId);
  if (!sseClients.has(key)) {
    sseClients.set(key, new Set());
  }
  sseClients.get(key).add(sendFn);
};

const unregisterSseClient = (userId, sendFn) => {
  const key = String(userId);
  const clients = sseClients.get(key);
  if (!clients) return;
  clients.delete(sendFn);
  if (clients.size === 0) {
    sseClients.delete(key);
  }
};

const pushNotificationToUser = async (userId) => {
  const key = String(userId);
  const clients = sseClients.get(key);
  if (!clients || clients.size === 0) return;

  const user = await User.findById(userId).select('-password').lean();
  if (!user) return;

  const payload = await buildNotificationPayload(user);
  for (const sendFn of clients) {
    try {
      sendFn('notification', payload);
    } catch (err) {
      console.error('[SSE] Push error:', err.message);
    }
  }
};

const buildCelebrations = (employeeList, now) => {
  const todayMonth = now.getMonth() + 1;
  const todayDay = now.getDate();
  const todayMidnightLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const upcomingBirthdays = (employeeList || [])
    .filter((emp) => {
      if (!emp.dateOfBirth) return false;
      const dob = new Date(emp.dateOfBirth);
      const bMonth = dob.getMonth() + 1;
      const bDay = dob.getDate();
      const upcoming = new Date(now.getFullYear(), bMonth - 1, bDay);
      if (upcoming < todayMidnightLocal) {
        upcoming.setFullYear(now.getFullYear() + 1);
      }
      const diff = (upcoming - todayMidnightLocal) / (1000 * 60 * 60 * 24);
      return diff >= 0 && diff <= 7;
    })
    .map((emp) => ({
      _id: emp._id,
      firstName: emp.firstName,
      lastName: emp.lastName,
      department: emp.department,
      birthdayDate: new Date(emp.dateOfBirth).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }),
      isToday:
        new Date(emp.dateOfBirth).getMonth() + 1 === todayMonth &&
        new Date(emp.dateOfBirth).getDate() === todayDay,
    }));

  const workAnniversaries = (employeeList || [])
    .filter((emp) => {
      if (emp.status !== 'Active' || !emp.joiningDate) return false;
      const jd = new Date(emp.joiningDate);
      return jd.getMonth() + 1 === todayMonth && jd.getDate() >= todayDay;
    })
    .map((emp) => ({
      _id: emp._id,
      firstName: emp.firstName,
      lastName: emp.lastName,
      department: emp.department,
      yearsCompleted: now.getFullYear() - new Date(emp.joiningDate).getFullYear(),
    }))
    .slice(0, 5);

  return { upcomingBirthdays, workAnniversaries };
};

// Compute strictly role- and user-isolated notification payload (shared by REST + SSE)
const buildNotificationPayload = async (user) => {
  const now = new Date();
  const role = user?.role || 'employee';
  const since24h = new Date(now - 24 * 60 * 60 * 1000);

  const emptyPayload = {
    scope: role,
    pendingLeaves: 0,
    pendingLeaveList: [],
    newLeaveRequests: [],
    pendingCorrections: 0,
    pendingCorrectionList: [],
    blockedTasks: 0,
    blockedTaskList: [],
    reviewTasks: 0,
    reviewTaskList: [],
    myTaskAlerts: [],
    unreadChatCount: 0,
    unreadChatMessages: [],
    attendanceRate: 0,
    todayPresent: 0,
    todayAbsent: 0,
    totalEmployees: 0,
    activeEmployees: 0,
    upcomingBirthdays: [],
    workAnniversaries: [],
    timestamp: now.toISOString(),
  };

  if (!user) return emptyPayload;

  const [unreadChatCount, unreadChatMessages] = await Promise.all([
    ChatMessage.countDocuments({
      recipient: user._id,
      isRead: false,
      isGlobalChannel: false,
    }),
    ChatMessage.find({
      recipient: user._id,
      isRead: false,
      isGlobalChannel: false,
    })
      .populate('sender', 'username email role')
      .sort({ createdAt: -1 })
      .limit(5)
      .lean(),
  ]);

  const basePayload = {
    ...emptyPayload,
    unreadChatCount,
    unreadChatMessages,
  };

  // ── 1. EMPLOYEE: Strictly own leaves, own corrections, own task updates ONLY ──
  if (role === 'employee') {
    const emp = await resolveLinkedEmployee(user);
    if (!emp) return basePayload;

    const [empLeaves, empPendingLeaveCount, empRegs, empPendingRegCount, empTasks] = await Promise.all([
      LeaveRequest.find({ employee: emp._id })
        .populate('employee', 'firstName lastName employeeId designation')
        .sort({ updatedAt: -1, appliedDate: -1 })
        .limit(5)
        .lean(),
      LeaveRequest.countDocuments({ employee: emp._id, status: 'Pending' }),
      AttendanceRegularization.find({ employee: emp._id })
        .populate('employee', 'firstName lastName employeeId designation')
        .sort({ updatedAt: -1, createdAt: -1 })
        .limit(5)
        .lean(),
      AttendanceRegularization.countDocuments({ employee: emp._id, status: 'Pending' }),
      Task.find({
        assignedTo: emp._id,
        status: { $in: ['Assigned', 'Pending', 'In Progress', 'Blocked', 'Ready for Review'] },
      })
        .populate('assignedTo', 'firstName lastName employeeId designation')
        .populate('reportingManager', 'firstName lastName')
        .sort({ updatedAt: -1 })
        .limit(5)
        .lean(),
    ]);

    const myTaskAlerts = empTasks.filter(
      (t) =>
        ['Assigned', 'Pending', 'Blocked', 'Ready for Review'].includes(t.status) ||
        Boolean(t.reviewFeedback)
    );

    return {
      ...basePayload,
      scope: 'employee',
      pendingLeaves: empPendingLeaveCount,
      pendingLeaveList: empLeaves,
      pendingCorrections: empPendingRegCount,
      pendingCorrectionList: empRegs,
      myTaskAlerts,
      timestamp: now.toISOString(),
    };
  }

  // ── 2. MANAGER: Strictly scoped to own managed department(s) + own assigned tasks ──
  if (role === 'manager') {
    const ctx = await resolveManagerContext(user);
    const scopedIds = ctx.employeeIds || [];
    if (!ctx.mgrEmp || scopedIds.length === 0) return emptyPayload;

    const empScopeFilter = { employee: { $in: scopedIds } };
    const taskScopeFilter = {
      $or: [
        { assignedTo: { $in: scopedIds } },
        { assignedBy: user._id },
        { reportingManager: ctx.mgrEmp._id },
      ],
    };

    const [
      deptEmployees,
      todayPresentCount,
      pendingLeaves,
      newLeaveRequests,
      pendingLeaveList,
      pendingCorrections,
      pendingCorrectionList,
      blockedTasks,
      blockedTaskList,
      reviewTasks,
      reviewTaskList,
    ] = await Promise.all([
      Employee.find({ _id: { $in: scopedIds } })
        .select('firstName lastName dateOfBirth joiningDate status department')
        .populate('department', 'name')
        .lean(),
      Attendance.countDocuments({ employee: { $in: scopedIds }, date: getMidnightDate(now) }),
      LeaveRequest.countDocuments({ ...empScopeFilter, status: 'Pending' }),
      LeaveRequest.find({ ...empScopeFilter, status: 'Pending', appliedDate: { $gte: since24h } })
        .populate('employee', 'firstName lastName employeeId designation')
        .sort({ appliedDate: -1 })
        .limit(5)
        .lean(),
      LeaveRequest.find({ ...empScopeFilter, status: 'Pending' })
        .populate('employee', 'firstName lastName employeeId designation')
        .sort({ appliedDate: -1 })
        .limit(5)
        .lean(),
      AttendanceRegularization.countDocuments({ ...empScopeFilter, status: 'Pending' }),
      AttendanceRegularization.find({ ...empScopeFilter, status: 'Pending' })
        .populate('employee', 'firstName lastName employeeId designation')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      Task.countDocuments({ ...taskScopeFilter, status: 'Blocked' }),
      Task.find({ ...taskScopeFilter, status: 'Blocked' })
        .populate('assignedTo', 'firstName lastName employeeId designation')
        .populate('department', 'name')
        .sort({ blockerReportedAt: -1, updatedAt: -1 })
        .limit(5)
        .lean(),
      Task.countDocuments({ ...taskScopeFilter, status: 'Ready for Review' }),
      Task.find({ ...taskScopeFilter, status: 'Ready for Review' })
        .populate('assignedTo', 'firstName lastName employeeId designation')
        .populate('department', 'name')
        .sort({ submittedForReviewAt: -1, updatedAt: -1 })
        .limit(5)
        .lean(),
    ]);

    const totalEmployees = deptEmployees.length;
    const activeEmployees = deptEmployees.filter((e) => e.status === 'Active').length;
    const attendanceRate = activeEmployees > 0
      ? Math.round((todayPresentCount / activeEmployees) * 100)
      : 0;
    const todayAbsent = Math.max(0, activeEmployees - todayPresentCount);
    const { upcomingBirthdays, workAnniversaries } = buildCelebrations(deptEmployees, now);

    return {
      ...basePayload,
      scope: 'manager',
      pendingLeaves,
      pendingLeaveList,
      newLeaveRequests,
      pendingCorrections,
      pendingCorrectionList,
      blockedTasks,
      blockedTaskList,
      reviewTasks,
      reviewTaskList,
      attendanceRate,
      todayPresent: todayPresentCount,
      todayAbsent,
      totalEmployees,
      activeEmployees,
      upcomingBirthdays,
      workAnniversaries,
      timestamp: now.toISOString(),
    };
  }

  // ── 3. HR & SUPER ADMIN: Organization HR / Full Admin Scope ──
  const hrEmp = role === 'hr' ? await resolveLinkedEmployee(user) : null;
  const taskScopeFilter =
    role === 'hr'
      ? {
          $or: [
            { assignedBy: user._id },
            ...(hrEmp ? [{ assignedTo: hrEmp._id }, { reportingManager: hrEmp._id }] : []),
          ],
        }
      : {};

  const [
    allEmployees,
    todayPresentCount,
    pendingLeaves,
    newLeaveRequests,
    pendingLeaveList,
    pendingCorrections,
    pendingCorrectionList,
    blockedTasks,
    blockedTaskList,
    reviewTasks,
    reviewTaskList,
  ] = await Promise.all([
    Employee.find({})
      .select('firstName lastName dateOfBirth joiningDate status department')
      .populate('department', 'name')
      .lean(),
    Attendance.countDocuments({ date: getMidnightDate(now) }),
    LeaveRequest.countDocuments({ status: 'Pending' }),
    LeaveRequest.find({ status: 'Pending', appliedDate: { $gte: since24h } })
      .populate('employee', 'firstName lastName employeeId designation')
      .sort({ appliedDate: -1 })
      .limit(5)
      .lean(),
    LeaveRequest.find({ status: 'Pending' })
      .populate('employee', 'firstName lastName employeeId designation')
      .sort({ appliedDate: -1 })
      .limit(5)
      .lean(),
    AttendanceRegularization.countDocuments({ status: 'Pending' }),
    AttendanceRegularization.find({ status: 'Pending' })
      .populate('employee', 'firstName lastName employeeId designation')
      .sort({ createdAt: -1 })
      .limit(5)
      .lean(),
    Task.countDocuments({ ...taskScopeFilter, status: 'Blocked' }),
    Task.find({ ...taskScopeFilter, status: 'Blocked' })
      .populate('assignedTo', 'firstName lastName employeeId designation')
      .populate('department', 'name')
      .sort({ blockerReportedAt: -1, updatedAt: -1 })
      .limit(5)
      .lean(),
    Task.countDocuments({ ...taskScopeFilter, status: 'Ready for Review' }),
    Task.find({ ...taskScopeFilter, status: 'Ready for Review' })
      .populate('assignedTo', 'firstName lastName employeeId designation')
      .populate('department', 'name')
      .sort({ submittedForReviewAt: -1, updatedAt: -1 })
      .limit(5)
      .lean(),
  ]);

  const totalEmployees = allEmployees.length;
  const activeEmployees = allEmployees.filter((e) => e.status === 'Active').length;
  const attendanceRate = activeEmployees > 0
    ? Math.round((todayPresentCount / activeEmployees) * 100)
    : 0;
  const todayAbsent = Math.max(0, activeEmployees - todayPresentCount);
  const { upcomingBirthdays, workAnniversaries } = buildCelebrations(allEmployees, now);

  return {
    ...basePayload,
    scope: role,
    pendingLeaves,
    pendingLeaveList,
    newLeaveRequests,
    pendingCorrections,
    pendingCorrectionList,
    blockedTasks,
    blockedTaskList,
    reviewTasks,
    reviewTaskList,
    attendanceRate,
    todayPresent: todayPresentCount,
    todayAbsent,
    totalEmployees,
    activeEmployees,
    upcomingBirthdays,
    workAnniversaries,
    timestamp: now.toISOString(),
  };
};

// GET /api/notifications/data
const getNotificationData = async (req, res, next) => {
  try {
    const payload = await buildNotificationPayload(req.user);
    res.json({ success: true, data: payload });
  } catch (err) {
    next(err);
  }
};

// GET /api/notifications/stream
const streamNotifications = async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (eventName, data) => {
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  registerSseClient(req.user._id, send);

  try {
    const payload = await buildNotificationPayload(req.user);
    send('notification', payload);
  } catch (err) {
    console.error('[SSE] Initial payload error:', err.message);
  }

  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 15000);

  const dataInterval = setInterval(async () => {
    try {
      const payload = await buildNotificationPayload(req.user);
      send('notification', payload);
    } catch (err) {
      console.error('[SSE] Interval payload error:', err.message);
    }
  }, 10000);

  res.write('retry: 5000\n\n');

  let serverlessTimer = null;
  const cleanup = () => {
    unregisterSseClient(req.user._id, send);
    clearInterval(heartbeat);
    clearInterval(dataInterval);
    if (serverlessTimer) clearTimeout(serverlessTimer);
  };

  if (process.env.VERCEL) {
    serverlessTimer = setTimeout(() => {
      cleanup();
      if (!res.writableEnded) res.end();
    }, 50000);
  }

  req.on('close', cleanup);
};

module.exports = { getNotificationData, streamNotifications, pushNotificationToUser };
