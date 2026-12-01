const express = require('express');
const router = express.Router();
const {
  getTasks,
  getMyTasks,
  getManagerTasks,
  getTaskActivity,
  createTask,
  performTaskAction,
  addTaskComment,
  updateTask,
  deleteTask,
} = require('../controllers/taskController');
const { protect, authorize } = require('../middleware/authMiddleware');

router.use(protect);

router.get('/', getTasks);
router.get('/my', getMyTasks);
router.get('/manager', authorize('admin', 'hr', 'manager'), getManagerTasks);
router.get('/:id/activity', getTaskActivity);
router.post('/', authorize('admin', 'hr', 'manager'), createTask);
router.post('/:id/action', performTaskAction);
router.post('/:id/comments', addTaskComment);
router.put('/:id', updateTask);
router.delete('/:id', authorize('admin', 'hr', 'manager'), deleteTask);

module.exports = router;
