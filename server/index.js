require('dotenv').config({ path: require('node:path').join(__dirname, '.env'), quiet: true });
const { createApp } = require('./app');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const server = createApp().listen(port, host, () => console.log('人生博物馆 API 已启动：http://' + host + ':' + port));
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? '端口已占用，请修改 PORT' : '服务启动失败，请检查端口和 HOST'); process.exitCode = 1; });
