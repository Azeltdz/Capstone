const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');

const authRoutes = require('./src/routes/authRoutes');
const branchRoutes = require('./src/routes/branchRoutes');
const tableRoutes = require('./src/routes/tableRoutes');
const staffRoutes = require('./src/routes/staffRoutes');

const ingredientRoutes = require('./src/routes/ingredientRoutes');
const menuRoutes = require('./src/routes/menuRoutes');
const bomRoutes = require('./src/routes/bomRoutes');
const inventoryRoutes = require('./src/routes/inventoryRoutes');
const orderRoutes = require('./src/routes/orderRoutes');

const settingsRoutes = require('./src/routes/settingsRoutes');
const analyticsRoutes = require('./src/routes/analyticsRoutes');
const transactionRoutes = require('./src/routes/transactionRoutes');
const transferRoutes = require('./src/routes/transferRoutes');
const expenseRoutes = require('./src/routes/expenseRoutes');
const kitchenRoutes = require('./src/routes/kitchenRoutes');

const config = require('./src/config/config');
const { notFound, errorHandler } = require('./src/middleware/errorHandler');
const pool = require('./src/config/db');
const path = require('path');

const app = express();

app.set('trust proxy', 1);

// Middlewares
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(compression());
app.use(cors({ origin: config.clientUrl.split(',').map((o) => o.trim()).filter(Boolean) }));

app.use(express.json());

// In production only log slow requests and errors, so the log stays readable and cheap.
if (config.nodeEnv === 'production') {
  app.use(morgan('tiny', { skip: (req, res) => res.statusCode < 400 }));
} else if (config.nodeEnv !== 'test') {
  app.use(morgan('dev'));
}

// Root endpoint
app.get('/', (req, res) => {
  res.json({ message: "Hello!", status: 'ok' });
});

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
});

// Other endpoints
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), { maxAge: '7d' }));

app.use('/api/auth', authRoutes);
app.use('/api/branches', branchRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/kitchen', kitchenRoutes);
app.use('/api', tableRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/ingredients', ingredientRoutes);
app.use('/api/menu-items', menuRoutes);
app.use('/api/bom', bomRoutes);
app.use('/api', inventoryRoutes);
app.use('/api', settingsRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/transfers', transferRoutes);
app.use('/api/transactions', transactionRoutes);

// Error Handler
app.use(notFound);
app.use(errorHandler);

module.exports = app;