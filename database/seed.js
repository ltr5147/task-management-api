const bcrypt = require('bcryptjs');
const { createDatabase } = require('./setup');
const database = createDatabase();
const { sequelize, User, Project, Task } = database;
(async () => {
  try {
    if (process.env.NODE_ENV === 'production') throw new Error('Demo seeding is for development only.');
    await sequelize.authenticate();
    await sequelize.sync();
    await sequelize.transaction(async transaction => {
      const [user, created] = await User.findOrCreate({
        where: { email: 'demo@example.com' },
        defaults: { username: 'Demo Student', password: await bcrypt.hash('DemoPass123!', 12) },
        transaction
      });
      if (!created) return;
      const project = await Project.create({ name: 'Backend coursework', description: 'Practice building secure APIs.', userId: user.id }, { transaction });
      await Task.bulkCreate([
        { title: 'Review Sequelize relationships', projectId: project.id, completed: true },
        { title: 'Test login and logout', projectId: project.id, completed: false }
      ], { transaction });
    });
    console.log('Demo data ready. Login: demo@example.com / DemoPass123!');
  } catch (error) {
    console.error('Database seed failed:', error.message);
    process.exitCode = 1;
  } finally { await sequelize.close(); }
})();
