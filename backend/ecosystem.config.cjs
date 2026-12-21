module.exports = {
  apps: [
    {
      name: "roniya-backend",
      script: "server.cjs",
      interpreter: "C:\\Node22\\node-v22.23.3-win-x64\\node.exe",

      exec_mode: "fork",
      instances: 1,

      env: {
        NODE_ENV: "production",
        COOKIE_SECURE: "true",
      },

      env_production: {
        NODE_ENV: "production",
        COOKIE_SECURE: "true",
      },

      max_memory_restart: "2G",
      autorestart: true,
      watch: false,
      min_uptime: "30s",
      max_restarts: 10,
      restart_delay: 5000,
      wait_ready: true,
      kill_timeout: 60000,
      listen_timeout: 30000,
      treekill: true,
      time: true,
    },
  ],
};
