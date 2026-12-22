/** Удаляет только временные записи. Все условия привязаны к истечению срока
 * или использованию токена; аккаунты, заказы, файлы и платежи не затрагиваются. */
export async function cleanupTransientData(db) {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const sessions = await client.query('DELETE FROM sessions WHERE expires_at <= now()')
    const authRateLimits = await client.query('DELETE FROM auth_rate_limits WHERE expires_at <= now()')
    const userTokens = await client.query('DELETE FROM user_tokens WHERE expires_at <= now() OR used_at IS NOT NULL')
    const instructionRecoveryTokens = await client.query(
      'DELETE FROM instruction_recovery_tokens WHERE expires_at <= now() OR consumed_at IS NOT NULL',
    )
    const instructionDownloadTokens = await client.query(
      'DELETE FROM instruction_download_tokens WHERE expires_at <= now()',
    )
    await client.query('COMMIT')
    return {
      sessions: sessions.rowCount,
      authRateLimits: authRateLimits.rowCount,
      userTokens: userTokens.rowCount,
      instructionRecoveryTokens: instructionRecoveryTokens.rowCount,
      instructionDownloadTokens: instructionDownloadTokens.rowCount,
    }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
