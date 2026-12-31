const mongoose = require('mongoose');

const TaskCommentSchema = new mongoose.Schema(
  {
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    authorName: { type: String, trim: true },
    authorRole: { type: String, trim: true },
    text: { type: String, required: true, trim: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const TaskBlockerSchema = new mongoose.Schema(
  {
    blockerId: { type: String, required: true, trim: true },
    reportedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reportedByName: { type: String, trim: true },
    description: { type: String, required: true, trim: true },
    reportedAt: { type: Date, default: Date.now },
    resolutionStatus: { type: String, enum: ['Open', 'Resolved'], default: 'Open' },
    managerComments: { type: String, default: '', trim: true },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    resolvedByName: { type: String, trim: true },
    resolvedAt: { type: Date },
  },
  { _id: true }
);

const TaskReviewSchema = new mongoose.Schema(
  {
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    submittedByName: { type: String, trim: true },
    submittedAt: { type: Date, default: Date.now },
    status: { type: String, enum: ['Pending', 'Approved', 'Changes Requested'], default: 'Pending' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedByName: { type: String, trim: true },
    reviewedAt: { type: Date },
    feedback: { type: String, default: '', trim: true },
    progressAtReview: { type: Number, default: 0 },
  },
  { _id: true }
);

const TaskActivitySchema = new mongoose.Schema(
  {
    action: { type: String, required: true, trim: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, trim: true },
    actorRole: { type: String, trim: true },
    note: { type: String, default: '', trim: true },
    previousStatus: { type: String, default: '' },
    newStatus: { type: String, default: '' },
    progress: { type: Number },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: true }
);

const TaskSchema = new mongoose.Schema(
  {
    taskCode: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
    },
    title: {
      type: String,
      required: [true, 'Task title is required'],
      trim: true,
    },
    description: {
      type: String,
      default: '',
      trim: true,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Employee',
      required: [true, 'Assigned employee is required'],
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    reportingManager: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Employee',
    },
    department: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
    },
    startDate: {
      type: Date,
    },
    dueDate: {
      type: Date,
    },
    priority: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      default: 'Medium',
    },
    status: {
      type: String,
      enum: ['Assigned', 'Pending', 'In Progress', 'On Hold', 'Blocked', 'Ready for Review', 'Completed', 'Cancelled'],
      default: 'Assigned',
    },
    completedAt: {
      type: Date,
    },
    progress: {
      type: Number,
      min: 0,
      max: 100,
      default: 0,
    },
    subtasks: {
      type: [
        {
          title: { type: String, required: true, trim: true },
          completed: { type: Boolean, default: false },
          completedAt: { type: Date, default: null },
          completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        },
      ],
      default: [],
    },
    // Blocker tracking (latest snapshot + structured history)
    blockerReason: { type: String, default: '', trim: true },
    blockerReportedAt: { type: Date },
    blockerReportedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    blockerResolvedAt: { type: Date },
    blockerResolutionNote: { type: String, default: '', trim: true },
    blockerResolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    blockers: { type: [TaskBlockerSchema], default: [] },
    // Review & approval tracking (latest snapshot + structured history)
    submittedForReviewAt: { type: Date },
    reviewFeedback: { type: String, default: '', trim: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    reviews: { type: [TaskReviewSchema], default: [] },
    // Comments & Activity History
    comments: { type: [TaskCommentSchema], default: [] },
    activityTimeline: { type: [TaskActivitySchema], default: [] },
  },
  { timestamps: true }
);

TaskSchema.index({ assignedTo: 1, status: 1 });
TaskSchema.index({ department: 1, status: 1 });
TaskSchema.index({ dueDate: 1 });

module.exports = mongoose.model('Task', TaskSchema);
