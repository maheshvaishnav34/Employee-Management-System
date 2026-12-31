const Task = require('../models/Task');
const Employee = require('../models/Employee');
const Department = require('../models/Department');
const AuditLog = require('../models/AuditLog');
const { resolveLinkedEmployee, resolveManagerContext, isTargetEmployeeInManagerScope } = require('../utils/orgHelper');

const TASK_POPULATE = [
  {
    path: 'assignedTo',
    select: 'firstName lastName employeeId designation department',
    populate: { path: 'department', select: 'name' },
  },
  { path: 'assignedBy', select: 'username email role' },
  { path: 'reportingManager', select: 'firstName lastName employeeId designation' },
  { path: 'department', select: 'name' },
  { path: 'reviewedBy', select: 'username email role' },
  { path: 'blockerResolvedBy', select: 'username email role' },
];

const populateTaskById = (id) => Task.findById(id).populate(TASK_POPULATE);

const generateNextTaskCode = async () => {
  const existing = await Task.find({ taskCode: /^TASK-\d+$/i })
    .select('taskCode')
    .lean();
  let maxNum = 1000;
  for (const t of existing) {
    const num = parseInt(String(t.taskCode).replace(/^TASK-/i, ''), 10);
    if (Number.isFinite(num) && num > maxNum) maxNum = num;
  }
  return `TASK-${maxNum + 1}`;
};

const getActorInfo = async (user) => {
  const emp = await resolveLinkedEmployee(user);
  const fullName = emp
    ? `${emp.firstName} ${emp.lastName || ''}`.trim()
    : user.username || user.email || 'User';
  return {
    actor: user._id,
    actorName: fullName,
    actorRole: user.role,
  };
};

const logTaskAudit = async (user, action, targetId, details) => {
  try {
    await AuditLog.create({
      action,
      entity: 'Task',
      entityId: targetId,
      performedBy: user._id,
      details,
    });
  } catch {
    // Non-blocking audit log
  }
};

const buildTaskFilterQuery = async (req, forcedScope = null) => {
  const query = {};
  const scope = forcedScope || (req.query.scope === 'my' ? 'employee' : req.user.role);

  if (scope === 'employee') {
    const emp = await resolveLinkedEmployee(req.user);
    if (!emp) return { empty: true, query };
    query.assignedTo = emp._id;
  } else {
    // Strict visibility: only the Assigning Manager (assignedBy) or Assigned Employee (assignedTo)
    const emp = await resolveLinkedEmployee(req.user);
    query.$or = [
      { assignedBy: req.user._id },
      ...(emp ? [{ assignedTo: emp._id }] : []),
    ];
  }

  if (req.query.status) {
    if (req.query.status === 'Assigned') {
      query.status = { $in: ['Assigned', 'Pending'] };
    } else {
      query.status = req.query.status;
    }
  }
  if (req.query.priority) query.priority = req.query.priority;
  if (req.query.employeeId && req.user.role !== 'employee') {
    query.assignedTo = req.query.employeeId;
  }
  if (req.query.departmentId && req.user.role !== 'employee') {
    query.department = req.query.departmentId;
  }
  if (req.query.dueDate) {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    if (req.query.dueDate === 'overdue') {
      query.dueDate = { $lt: startOfToday };
      if (!query.status) query.status = { $nin: ['Completed', 'Cancelled'] };
    } else if (req.query.dueDate === 'today') {
      query.dueDate = { $gte: startOfToday, $lte: endOfToday };
    } else if (req.query.dueDate === 'upcoming') {
      query.dueDate = { $gt: endOfToday };
    }
  }

  return { empty: false, query };
};

