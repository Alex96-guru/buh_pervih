import 'dotenv/config'
import { checkBankIdentity } from './identity.mjs'
import { checkGrantedPermissions } from './permissions.mjs'

try {
  await checkBankIdentity()
  console.log('Организация и активная торговая точка подтверждены')
  const access = await checkGrantedPermissions()
  if (access.missing.length || access.forbidden.length || access.unexpected.length || access.nonTargetPermissions) {
    throw new Error('Набор разрешений JWT не соответствует требованиям')
  }
  console.log('Необходимые разрешения подтверждены; лишних прав на счета и исходящие переводы нет')
  console.log(access.hasWebhookPermission ? 'Доступ к управлению вебхуками есть' : 'Доступа к управлению вебхуками нет')
} catch (error) {
  // Never print API responses, identifiers or tokens.
  console.error('Проверка организации не пройдена:', error.message)
  process.exitCode = 1
}
