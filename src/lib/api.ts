import type { Service } from './catalog'
import type { AdminOrder, Order, OrderDialog, OrderFile, OrderMessage, PaymentMethod, RelatedOrder } from './orders'

export type ClientType = 'ip' | 'ooo' | 'person'
export type LegalConsentSelection = { personalData: boolean; publicOffer: boolean }
export type LegalConsentConfig =
  | { enabled: false }
  | { enabled: true; documents: { personalData: { version: string; url: string }; publicOffer: { version: string; url: string } } }

/** Всё, что админ заполняет в форме услуги; адрес сервер придумает сам. */
export type ServicePayload = Omit<Service, 'id' | 'slug' | 'hasFile'> & { fileId?: string | null }

export type ApiUser = {
  id: string
  fullName: string
  email: string | null
  phone: string
  clientType: ClientType
  role: 'client' | 'admin'
  instructionManager: boolean
  emailVerified: boolean
}

export type AdminUser = ApiUser & {
  companyName: string | null
  inn: string | null
  createdAt: string
}

/** Ошибка с текстом для пользователя и полем, к которому её привязать. */
export class ApiError extends Error {
  field?: string
  status: number
  needsEmailVerification?: boolean

  constructor(message: string, status: number, field?: string, needsEmailVerification?: boolean) {
    super(message)
    this.status = status
    this.field = field
    this.needsEmailVerification = needsEmailVerification
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response

  try {
    response = await fetch(path, {
      // Без этого cookie сессии не уйдёт и не вернётся.
      credentials: 'same-origin',
      headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
      ...init,
    })
  } catch {
    throw new ApiError('Сервер недоступен. Проверьте соединение', 0)
  }

  if (response.status === 204) return undefined as T

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    throw new ApiError(
      data?.error ?? 'Что-то пошло не так',
      response.status,
      data?.field,
      data?.needsEmailVerification,
    )
  }

  return data as T
}

export async function uploadOrderFile(orderId: string, file: File): Promise<OrderFile> {
  let response: Response
  try {
    response = await fetch(`/api/orders/${encodeURIComponent(orderId)}/files`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
        'X-File-Type': file.type || 'application/octet-stream',
      },
      body: file,
    })
  } catch {
    throw new ApiError('Не удалось загрузить файл. Проверьте соединение', 0)
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(data?.error ?? 'Не удалось загрузить файл', response.status)
  return data.file as OrderFile
}

export type RegisterPayload = {
  fullName: string
  email: string
  phone: string
  password: string
  clientType: ClientType
  companyName?: string
  inn?: string
  consents?: LegalConsentSelection
}

