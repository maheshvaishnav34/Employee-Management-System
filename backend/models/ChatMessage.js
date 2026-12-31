const mongoose = require('mongoose');

const ChatMessageSchema = new mongoose.Schema(
  {
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Sender is required'],
    },
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null, // null means global channel
    },
    message: {
      type: String,
      required: [true, 'Message text is required'],
      trim: true,
    },
    isGlobalChannel: {
      type: Boolean,
      default: false,
    },
    isRead: {
      type: Boolean,
      default: false,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

ChatMessageSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.model('ChatMessage', ChatMessageSchema);
