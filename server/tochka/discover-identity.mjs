import 'dotenv/config'
import { discoverBankIdentity } from './identity.mjs'

try {
  const { customerCode, merchantId } = await discoverBankIdentity()
  console.log(`TOCHKA_CUSTOMER_CODE=${customerCode}`)
  console.log(`TOCHKA_MERCHANT_ID=${merchantId}`)
} catch (error) {
  // Never print API responses, tokens or other customers' identifiers.
  console.error('Получение идентификаторов остановлено:', error.message)
  process.exitCode = 1
}
