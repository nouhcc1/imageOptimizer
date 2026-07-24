const express = require('express');
const config = require('./config');

// Import the routers
const imageRoutes = require('./routes/images');
const index = require('./routes/index');


const app = express();
app.use(express.json());
// 2. Mount the router to the '/img' path
app.use('/', index);
app.use('/', imageRoutes);


if (require.main === module) {
  app.listen(config.server.port, () => {
  });
}

module.exports = app;