const mongoose = require('mongoose');
const User = require('../models/User');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const ensureDatabaseConnected = (res) => {
  if (mongoose.connection.readyState !== 1) {
    res.status(503).json({
      message: 'Database is not connected yet. Check MongoDB connection and try again.'
    });
    return false;
  }
  return true;
};

// @route   POST /api/auth/register
// @desc    Register a new user (Citizen or Admin)
exports.register = async (req, res) => {
  if (!ensureDatabaseConnected(res)) return;
  try {
    const { name, email, password, role } = req.body;
    const cleanEmail = (email || '').trim().toLowerCase();

    // 1. Fast lean check if user already exists
    const existing = await User.findOne({ email: cleanEmail }).select('_id').lean();
    if (existing) {
      return res.status(400).json({ message: 'User already exists with this email' });
    }

    // 2. Hash the password for security
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // 3. Create and save the new user
    const user = new User({
      name: (name || '').trim(),
      email: cleanEmail,
      password: hashedPassword,
      role: role || 'citizen' // default to citizen if not provided
    });
    await user.save();

    // 4. Generate JWT Token
    const payload = { user: { id: user.id, role: user.role } };
    const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '5h' });

    res.status(201).json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });

  } catch (err) {
    console.error('Registration error:', err.message);
    res.status(500).json({ message: 'Server error during registration' });
  }
};

// @route   POST /api/auth/login
// @desc    Authenticate user & get token
exports.login = async (req, res) => {
  if (!ensureDatabaseConnected(res)) return;
  try {
    const { email, password } = req.body;
    const cleanEmail = (email || '').trim().toLowerCase();

    // 1. Fast lean lookup of only needed auth fields
    const user = await User.findOne({ email: cleanEmail })
      .select('name email password role')
      .lean();
    if (!user) {
      return res.status(400).json({ message: 'Invalid Credentials' });
    }

    // 2. Compare the password with the hashed password in DB
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid Credentials' });
    }

    // 3. Generate JWT Token
    const userId = String(user._id);
    const payload = { user: { id: userId, role: user.role } };
    const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '5h' });

    res.json({
      token,
      user: {
        id: userId,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });

  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ message: 'Server error during login' });
  }
};
