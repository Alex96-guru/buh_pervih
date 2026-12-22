import { pool } from './pool.mjs'
import { cleanupTransientData } from './cleanup.mjs'

try {
  const counts = await cleanupTransientData(pool)
  // В журнал попадают только количества, без адресов, IP, токенов и данных клиентов.
  console.log(JSON.stringify({ event: 'transient_data_cleanup', ...counts }))
} catch (error) {
  console.error('Transient data cleanup failed:', error.code || error.name || 'unknown')
  process.exitCode = 1
} finally {
  await pool.end()
}