export const api = {
  legalConsentConfig: () => request<LegalConsentConfig>('/api/legal/consents'),
  me: () => request<{ user: ApiUser }>('/api/auth/me'),

  register: (payload: RegisterPayload) =>
    request<{ user: ApiUser; needsEmailVerification?: boolean; emailSent?: boolean }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyEmail: (token: string) => request<{ message: string }>('/api/auth/verify-email', {
    method: 'POST', body: JSON.stringify({ token }),
  }),

  resendVerification: (email: string) => request<{ message: string }>('/api/auth/resend-verification', {
    method: 'POST', body: JSON.stringify({ email }),
  }),

  login: (login: string, password: string) =>
    request<{ user: ApiUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ login, password }),
    }),

  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),

  services: () => request<{ services: Service[] }>('/api/services', { cache: 'no-store' }),

  service: (slug: string) =>
    request<{ service: Service }>(`/api/services/${encodeURIComponent(slug)}`),

  orders: () => request<{ orders: Order[] }>('/api/orders'),

  orderDialogs: () => request<{ dialogs: OrderDialog[] }>('/api/orders/dialogs'),

  markOrderMessagesRead: (id: string) =>
    request<void>(`/api/orders/${encodeURIComponent(id)}/messages/read`, { method: 'POST' }),

  order: (id: string) => request<{ order: Order; relatedOrders: RelatedOrder[] }>(`/api/orders/${encodeURIComponent(id)}`),

  orderMessages: (id: string) =>
    request<{ messages: OrderMessage[] }>(`/api/orders/${encodeURIComponent(id)}/messages`),

  orderFiles: (id: string) =>
    request<{ files: OrderFile[] }>(`/api/orders/${encodeURIComponent(id)}/files`),

  deleteOrderFile: (orderId: string, fileId: string) =>
    request<void>(`/api/orders/${encodeURIComponent(orderId)}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' }),

  sendOrderMessage: (id: string, body: string) =>
    request<{ message: OrderMessage }>(`/api/orders/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    }),

  createOrder: (slug: string, comment: string, parentOrderId?: string, services?: string[], consents?: LegalConsentSelection) =>
    request<{ order: Order }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ slug, comment, parentOrderId, services, consents }),
    }),

  payOrder: (id: string, method: PaymentMethod) =>
    request<{ order?: Order; paymentUrl?: string }>(`/api/orders/${encodeURIComponent(id)}/pay`, {
      method: 'POST',
      body: JSON.stringify({ method }),
    }),

  orderPayment: (id: string) => request<{ order: Order; payment: { status: string } | null }>(`/api/orders/${encodeURIComponent(id)}/payment`),
  orderPaymentConfig: (id: string) => request<{ enabled: boolean }>(`/api/orders/payment-config?orderId=${encodeURIComponent(id)}`),
  adminOrderPayment: (id: string) => request<{ payment: { amount: string; currency: string; status: string; payment_method: string | null; paid_at: string | null; operation_id: string | null } | null }>(`/api/admin/orders/${encodeURIComponent(id)}/payment`),
  adminCheckOrderPayment: (id: string) => request<{ status: string }>(`/api/admin/orders/${encodeURIComponent(id)}/payment/check`, { method: 'POST' }),
  adminPayments: () => request<{ payments: Array<{ id: string; order_id: string | null; instruction_purchase_id: string | null; payment_link_id: string; operation_id: string | null; amount: string; currency: string; status: string; payment_method: string | null; paid_at: string | null; created_at: string }> }>('/api/admin/payments'),
  adminReconcilePayment: (id: string, operationId: string) => request<{ status: string }>(`/api/admin/payments/${encodeURIComponent(id)}/reconcile`, { method: 'POST', body: JSON.stringify({ operationId }) }),
  adminCloseUncertainPayment: (id: string) => request<{ status: string }>(`/api/admin/payments/${encodeURIComponent(id)}/close-uncertain`, { method: 'POST', body: JSON.stringify({ confirm: true }) }),
  payInstruction: (token: string, consents?: LegalConsentSelection) => request<{ paymentUrl: string }>(`/api/instruction-purchases/${encodeURIComponent(token)}/pay`, { method: 'POST', body: JSON.stringify({ consents }) }),
  instructionPurchasePayment: (token: string) => request<{ purchase: InstructionPurchase; paymentStatus: string | null }>(`/api/instruction-purchases/${encodeURIComponent(token)}/payment`),
  requestInstructionRecovery: (email: string, consents?: LegalConsentSelection) => request<{ message: string }>('/api/instruction-purchases/recover/request', { method: 'POST', body: JSON.stringify({ email, consents }) }),
  completeInstructionRecovery: (token: string) => request<{ accessToken: string }>('/api/instruction-purchases/recover/complete', { method: 'POST', body: JSON.stringify({ token }) }),

  cancelOrder: (id: string) =>
    request<{ order: Order }>(`/api/orders/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),

  adminCreateService: (payload: ServicePayload) =>
    request<{ service: Service }>('/api/admin/services', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateService: (id: string, payload: ServicePayload) =>
    request<{ service: Service }>(`/api/admin/services/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  adminDeleteService: (id: string) =>
    request<void>(`/api/admin/services/${id}`, { method: 'DELETE' }),

  adminServices: () => request<{ services: Service[] }>('/api/admin/services'),

  instructionPaymentConfig: () => request<{ testPaymentsEnabled: boolean; paymentsEnabled: boolean }>('/api/instruction-purchases/config'),
  createInstructionPurchase: (slug: string, email: string, consents?: LegalConsentSelection) => request<{ purchase: InstructionPurchase; accessToken: string }>('/api/instruction-purchases', {
    method: 'POST', body: JSON.stringify({ slug, email, consents }),
  }),
  instructionPurchase: (token: string) => request<{ purchase: InstructionPurchase; testPaymentsEnabled: boolean }>(`/api/instruction-purchases/${encodeURIComponent(token)}`),
  testPayInstruction: (token: string, method: PaymentMethod, consents?: LegalConsentSelection) => request<{ purchase: InstructionPurchase; download: InstructionDownload }>(`/api/instruction-purchases/${encodeURIComponent(token)}/test-pay`, {
    method: 'POST', body: JSON.stringify({ method, consents }),
  }),
  instructionDownloadLink: (token: string) => request<{ download: InstructionDownload }>(`/api/instruction-purchases/${encodeURIComponent(token)}/download-link`, { method: 'POST' }),

  adminUsers: (search = '') =>
    request<{ total: number; users: AdminUser[] }>(
      `/api/admin/users${search ? `?search=${encodeURIComponent(search)}` : ''}`,
    ),

  adminOrders: (offset = 0) =>
    request<{ total: number; orders: AdminOrder[] }>(`/api/admin/orders?limit=50&offset=${offset}`),

  adminSetOrderStatus: (id: string, status: AdminOrder['status']) =>
    request<{ order: Pick<AdminOrder, 'id' | 'status' | 'finalAmount' | 'updatedAt'> }>(`/api/admin/orders/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  adminSetOrderAmount: (id: string, finalAmount: number | null) =>
    request<{ order: Pick<AdminOrder, 'id' | 'status' | 'finalAmount' | 'updatedAt'> }>(`/api/admin/orders/${encodeURIComponent(id)}/amount`, {
      method: 'PATCH',
      body: JSON.stringify({ finalAmount }),
    }),

  adminIssueOrderInvoice: (id: string) =>
    request<{ order: Pick<AdminOrder, 'id' | 'status' | 'finalAmount' | 'updatedAt'> }>(`/api/admin/orders/${encodeURIComponent(id)}/invoice`, { method: 'POST' }),
}

export type InstructionPurchase = { id: string; title: string; amount: number; status: 'pending' | 'paid'; paidAt: string | null; accessExpiresAt: string }
export type InstructionDownload = { url: string; expiresAt: string }

export async function uploadInstructionFile(file: File): Promise<string> {
  const response = await fetch('/api/admin/services/instruction-files', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
    body: file,
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(data?.error ?? 'Не удалось загрузить файл', response.status)
  return data.fileId as string
}
