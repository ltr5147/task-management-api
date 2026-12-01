require('dotenv').config();
const path = require('node:path');
const { Sequelize, DataTypes } = require('sequelize');

function createDatabase(storage = path.resolve(__dirname, '..', process.env.DB_NAME || 'task_management.db')) {
  if (process.env.DB_TYPE && process.env.DB_TYPE !== 'sqlite') throw new Error('DB_TYPE must be sqlite.');
  const sequelize = new Sequelize({ dialect: 'sqlite', storage, logging: false });
  const User = sequelize.define('User', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    username: { type: DataTypes.STRING, allowNull: false },
    email: { type: DataTypes.STRING, allowNull: false, unique: true, validate: { isEmail: true } },
    password: { type: DataTypes.STRING, allowNull: false }
  });
  const Project = sequelize.define('Project', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING, allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' }
  });
  const Task = sequelize.define('Task', {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    title: { type: DataTypes.STRING, allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
    completed: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
  });
  User.hasMany(Project, { foreignKey: { name: 'userId', allowNull: false }, onDelete: 'CASCADE' });
  Project.belongsTo(User, { foreignKey: { name: 'userId', allowNull: false } });
  Project.hasMany(Task, { foreignKey: { name: 'projectId', allowNull: false }, onDelete: 'CASCADE' });
  Task.belongsTo(Project, { foreignKey: { name: 'projectId', allowNull: false } });
  return { sequelize, User, Project, Task };
}

if (require.main === module) {
  const { sequelize } = createDatabase();
  (async () => {
    try {
      await sequelize.authenticate();
      await sequelize.sync();
      console.log('Task management database and tables are ready.');
    } catch (error) {
      console.error('Database setup failed:', error.message);
      process.exitCode = 1;
    } finally { await sequelize.close(); }
  })();
}
module.exports = { createDatabase };
