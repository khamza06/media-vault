import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
const sql = readFileSync('supabase/migrations/20261029183420_legacy_metadata_public_projection.sql', 'utf8')
const statements = sql.replace(/--[^\n]*/g, '')
describe('forward public metadata projection migration (static checks)', () => {
  it('preserves public-profile selection and excludes every unknown metadata column at the database API boundary', () => {
    expect(statements).toMatch(/CREATE OR REPLACE VIEW public\.public_items/)
    expect(statements).toMatch(/security_barrier = true, security_invoker = false/)
    expect(statements).toMatch(/WHERE p\.is_public = true/)
    expect(statements).toMatch(/NULL::text AS image_url/)
    expect(statements).toMatch(/ARRAY\[\]::text\[\] AS genres/)
    expect(statements).toMatch(/NULL::numeric AS external_rating_value/)
    expect(statements).toMatch(/NULL::text AS external_id/)
    expect(statements).not.toMatch(/\bi\.(?:title|notes|image_url|genres|external_rating_value|external_id)\b|SELECT\s+\*/i)
  })
  it('contains no record rewrite, deletion, new table or expanded grants', () => {
    expect(statements).not.toMatch(/\b(?:UPDATE|DELETE|INSERT|TRUNCATE|DROP)\b|ALTER TABLE|CREATE TABLE/i)
    expect(statements).toMatch(/GRANT SELECT ON public\.public_items TO anon, authenticated/)
    expect(statements).toMatch(/REVOKE ALL ON public\.public_items FROM PUBLIC, anon, authenticated/)
  })
})
