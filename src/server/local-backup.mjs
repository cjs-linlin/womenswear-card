import { basename, dirname, join, parse, resolve } from 'node:path';
import { link, lstat, mkdir, open, rm, rmdir } from 'node:fs/promises';
import { backup, DatabaseSync } from 'node:sqlite';

const databaseName = 'merchants.sqlite';
const sidecars = ['-journal', '-wal', '-shm'];
const timeout = 5000;

function localPath(value) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error('请指定有效的本地路径。');
  const path = resolve(value);
  const { root } = parse(path);
  if (process.platform === 'win32' && (!/^[A-Za-z]:\\$/.test(root)
    || path.slice(root.length).split('\\').some(part => /[<>:"|?*]|[. ]$|^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part)))) {
    throw new Error('请使用普通本机磁盘路径。');
  }
  return path;
}

async function directoryPath(path) {
  let current = path;
  for (;;) {
    const information = await lstat(current);
    if (!information.isDirectory() || information.isSymbolicLink()) throw new Error('目录及其上级必须是普通目录。');
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

async function sourcePath(value) {
  const path = localPath(value);
  await directoryPath(dirname(path));
  const information = await lstat(path);
  if (!information.isFile() || information.isSymbolicLink() || sidecars.some(suffix => basename(path).toLowerCase().endsWith(suffix))) {
    throw new Error('请输入普通 SQLite 数据库文件。');
  }

  // SQLite may open existing rollback or WAL files alongside a running database.
  for (const suffix of sidecars) {
    const related = await lstat(path + suffix).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (related && (!related.isFile() || related.isSymbolicLink())) throw new Error('数据库侧文件必须是普通文件。');
  }
  return path;
}

function checkSchema(db) {
  const tables = db.prepare(`SELECT COUNT(*) AS total FROM sqlite_schema WHERE type = 'table'
    AND name IN ('merchants', 'company_profiles', 'merchant_users', 'activation_invites')`).get();
  if (tables.total !== 4) throw new Error('此文件不是名片工具本地数据库。');
}

function checkDatabase(db) {
  checkSchema(db);
  if (db.prepare('PRAGMA integrity_check(1)').get()?.integrity_check !== 'ok') throw new Error('SQLite 完整性校验未通过。');
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('SQLite 外键校验未通过。');
  return db.prepare('PRAGMA page_count').get().page_count;
}

export async function verifyLocalDatabase(filename) {
  const path = await sourcePath(filename);
  const db = new DatabaseSync(path, { readOnly: true, timeout });
  try {
    return { path, pages: checkDatabase(db) };
  } finally {
    db.close();
  }
}

export async function copyLocalDatabase(source, destinationDirectory) {
  const filename = await sourcePath(source);
  const destination = localPath(destinationDirectory);
  const parent = dirname(destination);
  if (parent === destination) throw new Error('请指定全新的输出目录。');
  await directoryPath(parent);
  try {
    await mkdir(destination, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('输出目录已经存在，请选择全新目录。');
  }

  const pending = join(destination, '.partial.sqlite');
  const output = join(destination, databaseName);
  const originalDirectory = await lstat(destination, { bigint: true });
  let stagedFile = false;
  let published = false;
  const started = performance.now();
  try {
    // Reserve the staging file with restrictive permissions before SQLite opens it.
    const reserved = await open(pending, 'wx', 0o600);
    stagedFile = true;
    await reserved.close();
    const input = new DatabaseSync(filename, { readOnly: true, timeout });
    try {
      checkSchema(input);
      await backup(input, pending);
    } finally {
      input.close();
    }

    const staged = new DatabaseSync(pending, { timeout });
    let pages;
    try {
      if (staged.prepare('PRAGMA journal_mode = DELETE').get()?.journal_mode !== 'delete') {
        throw new Error('无法生成独立的 SQLite 文件。');
      }
      pages = checkDatabase(staged);
    } finally {
      staged.close();
    }
    const handle = await open(pending, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }

    // Link within the same directory to publish atomically without replacing a file.
    await link(pending, output);
    published = true;
    return { path: output, pages, elapsedMs: Math.round(performance.now() - started) };
  } finally {
    // Match the newly reserved directory before using even its fixed cleanup paths.
    await directoryPath(parent);
    const current = await lstat(destination, { bigint: true });
    if (current.isDirectory() && current.dev === originalDirectory.dev && current.ino === originalDirectory.ino) {
      if (stagedFile) {
        for (const suffix of ['', ...sidecars]) await rm(pending + suffix, { force: true });
      }
      if (!published) await rmdir(destination);
    }
  }
}

if (import.meta.main) {
  const [action, source, destination, ...extra] = process.argv.slice(2);
  try {
    if (action === 'verify' && source && !destination && !extra.length) {
      console.log(JSON.stringify(await verifyLocalDatabase(source)));
    } else if ((action === 'backup' || action === 'restore') && source && destination && !extra.length) {
      console.log(JSON.stringify(await copyLocalDatabase(source, destination)));
    } else {
      throw new Error('用法：local-backup.mjs backup|restore <源数据库> <全新输出目录>，或 verify <数据库>。');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
