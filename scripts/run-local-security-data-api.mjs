import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture, runHttpCases } from './security-data-api-http-cases.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = process.env.MEDIA_VAULT_LOCAL_OUTPUT || dirname(root.replace(/\/$/, ''))
const integrationBase = 'b04bd39497d51cacc8d2dffb1885cdae2734780d'
const recoveredSource = 'a7c7c00622d1d678118998766e5cde6b95687734'
const timestamp = '20261125115343_pin_set_updated_at_search_path.sql'
const projection = '20261125131124_limit_public_items_projection.sql'
const checksums = {
  [timestamp]: 'dd49d7ed8ad602ba04e241cfd27607e8b435b10faddaf444a619a8fb805ba8a8',
  [projection]: 'b2f72ab520f236dc9e5a86c029b58ea79e181b07299b64185100f1d3fea11aae',
}
const postgres = 'sha256:c141fd17ac6a76c4323e90b3aee8ff1a23d2e89e547c2b963cfadc309c079cc2'
const postgrest = 'sha256:1347d7552b88f17832912c06afbf7c43209af6eeeb60834b04aae12c9bd9d5cc'
const name = 'mv-local-security-' + randomBytes(7).toString('hex')
const database = 'media_vault_phase3c'
const pgName = name + '-db'
const apiName = name + '-api'
const password = randomBytes(24).toString('hex')
const secret = randomBytes(32).toString('hex')
const label = 'org.media-vault.local-security-run'
const docker = process.env.MEDIA_VAULT_DOCKER_BIN || join(process.env.HOME || '', '.docker/bin/docker')
const context = 'desktop-linux'
const checks = []
const resources = []
let gateway, next
let stage = 'integrity'
let evidence = {}

