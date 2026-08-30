const express = require('express');
const app = express();
const adminRouter = express.Router();
adminRouter.get('/stats', (req, res) => res.send('stats'));
adminRouter.post('/users/batch', (req, res) => res.send('batch'));
app.use('/api/admin', adminRouter);
app.get('/health', (req, res) => res.send('ok'));
module.exports = app;
