// 第5A验收辅助工具。仅创建独立副本/数据库，不改变正式src或现有进程。
import { cp, mkdir, readFile, writeFile, realpath, lstat } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { startLocalMerchantServer } from '../../../src/server/local-server.mjs';
import { readWechatConfiguration } from '../../../src/server/wechat-login.mjs';

export const project = fileURLToPath(new URL('../../../', import.meta.url));
function targetFor(name = 'merchant') {
  if (!/^[a-z0-9-]{1,40}$/.test(name)) throw new Error('name仅允许小写英文、数字及短横线。');
  const directory = resolve(project, '.tmp', 'step5a-manual-' + name);
  if (!directory.startsWith(resolve(project, '.tmp') + sep)) throw new Error('验收目录越界。');
  return directory;
}
async function assertPlainDirectory(path) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || resolve(await realpath(path)) !== resolve(path)) throw new Error('验收目录不能是链接。');
}
function validatePort(port) {
  if (!Number.isInteger(port) || port < 0 || port > 65535 || [8787, 9420].includes(port)) throw new Error('请选择独立端口；不能使用8787或9420。');
}
async function setCopyOrigin(directory, origin) {
  const file = join(directory, 'src/miniprogram/lib/api.js');
  const code = await readFile(file, 'utf8');
  if (!/^const LOCAL_API = '[^']*';/m.test(code)) throw new Error('无法识别副本API常量，停止而不猜测。');
  await writeFile(file, code.replace(/^const LOCAL_API = '[^']*';/m, `const LOCAL_API = '${origin}';`));
}
export async function prepareSandbox({ name = 'merchant', port = 18877, appId } = {}) {
  validatePort(port);
  const directory = targetFor(name);
  await mkdir(join(project, '.tmp'), { recursive: true });
  await assertPlainDirectory(join(project, '.tmp'));
  await mkdir(directory); // 已有目录立即失败，绝不覆盖已有验收资料。
  const root = JSON.parse(await readFile(join(project, 'project.config.json'), 'utf8'));
  if (appId !== undefined && !/^wx[0-9a-fA-F]{16}$/.test(appId)) throw new Error('测试AppID格式无效。');
  root.appid = appId || root.appid;
  root.projectname = '名片工具-第5A隔离验收-' + name;
  root.miniprogramRoot = 'src/miniprogram/';
  await cp(join(project, 'src/miniprogram'), join(directory, 'src/miniprogram'), { recursive: true,
    filter: path => !path.endsWith('project.private.config.json') });
  await writeFile(join(directory, 'project.config.json'), JSON.stringify(root, null, 2));
  const nestedPath = join(directory, 'src/miniprogram/project.config.json');
  const nested = JSON.parse(await readFile(nestedPath, 'utf8'));
  await writeFile(nestedPath, JSON.stringify({ ...nested, appid: root.appid, projectname: root.projectname }, null, 2));
  const manifest = { tool: 'step5a-isolated-acceptance-v1', name, port, appId: root.appid, sourceProject: project };
  await writeFile(join(directory, 'step5a-isolated.json'), JSON.stringify(manifest, null, 2));
  await mkdir(join(directory, '.private'));
  await writeFile(join(directory, '.private/wechat-login.example.json'), JSON.stringify({ appId: root.appid, appSecret: '请在本机填写真实AppSecret，不要发到聊天或提交Git' }, null, 2));
  await setCopyOrigin(directory, `http://127.0.0.1:${port}`);
  return { directory, appId: root.appid, configuredPort: port };
}
export async function serveSandbox({ name = 'merchant', authMode, wechatConfig } = {}) {
  if (!['wechat', 'development'].includes(authMode)) throw new Error('必须显式选择 --auth wechat 或 --auth development。');
  const directory = targetFor(name);
  await assertPlainDirectory(join(project, '.tmp'));
  await assertPlainDirectory(directory);
  await assertPlainDirectory(join(directory, '.private'));
  const manifest = JSON.parse(await readFile(join(directory, 'step5a-isolated.json'), 'utf8'));
  if (manifest.tool !== 'step5a-isolated-acceptance-v1' || manifest.name !== name || manifest.sourceProject !== project) throw new Error('不是本工具建立的隔离目录。');
  validatePort(manifest.port);
  if (authMode === 'development' && wechatConfig) throw new Error('开发认证不能载入微信密钥。');
  if (authMode === 'wechat' && !wechatConfig) throw new Error('真实微信验收必须显式提供 --wechat-config 私有文件路径。');
  const wechatConfiguration = authMode === 'wechat'
    ? await readWechatConfiguration(resolve(wechatConfig), { expectedAppId: manifest.appId }) : undefined;
  const keyFile = join(directory, '.private/wecom-encryption-key');
  let encryptionKey;
  try { encryptionKey = await readFile(keyFile, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error;
    encryptionKey = randomBytes(32).toString('base64url'); await writeFile(keyFile, encryptionKey, { flag: 'wx' }); }
  const filename = join(directory, '.private', authMode === 'wechat' ? 'wechat-acceptance.sqlite' : 'api-simulation.sqlite');
  const service = await startLocalMerchantServer({ filename, port: manifest.port, localAdminBrowser: true,
    authMode, wechatConfiguration, wecomEncryptionKey: encryptionKey.trim(),
    sendNotification: async () => ({ outcome: 'failed', error: 'isolated_delivery_disabled' }),
    wecomFetch: async () => { throw new Error('本隔离验收禁止真实群通知。'); },
  });
  try { await setCopyOrigin(directory, service.url); }
  catch (error) { await service.close(); throw error; }
  return { ...service, directory, filename, authMode, appId: manifest.appId };
}
function parse(args) {
  const [command, ...rest] = args;
  const values = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!['--name', '--port', '--app-id', '--auth', '--wechat-config'].includes(rest[i]) || !rest[i + 1]) throw new Error('参数无效。');
    values[rest[i].slice(2)] = rest[i + 1];
  }
  return { command, name: values.name || 'merchant', port: values.port === undefined ? 18877 : Number(values.port), appId: values['app-id'], authMode: values.auth, wechatConfig: values['wechat-config'] };
}
if (import.meta.main) {
  try {
    const options = parse(process.argv.slice(2));
    if (options.command === 'prepare') console.log(JSON.stringify(await prepareSandbox(options), null, 2));
    else if (options.command === 'serve') {
      const service = await serveSandbox(options);
      console.log(JSON.stringify({ mode: service.authMode, url: service.url, admin: service.url + '/admin/', importProject: service.directory, database: service.filename,
        note: service.authMode === 'development' ? '仅Web/API合成联调；不能计作微信登录验收。' : '等待用户手动微信登录；没有自动登录或打开IDE。', delivery: '真实群通知已禁止' }, null, 2));
      const close = async () => { await service.close(); process.exit(0); };
      process.once('SIGINT', close); process.once('SIGTERM', close);
    } else throw new Error('命令：prepare 或 serve。');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