function run(program, args, { input, failureOk = false, timeout = 20_000, env = process.env, logName } = {}) {
  const result = spawnSync(program, args, { cwd: root, env, encoding: 'utf8', input, timeout, maxBuffer: 2_000_000 })
  if (logName) writeFileSync(join(output, logName), ((result.stdout ?? '') + (result.stderr ?? '')).replaceAll(password, '<redacted>').replaceAll(secret, '<redacted>'), { mode: 0o600 })
  if (result.status !== 0 && !failureOk) throw new Error(`Command failed at ${stage}`)
  return { ok: result.status === 0, value: (result.stdout ?? '').trim() }
}
function dc(args, options) { return run(docker, ['--context', context, ...args], options) }
function git(...args) { return run('/usr/bin/git', args).value }
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const sqlFile = name => readFileSync(join(root, 'scripts/sql', name), 'utf8')
function sql(input, args = [], { databaseName = database, failureOk = false, logName } = {}) {
  return dc(['exec', '-i', pgName, 'psql', '-Xq', '-v', 'ON_ERROR_STOP=1', '-h', '/tmp/mvpg', '-U', 'postgres', '-d', databaseName, ...args],
    { input, failureOk, logName })
}
function report(entry) {
  checks.push(entry)
  console.log(`${entry.result} [${entry.group}] ${entry.label}${entry.line ? ` (line ${entry.line})` : ''}`)
}
async function ready(probe) {
  for (let attempt = 0; attempt < 55; attempt += 1) {
    try { if (await probe()) return } catch { /* local startup can be transient */ }
    await delay(250)
  }
  throw new Error(`Startup timeout at ${stage}`)
}
async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
function token(role, sub) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const payload = { role, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 600, ...(sub && { sub }) }
  const unsigned = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(payload)
  return unsigned + '.' + createHmac('sha256', secret).update(unsigned).digest('base64url')
}
// Keep both containers on a private internal network with no published ports.
// HTTP headers and body travel over the local docker exec stdin, never as arguments.
async function internalHttp(method, path, headers = new Headers(), body = Buffer.alloc(0)) {
  const settings = [`url = ${JSON.stringify('http://api:3000' + path)}`, method === 'HEAD' ? 'head' : `request = ${JSON.stringify(method)}`]
  for (const [key, value] of headers) settings.push('header = ' + JSON.stringify(key + ': ' + value))
  if (body.length) settings.push('data-binary = ' + JSON.stringify(body.toString('utf8')))
  const child = spawn(docker, ['--context', context, 'exec', '-i', pgName, '/usr/bin/curl',
    '--disable', '--noproxy', '*', '--silent', '--include', '--max-time', '7', '--config', '-'], {
    stdio: ['pipe', 'pipe', 'ignore'], timeout: 9_000,
  })
  const chunks = []
  child.stdout.on('data', chunk => chunks.push(chunk))
  child.stdin.on('error', () => {}) // An early curl exit is handled by its status.
  child.stdin.end(settings.join('\n') + '\n')
  const [code] = await once(child, 'close')
  if (code !== 0) throw new Error('Internal HTTP transport failed')
  const payload = Buffer.concat(chunks)
  const separator = payload.indexOf('\r\n\r\n')
  if (separator === -1) throw new Error('Invalid internal HTTP response')
  const [statusLine, ...rawHeaders] = payload.subarray(0, separator).toString('utf8').split('\r\n')
  const match = statusLine.match(/^HTTP\/1\.[01] (\d{3})/)
  if (!match) throw new Error('Invalid internal HTTP status')
  const outputHeaders = new Headers()
  for (const line of rawHeaders) {
    const i = line.indexOf(':')
    if (i !== -1) outputHeaders.append(line.slice(0, i), line.slice(i + 1).trim())
  }
  return { status: Number(match[1]), headers: outputHeaders, body: payload.subarray(separator + 4) }
}
function fixtureGateway(tokens) {
  const users = new Map([[tokens.owner, fixture.owner], [tokens.other, fixture.other]])
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1')
      if (url.pathname === '/auth/v1/user' && request.method === 'GET') {
        const id = users.get(request.headers.authorization?.replace(/^Bearer /, ''))
        response.writeHead(id ? 200 : 401, { 'content-type': 'application/json' })
        response.end(JSON.stringify(id ? { id, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2020-01-01T00:00:00Z' } : { message: 'Invalid fixture session' }))
        return
      }
      if (!url.pathname.startsWith('/rest/v1/') || !['GET', 'HEAD', 'PATCH', 'POST', 'DELETE'].includes(request.method)) {
        response.writeHead(404).end()
        return
      }
      const headers = new Headers()
      for (const key of ['authorization', 'accept', 'accept-profile', 'content-profile', 'content-type', 'prefer', 'range', 'range-unit']) {
        if (typeof request.headers[key] === 'string') headers.set(key, request.headers[key])
      }
      const chunks = []
      let bytes = 0
      for await (const chunk of request) {
        bytes += chunk.length
        if (bytes > 64 * 1024) { response.writeHead(413).end(); return }
        chunks.push(chunk)
      }
      const remote = await internalHttp(request.method, url.pathname.slice('/rest/v1'.length) + url.search, headers, Buffer.concat(chunks))
      for (const key of ['content-type', 'content-range', 'range-unit', 'preference-applied', 'www-authenticate', 'content-profile']) {
        const value = remote.headers.get(key)
        if (value) response.setHeader(key, value)
      }
      response.writeHead(remote.status)
      response.end(remote.body)
    } catch {
      if (!response.headersSent) response.writeHead(502)
      response.end()
    }
  })
}