// @desc    Get tasks with optional filters, sorting, and pagination
// @route   GET /api/tasks
// @access  Private
const getTasks = async (req, res, next) => {
  try {
    const { empty, query } = await buildTaskFilterQuery(req);
    if (empty) {
      return res.status(200).json({ success: true, count: 0, total: 0, page: 1, totalPages: 1, tasks: [] });
    }

    const sortFieldMap = {
      dueDate: 'dueDate',
      priority: 'priority',
      progress: 'progress',
      createdAt: 'createdAt',
      status: 'status',
    };
    const sortField = sortFieldMap[req.query.sortBy] || 'dueDate';
    const sortDir = req.query.sortOrder === 'desc' ? -1 : 1;

    const tasks = await Task.find(query)
      .populate(TASK_POPULATE)
      .sort({ [sortField]: sortDir, createdAt: -1 });

    const uniqueMap = new Map();
    tasks.forEach((t) => {
      if (t && t._id) uniqueMap.set(t._id.toString(), t);
    });
    let uniqueTasks = Array.from(uniqueMap.values());

    if (req.query.search && req.query.search.trim()) {
      const q = req.query.search.trim().toLowerCase();
      uniqueTasks = uniqueTasks.filter((t) => {
        const empName = `${t.assignedTo?.firstName || ''} ${t.assignedTo?.lastName || ''}`.toLowerCase();
        const hay = `${t.taskCode || ''} ${t.title || ''} ${t.description || ''} ${empName}`.toLowerCase();
        return hay.includes(q);
      });
    }

    const total = uniqueTasks.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10) || 20) : 0;
    const pagedTasks = limit > 0 ? uniqueTasks.slice((page - 1) * limit, page * limit) : uniqueTasks;
    const totalPages = limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1;

    res.status(200).json({
      success: true,
      count: pagedTasks.length,
      total,
      page,
      totalPages,
      tasks: pagedTasks,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get tasks assigned to logged-in employee
// @route   GET /api/tasks/my
// @access  Private
const getMyTasks = async (req, res, next) => {
  try {
    const { empty, query } = await buildTaskFilterQuery(req, 'employee');
    if (empty) return res.status(200).json({ success: true, count: 0, tasks: [] });

    const tasks = await Task.find(query)
      .populate(TASK_POPULATE)
      .sort({ dueDate: 1, createdAt: -1 });

    res.status(200).json({ success: true, count: tasks.length, tasks });
  } catch (error) {
    next(error);
  }
};

// @desc    Get tasks scoped for manager/HR/Admin review & monitoring
// @route   GET /api/tasks/manager
// @access  Private (Admin, HR, Manager)
const getManagerTasks = async (req, res, next) => {
  try {
    const { empty, query } = await buildTaskFilterQuery(req, 'manager');
    if (empty) return res.status(200).json({ success: true, count: 0, tasks: [] });

    const tasks = await Task.find(query)
      .populate(TASK_POPULATE)
      .sort({ dueDate: 1, createdAt: -1 });

    res.status(200).json({ success: true, count: tasks.length, tasks });
  } catch (error) {
    next(error);
  }
};

// @desc    Get activity timeline for a specific task
// @route   GET /api/tasks/:id/activity
// @access  Private
const getTaskActivity = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id).populate('assignedTo');
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });

    if (req.user.role === 'employee') {
      const emp = await resolveLinkedEmployee(req.user);
      if (!emp || String(task.assignedTo?._id || task.assignedTo) !== String(emp._id)) {
        return res.status(403).json({ success: false, message: 'Not authorized to view this task activity' });
      }
    } else if (req.user.role === 'manager') {
      const inScope = task.assignedTo
        ? await isTargetEmployeeInManagerScope(req.user, task.assignedTo)
        : false;
      if (!inScope && String(task.assignedBy) !== String(req.user._id)) {
        return res.status(403).json({ success: false, message: 'Not authorized outside your department' });
      }
    }

    res.status(200).json({
      success: true,
      taskCode: task.taskCode,
      activityTimeline: task.activityTimeline || [],
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create a task
// @route   POST /api/tasks
// @access  Private (Admin, HR, Manager)
const createTask = async (req, res, next) => {
  try {
    const { title, description, assignedTo, department, reportingManager, startDate, dueDate, priority, subtasks } = req.body;

    if (!title || !title.trim() || !assignedTo) {
      return res.status(400).json({ success: false, message: 'Title and assignedTo are required' });
    }

    const trimmedTitle = title.trim();
    const targetEmp = await Employee.findById(assignedTo).select('firstName lastName department status');
    if (!targetEmp) {
      return res.status(404).json({ success: false, message: 'Assigned employee not found' });
    }

    if (req.user.role === 'manager') {
      const inScope = await isTargetEmployeeInManagerScope(req.user, assignedTo);
      if (!inScope) {
        return res.status(403).json({ success: false, message: 'You can only assign tasks to employees in your department' });
      }
    }

    const escapedTitle = trimmedTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const recentDuplicate = await Task.findOne({
      title: { $regex: new RegExp(`^${escapedTitle}$`, 'i') },
      assignedTo,
      createdAt: { $gte: new Date(Date.now() - 30 * 1000) },
    }).populate(TASK_POPULATE);

    if (recentDuplicate) {
      return res.status(200).json({
        success: true,
        message: 'Task already created recently',
        task: recentDuplicate,
      });
    }

    const activeDuplicate = await Task.findOne({
      title: { $regex: new RegExp(`^${escapedTitle}$`, 'i') },
      assignedTo,
      status: { $in: ['Assigned', 'Pending', 'In Progress', 'On Hold', 'Blocked', 'Ready for Review'] },
    });

    if (activeDuplicate) {
      return res.status(400).json({
        success: false,
        message: `Task "${trimmedTitle}" is already assigned to this employee and is currently active.`,
      });
    }

    const resolvedDeptId = department || targetEmp.department || undefined;
    let resolvedReportingMgrId = reportingManager || undefined;
    if (!resolvedReportingMgrId && resolvedDeptId) {
      const deptDoc = await Department.findById(resolvedDeptId).select('manager').lean();
      if (deptDoc?.manager) resolvedReportingMgrId = deptDoc.manager;
    }
    if (!resolvedReportingMgrId) {
      const actorEmp = await resolveLinkedEmployee(req.user);
      if (actorEmp) resolvedReportingMgrId = actorEmp._id;
    }

    const taskCode = await generateNextTaskCode();
    const actor = await getActorInfo(req.user);

    const normalizedSubtasks = Array.isArray(subtasks)
      ? subtasks
          .map((s) => (typeof s === 'string' ? s.trim() : String(s?.title || '').trim()))
          .filter(Boolean)
          .map((t) => ({ title: t, completed: false }))
      : [];

    const task = await Task.create({
      taskCode,
      title: trimmedTitle,
      description: description || '',
      assignedTo,
      assignedBy: req.user._id,
      reportingManager: resolvedReportingMgrId,
      department: resolvedDeptId,
      startDate: startDate || undefined,
      dueDate: dueDate || undefined,
      priority: priority || 'Medium',
      status: 'Assigned',
      progress: 0,
      subtasks: normalizedSubtasks,
      activityTimeline: [
        {
          action: 'Task Created & Assigned',
          ...actor,
          note: `Assigned to ${targetEmp.firstName} ${targetEmp.lastName || ''}`.trim(),
          previousStatus: '',
          newStatus: 'Assigned',
          progress: 0,
          timestamp: new Date(),
        },
      ],
    });

    await logTaskAudit(req.user, 'CREATE_TASK', task._id, `${taskCode}: ${trimmedTitle}`);

    const populated = await populateTaskById(task._id);
    res.status(201).json({ success: true, task: populated });
  } catch (error) {
    next(error);
  }
};

// @desc    Perform lifecycle action on a task
// @route   POST /api/tasks/:id/action
// @access  Private
const performTaskAction = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id).populate('assignedTo');
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });

    const { action, progress, reason, feedback, note } = req.body;
    if (!action) {
      return res.status(400).json({ success: false, message: 'Action is required' });
    }

    const isEmployee = req.user.role === 'employee';
    const isManager = req.user.role === 'manager';
    const isAdminOrHR = ['admin', 'hr'].includes(req.user.role);

    const emp = await resolveLinkedEmployee(req.user);
    const isAssignedEmployee = Boolean(emp && String(task.assignedTo?._id || task.assignedTo) === String(emp._id));
    const isAssigner = String(task.assignedBy) === String(req.user._id);

    if (isEmployee) {
      if (!isAssignedEmployee) {
        return res.status(403).json({ success: false, message: 'Not authorized to act on this task' });
      }
    } else if (!isAssigner && !isAssignedEmployee) {
      return res.status(403).json({ success: false, message: 'Only the assigning manager or assigned employee can access this task' });
    }

    const employeeOnlyActions = ['start', 'hold', 'resume'];
    if (employeeOnlyActions.includes(action) && !isAssignedEmployee) {
      return res.status(403).json({
        success: false,
        message: 'Only the assigned employee can Start, Pause (Hold), or Resume this task.',
      });
    }

    const managerActions = ['resolve_blocker', 'approve', 'request_changes', 'reopen'];
    if (managerActions.includes(action) && isEmployee) {
      return res.status(403).json({
        success: false,
        message: 'Only authorized managers, HR, or admins can perform this review action.',
      });
    }

    if (task.status === 'Completed' && action !== 'reopen') {
      return res.status(400).json({
        success: false,
        message: 'Completed tasks are locked and cannot be modified unless reopened by a manager.',
      });
    }

    const actor = await getActorInfo(req.user);
    const prevStatus = task.status === 'Pending' ? 'Assigned' : task.status;
    let timelineAction = '';
    let timelineNote = '';

    switch (action) {
      case 'start': {
        if (!['Assigned', 'Pending'].includes(task.status)) {
          return res.status(400).json({ success: false, message: 'Only Assigned tasks can be started.' });
        }
        task.status = 'In Progress';
        timelineAction = 'Task Started';
        timelineNote = 'Employee started working on the task.';
        break;
      }

      case 'progress': {
        if (task.status !== 'In Progress') {
          return res.status(400).json({ success: false, message: 'Progress can only be updated while task is In Progress.' });
        }
        const parsed = Number(progress);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
          return res.status(400).json({ success: false, message: 'Progress must be between 0 and 100.' });
        }
        if (parsed > 90 && (isEmployee || !isAdminOrHR)) {
          return res.status(400).json({
            success: false,
            message: 'Progress above 90% requires submitting for manager review. Employees cannot set 100% directly.',
          });
        }
        task.progress = Math.round(parsed);
        timelineAction = 'Progress Updated';
        timelineNote = note?.trim() || `Progress updated to ${task.progress}%`;
        break;
      }

      case 'hold': {
        if (task.status !== 'In Progress') {
          return res.status(400).json({ success: false, message: 'Only In Progress tasks can be placed On Hold.' });
        }
        task.status = 'On Hold';
        timelineAction = 'Put On Hold';
        timelineNote = reason?.trim() || note?.trim() || `Task paused at ${task.progress}%`;
        break;
      }

      case 'resume': {
        if (task.status !== 'On Hold') {
          return res.status(400).json({ success: false, message: 'Only On Hold tasks can be resumed.' });
        }
        task.status = 'In Progress';
        timelineAction = 'Task Resumed';
        timelineNote = note?.trim() || `Resumed at ${task.progress}%`;
        break;
      }

      case 'toggle_subtask': {
        const { subtaskId } = req.body;
        if (!subtaskId) {
          return res.status(400).json({ success: false, message: 'subtaskId is required.' });
        }
        const sub = task.subtasks.id(subtaskId);
        if (!sub) {
          return res.status(404).json({ success: false, message: 'Sub-task not found.' });
        }
        sub.completed = !sub.completed;
        sub.completedAt = sub.completed ? new Date() : null;
        sub.completedBy = sub.completed ? req.user._id : null;

        const total = task.subtasks.length;
        const done = task.subtasks.filter((s) => s.completed).length;
        task.progress = total > 0 ? Math.round((done / total) * 100) : task.progress;

        timelineAction = sub.completed ? 'Sub-Task Completed' : 'Sub-Task Reopened';
        timelineNote = `"${sub.title}" (${done}/${total} done · ${task.progress}%)`;
        break;
      }

      case 'block': {
        if (!['In Progress', 'On Hold'].includes(task.status)) {
          return res.status(400).json({ success: false, message: 'Blockers can only be reported on In Progress or On Hold tasks.' });
        }
        if (!reason || !reason.trim()) {
          return res.status(400).json({ success: false, message: 'Please provide a reason when reporting a blocker.' });
        }
        const now = new Date();
        const blockerId = `BLK-${(task.blockers?.length || 0) + 101}`;
        task.status = 'Blocked';
        task.blockerReason = reason.trim();
        task.blockerReportedAt = now;
        task.blockerReportedBy = req.user._id;
        task.blockerResolvedAt = undefined;
        task.blockerResolutionNote = '';
        task.blockers.push({
          blockerId,
          reportedBy: req.user._id,
          reportedByName: actor.actorName,
          description: reason.trim(),
          reportedAt: now,
          resolutionStatus: 'Open',
        });
        timelineAction = 'Blocker Reported';
        timelineNote = `[${blockerId}] ${reason.trim()}`;
        break;
      }

      case 'resolve_blocker': {
        if (task.status !== 'Blocked') {
          return res.status(400).json({ success: false, message: 'Only Blocked tasks can have blockers resolved.' });
        }
        const now = new Date();
        const resNote = note?.trim() || 'Blocker resolved by manager.';
        task.status = 'In Progress';
        task.blockerResolvedAt = now;
        task.blockerResolvedBy = req.user._id;
        task.blockerResolutionNote = resNote;
        const openBlocker = [...(task.blockers || [])].reverse().find((b) => b.resolutionStatus === 'Open');
        if (openBlocker) {
          openBlocker.resolutionStatus = 'Resolved';
          openBlocker.managerComments = resNote;
          openBlocker.resolvedBy = req.user._id;
          openBlocker.resolvedByName = actor.actorName;
          openBlocker.resolvedAt = now;
        }
        timelineAction = 'Blocker Resolved';
        timelineNote = resNote;
        break;
      }

      case 'submit_review': {
        if (task.status !== 'In Progress') {
          return res.status(400).json({ success: false, message: 'Only In Progress tasks can be submitted for review.' });
        }
        if ((task.progress || 0) <= 0) {
          return res.status(400).json({ success: false, message: 'Please update task progress before submitting for review.' });
        }
        const now = new Date();
        task.status = 'Ready for Review';
        task.submittedForReviewAt = now;
        task.reviews.push({
          submittedBy: req.user._id,
          submittedByName: actor.actorName,
          submittedAt: now,
          status: 'Pending',
          progressAtReview: task.progress,
        });
        timelineAction = 'Submitted for Review';
        timelineNote = note?.trim() || `Submitted at ${task.progress}% for manager approval.`;
        break;
      }

      case 'approve': {
        if (task.status !== 'Ready for Review') {
          return res.status(400).json({ success: false, message: 'Only tasks Ready for Review can be approved.' });
        }
        const now = new Date();
        const approveNote = note?.trim() || 'Approved by manager.';
        task.status = 'Completed';
        task.progress = 100;
        task.completedAt = now;
        task.reviewedBy = req.user._id;
        task.reviewedAt = now;
        task.reviewFeedback = approveNote;
        const pendingRev = [...(task.reviews || [])].reverse().find((rv) => rv.status === 'Pending');
        if (pendingRev) {
          pendingRev.status = 'Approved';
          pendingRev.reviewedBy = req.user._id;
          pendingRev.reviewedByName = actor.actorName;
          pendingRev.reviewedAt = now;
          pendingRev.feedback = approveNote;
        }
        timelineAction = 'Approved & Completed';
        timelineNote = approveNote;
        break;
      }

      case 'request_changes': {
        if (task.status !== 'Ready for Review') {
          return res.status(400).json({ success: false, message: 'Changes can only be requested on tasks Ready for Review.' });
        }
        if (!feedback || !feedback.trim()) {
          return res.status(400).json({ success: false, message: 'Please provide feedback when requesting changes.' });
        }
        const now = new Date();
        const adjusted = progress !== undefined ? Math.min(90, Math.max(0, Math.round(Number(progress)))) : Math.min(80, task.progress || 80);
        task.status = 'In Progress';
        task.progress = Number.isFinite(adjusted) ? adjusted : task.progress;
        task.reviewedBy = req.user._id;
        task.reviewedAt = now;
        task.reviewFeedback = feedback.trim();
        const pendingRev = [...(task.reviews || [])].reverse().find((rv) => rv.status === 'Pending');
        if (pendingRev) {
          pendingRev.status = 'Changes Requested';
          pendingRev.reviewedBy = req.user._id;
          pendingRev.reviewedByName = actor.actorName;
          pendingRev.reviewedAt = now;
          pendingRev.feedback = feedback.trim();
        }
        timelineAction = 'Changes Requested';
        timelineNote = feedback.trim();
        break;
      }

      case 'reopen': {
        if (!['Completed', 'Cancelled'].includes(task.status)) {
          return res.status(400).json({ success: false, message: 'Only Completed or Cancelled tasks can be reopened.' });
        }
        task.status = 'In Progress';
        task.completedAt = undefined;
        task.progress = Math.min(85, task.progress === 100 ? 80 : task.progress || 0);
        timelineAction = 'Task Reopened';
        timelineNote = note?.trim() || 'Reopened by manager for further updates.';
        break;
      }

      default:
        return res.status(400).json({ success: false, message: `Unsupported task action: ${action}` });
    }

    task.activityTimeline.push({
      action: timelineAction,
      ...actor,
      note: timelineNote,
      previousStatus: prevStatus,
      newStatus: task.status,
      progress: task.progress,
      timestamp: new Date(),
    });

    await task.save();
    await logTaskAudit(req.user, `TASK_${action.toUpperCase()}`, task._id, `${task.taskCode || task._id}: ${timelineAction}`);

    const populated = await populateTaskById(task._id);
    res.status(200).json({ success: true, message: timelineAction, task: populated });
  } catch (error) {
    next(error);
  }
};

