import { getAccounts, getCustomers, getRetailers, tochkaConfig } from './client.mjs'

export const EXPECTED_INN = '5981014378'
export const EXPECTED_NAME = 'ООО ЦБО БУХГАЛТЕРИЯ ПЕРВЫХ'
export const EXPECTED_FULL_NAME = 'ООО ЦЕНТР БУХГАЛТЕРСКОГО ОБСЛУЖИВАНИЯ БУХГАЛТЕРИЯ ПЕРВЫХ'

const normalizeName = (value) => String(value || '').replace(/[«»".]/g, '').replace(/\s+/g, ' ').trim().toUpperCase()
  .replace(/^ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ /, 'ООО ')

function expectedCustomer(customers) {
  // Get Customers List can include a Personal customer record. That record is
  // not evidence that the token can read personal bank accounts.
  const businesses = customers.filter((item) => item.customerType === 'Business')
  if (businesses.length !== 1 || customers.some((item) => !['Business', 'Personal'].includes(item.customerType))) {
    throw new Error('Unexpected business customer access: stop configuration')
  }
  const customer = businesses[0]
  if (customer.taxCode !== EXPECTED_INN ||
      normalizeName(customer.fullName) !== EXPECTED_FULL_NAME ||
      normalizeName(customer.shortName) !== EXPECTED_NAME || !/^\d{9}$/.test(customer.customerCode)) {
    throw new Error('Customer identity mismatch: stop configuration')
  }
  return customer
}

function list(data, key) {
  const value = data?.Data?.[key]
  if (!Array.isArray(value)) throw new Error(`Unexpected ${key} response`)
  return value
}

export function verifyBankIdentity(customersResponse, retailersResponse, config = tochkaConfig()) {
  const customers = list(customersResponse, 'Customer')
  const customer = expectedCustomer(customers)
  if (customer.customerCode !== config.customerCode) {
    throw new Error('Customer identity mismatch: stop configuration')
  }
  const retailers = list(retailersResponse, 'Retailer')
  const active = retailers.filter((item) => item.merchantId === config.merchantId &&
    item.status === 'REG' && item.isActive === true)
  if (active.length !== 1 || retailers.some((item) => item.customerCode && item.customerCode !== config.customerCode)) {
    throw new Error('Retailer identity mismatch: stop configuration')
  }
  return { customerCode: customer.customerCode, merchantId: active[0].merchantId }
}

export function verifyAccessibleAccounts(accountsResponse, customerCode) {
  const accounts = list(accountsResponse, 'Account')
  // Do not assume the first page represents every account the token can read.
  if (accountsResponse?.Meta?.totalPages !== 1 || accounts.some((account) =>
    account.accountType !== 'Business' || account.customerCode !== customerCode)) {
    throw new Error('Personal or other company account access: stop configuration')
  }
  return accounts.length
}

export async function checkAccessibleAccounts(options = {}) {
  const config = options.config || tochkaConfig()
  if (!config.customerCode) throw new Error('Bank identifiers are missing')
  return verifyAccessibleAccounts(await getAccounts(options), config.customerCode)
}

export async function discoverBankIdentity(options = {}) {
  const customers = await getCustomers(options)
  const customer = expectedCustomer(list(customers, 'Customer'))
  const retailers = await getRetailers(customer.customerCode, options)
  const entries = list(retailers, 'Retailer')
  if (entries.some((item) => item.customerCode && item.customerCode !== customer.customerCode)) {
    throw new Error('Retailer identity mismatch: stop configuration')
  }
  const active = entries.filter((item) => item.status === 'REG' && item.isActive === true &&
    /^\d{15}$/.test(item.merchantId))
  if (active.length !== 1) throw new Error('Expected exactly one active retailer: stop configuration')
  return verifyBankIdentity(customers, retailers, {
    ...(options.config || tochkaConfig()), customerCode: customer.customerCode, merchantId: active[0].merchantId,
  })
}

export async function checkBankIdentity(options = {}) {
  const config = options.config || tochkaConfig()
  if (!config.customerCode || !config.merchantId) throw new Error('Bank identifiers are missing')
  const customers = await getCustomers(options)
  // Stop before requesting retailers if access includes another business.
  expectedCustomer(list(customers, 'Customer'))
  const retailers = await getRetailers(config.customerCode, options)
  return verifyBankIdentity(customers, retailers, config)
}