async function runSmoke() {
  mkdirSync(output, { recursive: true, mode: 0o700 })
  const migrations = readdirSync(join(root, 'supabase/migrations')).filter(file => file.endsWith('.sql')).sort()
  assert.equal(git('merge-base', integrationBase, 'HEAD'), integrationBase)
  // Pin the reviewed bytes, not an unreachable commit in a private worktree.
  // A clean clone of this branch must be able to reproduce the local rehearsal.
  const migrationPins = JSON.parse(sqlFile('v13-migration-checksums.json'))
  assert.deepEqual(migrations, Object.keys(migrationPins).sort())
  assert.deepEqual(migrations.slice(-2), [timestamp, projection])
  assert.equal(migrations.length, 24)
  const hashes = Object.fromEntries(migrations.map(file => [file, sha(join(root, 'supabase/migrations', file))]))
  for (const file of migrations) assert.equal(hashes[file], migrationPins[file])
  for (const [file, hash] of Object.entries(checksums)) assert.equal(hashes[file], hash)
  assert.ok(!readdirSync(root).some(name => /^\.env($|\.)/.test(name) && name !== '.env.example'), 'unexpected environment file')
  const fixtureHome = join(output, 'smoke-runtime-home')
  mkdirSync(fixtureHome, { recursive: true, mode: 0o700 })
  evidence = { integrationBase, recoveredSource, migrations: hashes }

  stage = 'pinned images and private network'
  for (const image of [postgres, postgrest]) assert.equal(dc(['image', 'inspect', image, '--format', '{{.Id}}']).value, image)
  resources.push({ type: 'network', resource: name })
  dc(['network', 'create', '--internal', '--label', `${label}=${name}`, name])
  assert.equal(dc(['network', 'inspect', name, '--format', '{{.Internal}}']).value, 'true')
  resources.push({ type: 'container', resource: pgName })
  dc(['run', '-d', '--pull=never', '--name', pgName, '--label', `${label}=${name}`, '--network', name, '--network-alias', 'db',
    '--entrypoint', '/bin/bash', postgres, '-ceu', [
      'mkdir -p /tmp/mvpg && chown postgres:postgres /tmp/mvpg',
      'gosu postgres initdb -D /tmp/mvpg/data --auth-local=trust --auth-host=scram-sha-256 --no-locale -E UTF8',
      'exec gosu postgres postgres -D /tmp/mvpg/data -c "listen_addresses=*" -c unix_socket_directories=/tmp/mvpg',
    ].join(' && ')])

  stage = 'PostgreSQL fixture startup'
  await ready(() => sql('SELECT 1;', [], { databaseName: 'postgres', failureOk: true }).ok)
  assert.equal(sql('SHOW server_version_num;', ['-At'], { databaseName: 'postgres' }).value, '170011')
  sql(`CREATE DATABASE ${database};`, [], { databaseName: 'postgres' })

  stage = 'baseline and ordered migrations'
  sql(sqlFile('security-api-platform-fixture.sql'), [], { logName: 'platform-sql.log' })
  sql(readFileSync(join(root, 'supabase/bootstrap.sql'), 'utf8'), [], { logName: 'bootstrap-sql.log' })
  let legacyHash
  let legacyInventory
  const legacyRow = "'90000000-0000-4000-8000-000000000001'"
  const legacyDigest = `SELECT md5(jsonb_build_array(id,user_id,title,type,status,progress,total_progress,notes,rating)::text) FROM public.items WHERE id=${legacyRow};`
  // Compare the actual seven-migration data, including collection ownership,
  // not merely one counter or row count. Newly introduced columns are excluded.
  const legacyInventoryQuery = `SELECT jsonb_build_object(
    'items',(SELECT jsonb_agg(jsonb_build_array(id,user_id,title,type,status,progress,total_progress,notes,rating,favorite,genres) ORDER BY id) FROM public.items WHERE user_id::text LIKE '90000000-%'),
    'lists',(SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM public.lists l WHERE user_id::text LIKE '90000000-%'),
    'memberships',(SELECT jsonb_agg(to_jsonb(li) ORDER BY id) FROM public.list_items li WHERE user_id::text LIKE '90000000-%'),
    'profiles',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.profiles p WHERE id::text LIKE '90000000-%'),
    'history',(SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM public.progress_events e WHERE user_id::text LIKE '90000000-%'));`
  for (const [index, file] of migrations.slice(0, -2).entries()) {
    stage = file
    sql(readFileSync(join(root, 'supabase/migrations', file), 'utf8'), [], { logName: file + '.log' })
    if (index === 6) {
      sql(`INSERT INTO auth.users(id) VALUES ('90000000-0000-4000-8000-000000000002');
        INSERT INTO public.profiles(id,is_public) VALUES ('90000000-0000-4000-8000-000000000002',false);
        INSERT INTO public.items(id,user_id,title,type,status,progress,total_progress,notes,rating) VALUES
        (${legacyRow},'90000000-0000-4000-8000-000000000002','Synthetic pre-upgrade Manga','Manga','Reading',12,100,'Synthetic unchanged private note',8);`)
      legacyHash = sql(legacyDigest, ['-At']).value
      sql(sqlFile('v13-legacy-preservation-fixture.sql'), [], { logName: 'v13-legacy-fixture.log' })
      legacyInventory = sql(legacyInventoryQuery, ['-At']).value
    }
  }
  stage = 'timestamp migration safety rehearsal'
  const timestampPath = join(root, 'supabase/migrations', timestamp)
  const untouched = database + '_baseline'
  sql(`CREATE DATABASE ${untouched} TEMPLATE ${database};`, [], { databaseName: 'postgres' })
  dc(['cp', timestampPath, pgName + ':/tmp/timestamp.sql'])
  const timestampChecks = sql(sqlFile('set-updated-at-security-checks.sql'), ['-v', 'migration=/tmp/timestamp.sql'],
    { logName: 'timestamp-safety-sql.log' })
  const timestampAssertions = timestampChecks.value.split('\n').filter(line => line.startsWith('PASS ')).length
  assert.equal(timestampAssertions, 4)
  sql(`ALTER DATABASE ${database} RENAME TO ${database}_timestamp_checks;
ALTER DATABASE ${untouched} RENAME TO ${database};`, [], { databaseName: 'postgres' })

  stage = timestamp
  sql(readFileSync(timestampPath, 'utf8'), [], { logName: timestamp + '.log' })
  stage = projection
  sql(`CREATE ROLE mv_local_migrator NOLOGIN CREATEROLE;
ALTER DATABASE ${database} OWNER TO mv_local_migrator;
ALTER TABLE public.items OWNER TO mv_local_migrator;
ALTER TABLE public.profiles OWNER TO mv_local_migrator;
ALTER VIEW public.public_items OWNER TO mv_local_migrator;`)
  dc(['cp', join(root, 'supabase/migrations', projection), pgName + ':/tmp/projection.sql'])
  sql(sqlFile('public-items-projection-checks.sql'), ['-v', 'migration=/tmp/projection.sql'], { logName: 'projection-sql.log' })
  assert.equal(sql(legacyDigest, ['-At']).value, legacyHash, 'pre-upgrade personal data changed')
  assert.equal(sql(legacyInventoryQuery, ['-At']).value, legacyInventory, 'pre-upgrade items or collections changed')
  stage = 'V1.3 upgraded schema progress and catalog regressions'
  sql(sqlFile('v13-progress-security-checks.sql'), [], { logName: 'v13-progress-security.log' })
  sql(readFileSync(join(root, 'tests/fixtures/book-catalog-pg.sql'), 'utf8'), [], { logName: 'book-catalog-sql.log' })
  sql(readFileSync(join(root, 'tests/fixtures/verified-book-editions-pg.sql'), 'utf8'),
    ['-v', `book_fixture=${readFileSync(join(root, 'tests/fixtures/verified-book-editions.json'), 'utf8')}`],
    { logName: 'book-editions-sql.log' })
  assert.equal(sql(legacyInventoryQuery, ['-At']).value, legacyInventory, 'rolled-back fixture changed preserved data')
  sql(`BEGIN; SET LOCAL ROLE authenticated; SET LOCAL \"request.jwt.claim.sub\" = '90000000-0000-4000-8000-000000000002';
    UPDATE public.items SET volume_progress=2 WHERE id=${legacyRow};
    DO $$ BEGIN IF NOT EXISTS (SELECT FROM public.items WHERE id=${legacyRow} AND progress=12 AND volume_progress=2) THEN RAISE EXCEPTION 'volume changed chapters'; END IF; END $$;
    UPDATE public.items SET progress=13 WHERE id=${legacyRow};
    DO $$ BEGIN IF NOT EXISTS (SELECT FROM public.items WHERE id=${legacyRow} AND progress=13 AND volume_progress=2) THEN RAISE EXCEPTION 'chapters changed volumes'; END IF; END $$;
    UPDATE public.items SET volume_progress=3 WHERE id=${legacyRow};
    DO $$ BEGIN IF NOT EXISTS (SELECT FROM public.items WHERE id=${legacyRow} AND progress=13 AND volume_progress=3) THEN RAISE EXCEPTION 'independent progress failed'; END IF; END $$; ROLLBACK;`)
  assert.equal(sql(legacyDigest, ['-At']).value, legacyHash, 'synthetic rollback failed')
  assert.equal(sql(`SELECT volume_progress IS NULL FROM public.items WHERE id=${legacyRow}`, ['-At']).value, 't')
  stage = 'timestamp metadata after combined migration chain'
  sql(sqlFile('set-updated-at-security-checks.sql'), ['-v', 'check_only=1'], { logName: 'timestamp-sql.log' })
  sql(sqlFile('security-api-page-fixtures.sql'), [], { logName: 'page-fixture-sql.log' })
  sql(`CREATE ROLE fixture_authenticator NOINHERIT LOGIN PASSWORD '${password}';
GRANT anon, authenticated TO fixture_authenticator;`)
  assert.equal(sql(`SELECT
    NOT pg_has_role('fixture_authenticator', 'media_vault_public_items_reader', 'MEMBER')
    AND NOT has_table_privilege('fixture_authenticator','public.items','SELECT')
    AND NOT rolbypassrls AND NOT rolsuper
    FROM pg_roles WHERE rolname='fixture_authenticator';`, ['-At']).value, 't')
  evidence.sql = { postgres: '17.11', predecessorMigrations: 22, securityMigrations: 2,
    projectionAssertions: 6, timestampAssertions, timestampMetadata: 'PASS', sevenMigrationUpgradePreserved: true,
    preservedItems: 15, preservedLists: 2, preservedMemberships: 14, preservedAccounts: 2, preservedProgressEvents: 2,
    preservedInventorySha256: createHash('sha256').update(legacyInventory).digest('hex'),
    chapterVolumeIndependence: true, mangaFamilySecurity: 'PASS', bookCatalogAndEditions: 'PASS', transactionalRollback: true }

  stage = 'PostgREST startup'
  const version = dc(['run', '--rm', '--pull=never', '--network', 'none', '--entrypoint', '/bin/postgrest', postgrest, '--version']).value
  assert.match(version, /16\.5/)
  const subnet = dc(['network', 'inspect', name, '--format', '{{(index .IPAM.Config 0).Subnet}}']).value
  assert.match(subnet, /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)[0-9.]+\/\d+$/)
  dc(['exec', '-i', pgName, '/bin/bash', '-ceu',
    'cat >> /tmp/mvpg/data/pg_hba.conf; gosu postgres pg_ctl -D /tmp/mvpg/data reload'],
    { input: `\nhost ${database} fixture_authenticator ${subnet} scram-sha-256\n` })
  resources.push({ type: 'container', resource: apiName })
  dc(['run', '-d', '--pull=never', '--name', apiName, '--label', `${label}=${name}`, '--network', name, '--network-alias', 'api',
    '-e', `PGRST_DB_URI=postgres://fixture_authenticator:${password}@db:5432/${database}`,
    '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', 'PGRST_DB_MAX_ROWS=2',
    '-e', 'PGRST_JWT_AUD=authenticated', '-e', 'PGRST_LOG_LEVEL=warn', '-e', `PGRST_JWT_SECRET=${secret}`, postgrest],
    { logName: 'postgrest-container-start.log' })
  stage = 'PostgREST schema-cache readiness'
  await ready(async () => (await internalHttp('GET', '/public_items?select=id')).status === 200)
  evidence.postgrest = { version, image: postgrest, schema: 'public', pageCap: 2, dbRole: 'fixture_authenticator', dbTransport: 'SCRAM on private internal Docker network', publishedPorts: 0 }

  stage = 'Next.js build with local gateway'
  const tokens = { anon: token('anon'), owner: token('authenticated', fixture.owner), other: token('authenticated', fixture.other) }
  gateway = fixtureGateway(tokens)
  const apiOrigin = 'http://127.0.0.1:' + await listen(gateway)
  const env = { PATH: process.env.PATH, HOME: fixtureHome, TMPDIR: '/private/tmp', CI: '1', NEXT_TELEMETRY_DISABLED: '1',
    NPM_CONFIG_OFFLINE: 'true', NEXT_PUBLIC_SUPABASE_URL: apiOrigin, NEXT_PUBLIC_SUPABASE_ANON_KEY: tokens.anon }
  const nextBin = join(root, 'node_modules/next/dist/bin/next')
  assert.ok(existsSync(nextBin), 'offline npm ci required')
  run(process.execPath, [nextBin, 'build', '--webpack'], { env, timeout: 90_000, logName: 'http-next-build.log' })
  stage = 'Next.js startup'
  const socket = createServer()
  const appPort = await listen(socket)
  await new Promise(resolve => socket.close(resolve))
  const fd = openSync(join(output, 'http-next-runtime.log'), 'w', 0o600)
  try {
    next = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(appPort)], { cwd: root, env, stdio: ['ignore', fd, fd] })
  } finally { closeSync(fd) }
  const appOrigin = 'http://127.0.0.1:' + appPort
  await ready(async () => (await fetch(appOrigin + '/login', { signal: AbortSignal.timeout(2_000), redirect: 'manual' })).status === 200)

  stage = 'real HTTP assertions'
  evidence.http = await runHttpCases({ apiOrigin, appOrigin, tokens, report,
    cookies: role => `media-vault-access-token=${tokens[role]}; media-vault-refresh-token=synthetic-refresh-placeholder` })
  evidence.next = 'Next.js production Webpack build served on loopback'
  evidence.auth = 'Synthetic Auth user lookup only; PostgREST verifies locally signed tokens'
  assert.equal(evidence.http.failed, 0)
  if (process.env.MEDIA_VAULT_LOCAL_BROWSER === '1') {
    stage = 'V1.3 local browser acceptance'
    const { runBrowserCases } = await import('./v13-local-browser-cases.mjs')
    evidence.browser = await runBrowserCases({ appOrigin, tokens, output, report })
    assert.equal(evidence.browser.failed, 0)
  }
}