// @desc    Add a comment to a task
// @route   POST /api/tasks/:id/comments
// @access  Private
const addTaskComment = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id).populate('assignedTo');
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });

    const { text } = req.body;
    if (!text || !text.trim()) {
      return res.status(400).json({ success: false, message: 'Comment text is required' });
    }

    if (req.user.role === 'employee') {
      const emp = await resolveLinkedEmployee(req.user);
      if (!emp || String(task.assignedTo?._id || task.assignedTo) !== String(emp._id)) {
        return res.status(403).json({ success: false, message: 'Not authorized to comment on this task' });
      }
    } else if (req.user.role === 'manager') {
      const inScope = task.assignedTo
        ? await isTargetEmployeeInManagerScope(req.user, task.assignedTo)
        : false;
      if (!inScope && String(task.assignedBy) !== String(req.user._id)) {
        return res.status(403).json({ success: false, message: 'Not authorized to comment on tasks outside your department' });
      }
    }

    const actor = await getActorInfo(req.user);
    const trimmed = text.trim();

    task.comments.push({
      author: actor.actor,
      authorName: actor.actorName,
      authorRole: actor.actorRole,
      text: trimmed,
      createdAt: new Date(),
    });

    task.activityTimeline.push({
      action: 'Comment Added',
      ...actor,
      note: trimmed,
      previousStatus: task.status,
      newStatus: task.status,
      progress: task.progress,
      timestamp: new Date(),
    });

    await task.save();
    const populated = await populateTaskById(task._id);
    res.status(201).json({ success: true, task: populated });
  } catch (error) {
    next(error);
  }
};

