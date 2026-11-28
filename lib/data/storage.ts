import 'server-only'

// Keep the existing post-commit API, but retain every object. A reference lookup
// followed by Storage.remove races with another item acquiring that reference.
// Re-enable only with an independently reviewed atomic retention/GC design.
export async function deleteOwnedCoverByPublicUrl(_url: string | null | undefined): Promise<void> {
  // No network calls: cleanup cannot fail an already committed item change.
  void _url
}