async function cleanup() {
  let complete = true
  if (next && next.exitCode === null && next.signalCode === null) {
    const exited = once(next, 'exit')
    next.kill()
    await Promise.race([exited, delay(3_000)])
    if (next.exitCode === null && next.signalCode === null) { next.kill('SIGKILL'); await exited }
  }
  if (gateway) await new Promise(resolve => { gateway.close(resolve); gateway.closeAllConnections() })
  for (const { type, resource } of [...resources].reverse()) {
    const selector = type === 'container' ? '.Config.Labels' : '.Labels'
    const marker = dc([type, 'inspect', resource, '--format', `{{index ${selector} "${label}"}}`], { failureOk: true })
    if (!marker.ok) continue
    if (marker.value !== name) { complete = false; continue }
    const removeArgs = type === 'container' ? ['container', 'rm', '-fv', resource] : ['network', 'rm', resource]
    if (!dc(removeArgs, { failureOk: true }).ok || dc([type, 'inspect', resource], { failureOk: true }).ok) complete = false
  }
  return complete
}

let result = 'FAIL'
try {
  await runSmoke()
  result = 'PASS'
} catch {
  console.error(`Smoke stopped at ${stage}. Local logs contain runtime diagnostics.`)
  if (stage.startsWith('PostgREST')) dc(['logs', apiName], { failureOk: true, logName: 'postgrest-runtime.log' })
} finally {
  const clean = await cleanup()
  if (!clean) result = 'FAIL'
  writeFileSync(join(output, 'data-api-smoke-receipt.json'), JSON.stringify({
    result, stage, cleanup: clean ? 'PASS' : 'FAIL', reports: checks, ...evidence,
  }, null, 2) + '\n', { mode: 0o600 })
  process.exitCode = result === 'PASS' ? 0 : 1
}