// @desc    Update task metadata
// @route   PUT /api/tasks/:id
// @access  Private
const updateTask = async (req, res, next) => {
  try {
    let task = await Task.findById(req.params.id).populate('assignedTo');
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });

    if (task.status === 'Completed' && req.body.status !== 'In Progress') {
      return res.status(400).json({
        success: false,
        message: 'Completed tasks are locked and cannot be edited without reopening.',
      });
    }

    if (req.user.role === 'employee') {
      const emp = await resolveLinkedEmployee(req.user);
      if (!emp || String(task.assignedTo?._id || task.assignedTo) !== String(emp._id)) {
        return res.status(403).json({ success: false, message: 'Not authorized to update this task' });
      }
      const { status, progress } = req.body;
      if (status === 'Completed' || (progress !== undefined && Number(progress) > 90)) {
        return res.status(400).json({
          success: false,
          message: 'Employees cannot directly mark a task Completed or exceed 90%. Submit for review instead.',
        });
      }
      const updates = {};
      if (status) updates.status = status;
      if (progress !== undefined) updates.progress = Math.min(90, Math.max(0, Number(progress)));

      task = await Task.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true })
        .populate(TASK_POPULATE);
    } else {
      if (req.user.role === 'manager') {
        const assigneeInScope = task.assignedTo
          ? await isTargetEmployeeInManagerScope(req.user, task.assignedTo)
          : false;
        if (!assigneeInScope && String(task.assignedBy) !== String(req.user._id)) {
          return res.status(403).json({ success: false, message: 'Not authorized to manage tasks outside your department' });
        }

        if (req.body.assignedTo) {
          const nextInScope = await isTargetEmployeeInManagerScope(req.user, req.body.assignedTo);
          if (!nextInScope) {
            return res.status(403).json({ success: false, message: 'You can only assign tasks to employees in your department' });
          }
        }
      }

      const updates = { ...req.body };
      if (!updates.department) delete updates.department;
      if (!updates.reportingManager) delete updates.reportingManager;
      if (updates.status === 'Completed' && !updates.completedAt) {
        updates.completedAt = new Date();
        updates.progress = 100;
      }
      task = await Task.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true })
        .populate(TASK_POPULATE);
    }

    res.status(200).json({ success: true, task });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete task
// @route   DELETE /api/tasks/:id
// @access  Private (Admin, HR, Manager)
const deleteTask = async (req, res, next) => {
  try {
    const task = await Task.findById(req.params.id).populate('assignedTo');
    if (!task) return res.status(404).json({ success: false, message: 'Task not found' });

    if (req.user.role === 'manager') {
      const inScope = task.assignedTo
        ? await isTargetEmployeeInManagerScope(req.user, task.assignedTo)
        : false;
      if (!inScope && String(task.assignedBy) !== String(req.user._id)) {
        return res.status(403).json({ success: false, message: 'Not authorized to delete tasks outside your department' });
      }
    }

    await Task.findByIdAndDelete(req.params.id);
    await logTaskAudit(req.user, 'DELETE_TASK', req.params.id, `${task.taskCode || task._id}: ${task.title}`);
    res.status(200).json({ success: true, message: 'Task deleted' });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getTasks,
  getMyTasks,
  getManagerTasks,
  getTaskActivity,
  createTask,
  performTaskAction,
  addTaskComment,
  updateTask,
  deleteTask,
};
