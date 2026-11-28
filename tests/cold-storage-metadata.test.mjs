import { mkdtemp, mkdir, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { adaptFsXattr, captureStorageManifest, verifyStorageManifest } from '../scripts/cold-storage-metadata.mjs';

let root;
const attributes = new Map();
const xattr = {
  async list(file) { return [...(attributes.get(file)?.keys() ?? [])]; },
  async get(file, key) { return attributes.get(file)?.get(key); },
  async set(file, key, value) { if (!attributes.has(file)) attributes.set(file, new Map()); attributes.get(file).set(key, Buffer.from(value)); },
};
async function fixture() {
  root = await mkdtemp(join(tmpdir(), 'storage-metadata-'));
  const file = join(root, 'object.png');
  await writeFile(file, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await xattr.set(file, 'user.supabase.content-type', Buffer.from('image/png'));
  return file;
}
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = undefined; attributes.clear(); });

describe('cold storage metadata manifest', () => {
  it('adapts the pinned native listAttributes/getAttribute API', async () => {
    const file = await fixture();
    const native = {
      async listAttributes(path) { assert.equal(path, file); return ['user.supabase.content-type']; },
      async getAttribute(path, name) { assert.equal(path, file); assert.equal(name, 'user.supabase.content-type'); return Buffer.from('image/png'); },
    };
    const manifest = await captureStorageManifest(root, adaptFsXattr(native));
    assert.equal(manifest.entries[0].xattrs['user.supabase.content-type'], Buffer.from('image/png').toString('base64'));
  });
  it('rejects unsupported native xattr API shapes', () => {
    assert.throws(() => adaptFsXattr({ list: async () => [], get: async () => Buffer.alloc(0) }), /Unsupported fs-xattr API/);
    assert.throws(() => adaptFsXattr({ listAttributes: true, getAttribute: true }), /Unsupported fs-xattr API/);
  });
  it('round-trips bytes, MIME xattrs and filesystem metadata', async () => {
    const file = await fixture();
    const manifest = await captureStorageManifest(root, xattr);
    await verifyStorageManifest(root, manifest, xattr);
    assert.equal(manifest.entries[0].xattrs['user.supabase.content-type'], Buffer.from('image/png').toString('base64'));
    assert.ok(manifest.entries[0].sha256);
    assert.equal(manifest.entries[0].path, 'object.png');
    assert.ok(file.includes(root));
  });
  it('rejects changed MIME metadata even when file bytes match', async () => {
    const file = await fixture(); const manifest = await captureStorageManifest(root, xattr);
    await xattr.set(file, 'user.supabase.content-type', Buffer.from('application/octet-stream'));
    await assert.rejects(verifyStorageManifest(root, manifest, xattr), /mismatch/);
  });
  it('rejects missing and altered files', async () => {
    const file = await fixture(); const manifest = await captureStorageManifest(root, xattr);
    await rm(file); await assert.rejects(verifyStorageManifest(root, manifest, xattr), /mismatch/);
    await writeFile(file, 'changed'); await assert.rejects(verifyStorageManifest(root, manifest, xattr), /mismatch/);
  });
  it('rejects uid/gid mismatches in the captured contract', async () => {
    await fixture(); const manifest = await captureStorageManifest(root, xattr);
    manifest.entries[0].uid += 1;
    await assert.rejects(verifyStorageManifest(root, manifest, xattr), /mismatch/);
  });
  it('rejects mode changes', async () => {
    const file = await fixture(); const manifest = await captureStorageManifest(root, xattr);
    await chmod(file, 0o600); await assert.rejects(verifyStorageManifest(root, manifest, xattr), /mismatch/);
  });
  it('records directories and rejects symbolic links', async () => {
    await fixture(); await mkdir(join(root, 'nested'));
    const manifest = await captureStorageManifest(root, xattr);
    assert.ok(manifest.entries.some((entry) => entry.type === 'directory'));
    await import('node:fs/promises').then(({ symlink }) => symlink('object.png', join(root, 'link')));
    await assert.rejects(captureStorageManifest(root, xattr), /Unsupported/);
  });
  it('accepts empty and directories-only storage trees', async () => {
    root = await mkdtemp(join(tmpdir(), 'storage-metadata-empty-'));
    await mkdir(join(root, 'empty'));
    const manifest = await captureStorageManifest(root, xattr);
    assert.equal(manifest.entries.length, 1);
    assert.equal(manifest.entries[0].type, 'directory');
    await verifyStorageManifest(root, manifest, xattr);
  });
  it('rejects unsupported xattr namespaces', async () => {
    const file = await fixture();
    await xattr.set(file, 'security.capability', Buffer.from('capability'));
    await assert.rejects(captureStorageManifest(root, xattr), /Unsupported extended attribute namespace/);
  });
  it('rejects hard-linked regular files', async () => {
    const file = await fixture();
    await import('node:fs/promises').then(({ link }) => link(file, join(root, 'hardlink.png')));
    await assert.rejects(captureStorageManifest(root, xattr), /hard-linked/);
  });
});
