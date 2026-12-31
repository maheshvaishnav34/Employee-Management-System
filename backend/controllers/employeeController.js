const Employee = require('../models/Employee');
const User = require('../models/User');
const Department = require('../models/Department');
const { resolveManagerContext, ensureDesignationExists } = require('../utils/orgHelper');

// @desc    Get all employees
// @route   GET /api/employees
// @access  Private (Admin, HR, Manager)
const getEmployees = async (req, res, next) => {
  try {
    const { department, search } = req.query;
    let query = {};

    if (req.user.role === 'manager') {
      const ctx = await resolveManagerContext(req.user);
      if (!ctx.mgrEmp || ctx.deptIds.length === 0) {
        return res.status(200).json({ success: true, count: 0, employees: [] });
      }
      if (department && !ctx.deptIdStrings.includes(String(department))) {
        return res.status(200).json({ success: true, count: 0, employees: [] });
      }
      query.department = department ? department : { $in: ctx.deptIds };
    } else if (department) {
      query.department = department;
    }

    if (search) {
      query.$or = [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { employeeId: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { designation: { $regex: search, $options: 'i' } },
      ];
    }

    const employees = await Employee.find(query).populate('department', 'name');

    // Dynamically append User roles to employee records
    const employeesWithRoles = await Promise.all(
      employees.map(async (emp) => {
        const user = await User.findOne({ employee: emp._id });
        const empObj = emp.toObject();
        if (req.user.role === 'employee') {
          delete empObj.salary;
        }
        return {
          ...empObj,
          role: user ? user.role : 'employee',
        };
      })
    );

    res.status(200).json({
      success: true,
      count: employeesWithRoles.length,
      employees: employeesWithRoles,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single employee by ID
// @route   GET /api/employees/:id
// @access  Private
const getEmployeeById = async (req, res, next) => {
  try {
    const employee = await Employee.findById(req.params.id).populate('department');

    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    const user = await User.findOne({ employee: employee._id });

    const empObj = employee.toObject();
    if (req.user.role === 'employee' && (!req.user.employee || req.user.employee.toString() !== employee._id.toString())) {
      delete empObj.salary;
    }

    res.status(200).json({
      success: true,
      employee: {
        ...empObj,
        role: user ? user.role : 'employee',
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create new employee
// @route   POST /api/employees
// @access  Private (Admin & HR)
const createEmployee = async (req, res, next) => {
  try {
    const {
      employeeId,
      firstName,
      lastName,
      email,
      phone,
      dateOfBirth,
      gender,
      joiningDate,
      department,
      designation,
      salary,
      role, // System Role selected during registration
    } = req.body;

    // Validate 10-digit numeric-only phone if provided
    const cleanPhone = phone !== undefined && phone !== null ? String(phone).trim() : '';
    if (cleanPhone && !/^\d{10}$/.test(cleanPhone)) {
      return res.status(400).json({
        success: false,
        message: 'Phone number must contain digits only (0–9) and be exactly 10 digits.',
      });
    }

    // Check if Employee ID already exists
    const empIdExists = await Employee.findOne({ employeeId });
    if (empIdExists) {
      return res.status(400).json({ success: false, message: `Employee ID ${employeeId} already exists` });
    }

    // Check if email already exists
    const emailExists = await Employee.findOne({ email });
    if (emailExists) {
      return res.status(400).json({ success: false, message: `Email ${email} is already in use` });
    }

    // Verify Department exists
    const dept = await Department.findById(department);
    if (!dept) {
      return res.status(400).json({ success: false, message: 'Invalid Department selected' });
    }

    const canonicalDesignation = await ensureDesignationExists(designation);

    // Create Employee
    const employee = await Employee.create({
      employeeId,
      firstName,
      lastName,
      email,
      phone,
      dateOfBirth,
      gender,
      joiningDate: joiningDate || undefined,
      department,
      designation: canonicalDesignation || designation,
      salary,
    });

    // Create matching User Account for employee with designated system role
    const defaultPassword = employeeId; // Use Employee ID as default password
    await User.create({
      username: `${firstName.toLowerCase()}.${lastName.toLowerCase()}`,
      email: email.toLowerCase(),
      password: defaultPassword,
      role: role || 'employee',
      employee: employee._id,
    });

    res.status(201).json({
      success: true,
      employee: {
        ...employee.toObject(),
        role: role || 'employee',
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update employee details
// @route   PUT /api/employees/:id
// @access  Private (Admin & HR)
const updateEmployee = async (req, res, next) => {
  try {
    let employee = await Employee.findById(req.params.id);

    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    const originalEmail = employee.email;
    const originalDeptId = employee.department ? String(employee.department) : '';
    const updateData = { ...req.body };

    if (updateData.phone !== undefined) {
      const cleanPhone = String(updateData.phone || '').trim();
      if (cleanPhone && !/^\d{10}$/.test(cleanPhone)) {
        return res.status(400).json({
          success: false,
          message: 'Phone number must contain digits only (0–9) and be exactly 10 digits.',
        });
      }
      updateData.phone = cleanPhone;
    }

    if (updateData.designation) {
      updateData.designation = await ensureDesignationExists(updateData.designation);
    }

    // Update Employee
    employee = await Employee.findByIdAndUpdate(req.params.id, updateData, {
      new: true,
      runValidators: true,
    }).populate('department', 'name');

    // Maintain fixed Department Head integrity if moved to a different department or deactivated
    if (employee.status === 'Inactive') {
      await Department.updateMany({ manager: employee._id }, { manager: null });
    } else if (
      updateData.department &&
      String(employee.department?._id || employee.department || '') !== originalDeptId
    ) {
      const newDeptId = employee.department?._id || employee.department;
      await Department.updateMany(
        { manager: employee._id, _id: { $ne: newDeptId } },
        { manager: null }
      );
    }

    // Sync User Account credentials
    const userUpdate = {};
    if (req.body.email && req.body.email.toLowerCase() !== originalEmail.toLowerCase()) {
      userUpdate.email = req.body.email.toLowerCase();
    }
    if (req.body.role) {
      userUpdate.role = req.body.role;
    }

    if (Object.keys(userUpdate).length > 0) {
      await User.findOneAndUpdate({ employee: employee._id }, userUpdate);
    }

    // Retrieve fresh user role to return
    const user = await User.findOne({ employee: employee._id });

    res.status(200).json({
      success: true,
      employee: {
        ...employee.toObject(),
        role: user ? user.role : 'employee',
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete employee
// @route   DELETE /api/employees/:id
// @access  Private (Admin & HR)
const deleteEmployee = async (req, res, next) => {
  try {
    const employee = await Employee.findById(req.params.id);

    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    // Clear Department Head assignment if this employee led any department
    await Department.updateMany({ manager: employee._id }, { manager: null });

    // Delete corresponding user account
    await User.findOneAndDelete({ employee: employee._id });

    // Remove employee record
    await Employee.findByIdAndDelete(req.params.id);

    res.status(200).json({
      success: true,
      message: 'Employee and associated user credentials deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get public directory (name, designation, dept, email, phone) - for all employees
// @route   GET /api/employees/directory
// @access  Private (All)
const getDirectory = async (req, res, next) => {
  try {
    const { search, department } = req.query;
    let query = { status: 'Active' };

    if (department) {
      query.department = department;
    }
    if (search) {
      query.$or = [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { designation: { $regex: search, $options: 'i' } },
      ];
    }

    const employees = await Employee.find(query)
      .select('firstName lastName employeeId designation department email phone profileImage skills')
      .populate('department', 'name')
      .sort({ firstName: 1 });

    res.status(200).json({ success: true, count: employees.length, employees });
  } catch (error) {
    next(error);
  }
};

// @route   GET /api/employees/me
// @access  Private (All)
const getMyProfile = async (req, res, next) => {
  try {
    if (!req.user.employee) {
      return res.status(200).json({ success: true, employee: null });
    }
    const employee = await Employee.findById(req.user.employee).populate('department', 'name');
    if (!employee) {
      return res.status(200).json({ success: true, employee: null });
    }

    // Load related items
    const Asset = require('../models/Asset');
    const PerformanceReview = require('../models/PerformanceReview');
    const LeaveRequest = require('../models/LeaveRequest');
    const Expense = require('../models/Expense');

    const assets = await Asset.find({ assignedTo: req.user.employee });
    const performanceReviews = await PerformanceReview.find({ employee: req.user.employee })
      .populate('reviewer', 'firstName lastName')
      .sort({ createdAt: -1 });
    const leaveRequests = await LeaveRequest.find({ employee: req.user.employee }).sort({ createdAt: -1 });
    const expenses = await Expense.find({ employee: req.user.employee }).sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      employee: { ...employee.toObject(), role: req.user.role },
      assets,
      performanceReviews,
      leaveRequests,
      expenses,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update logged-in user's own profile
// @route   PUT /api/employees/me
// @access  Private (All)
const updateMyProfile = async (req, res, next) => {
  try {
    if (!req.user.employee) {
      return res.status(400).json({ success: false, message: 'No employee record linked to this account' });
    }

    // Employees can update: firstName, lastName, phone, dateOfBirth, gender, emergencyContact, address, skills, profileImage, socialLinks, bio, coverImage
    const allowedFields = ['firstName', 'lastName', 'phone', 'dateOfBirth', 'gender', 'emergencyContact', 'address', 'skills', 'profileImage', 'socialLinks', 'bio', 'coverImage'];
    const updates = {};
    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    });

    if (updates.phone !== undefined) {
      const cleanPhone = String(updates.phone || '').trim();
      if (cleanPhone && !/^\d{10}$/.test(cleanPhone)) {
        return res.status(400).json({
          success: false,
          message: 'Phone number must contain digits only (0–9) and be exactly 10 digits.',
        });
      }
      updates.phone = cleanPhone;
    }

    if (updates.emergencyContact && updates.emergencyContact.phone !== undefined) {
      const cleanEmergencyPhone = String(updates.emergencyContact.phone || '').trim();
      if (cleanEmergencyPhone && !/^\d{10}$/.test(cleanEmergencyPhone)) {
        return res.status(400).json({
          success: false,
          message: 'Emergency contact phone must contain digits only (0–9) and be exactly 10 digits.',
        });
      }
      updates.emergencyContact = {
        ...updates.emergencyContact,
        phone: cleanEmergencyPhone,
      };
    }

    // Handle email update if provided
    if (req.body.email && req.body.email.trim()) {
      const newEmail = req.body.email.trim().toLowerCase();
      // Validate email format
      const emailRegex = /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/;
      if (!emailRegex.test(newEmail)) {
        return res.status(400).json({ success: false, message: 'Please provide a valid email / gmail address' });
      }

      // Check if duplicate in other accounts
      const existingUser = await User.findOne({ email: newEmail, _id: { $ne: req.user._id } });
      const existingEmp = await Employee.findOne({ email: newEmail, _id: { $ne: req.user.employee } });
      if (existingUser || existingEmp) {
        return res.status(400).json({ success: false, message: 'This email address is already in use by another account' });
      }

      updates.email = newEmail;
      // Also update linked User account
      await User.findByIdAndUpdate(req.user._id, { email: newEmail });
    }

    const employee = await Employee.findByIdAndUpdate(
      req.user.employee,
      updates,
      { new: true, runValidators: true }
    ).populate('department', 'name');

    res.status(200).json({
      success: true,
      employee: { ...employee.toObject(), role: req.user.role },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getEmployees,
  getEmployeeById,
  createEmployee,
  updateEmployee,
  deleteEmployee,
  getMyProfile,
  updateMyProfile,
  getDirectory,
};
