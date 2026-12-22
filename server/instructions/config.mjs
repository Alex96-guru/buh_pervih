// Olga's administrator account uses the business mailbox. An environment override
// remains available if the account is changed later.
export const instructionManagerEmail = process.env.INSTRUCTION_MANAGER_EMAIL?.trim().toLowerCase() || 'buhpervih@yandex.ru'

export function isInstructionManager(user) {
  return user?.role === 'admin' && user.email?.toLowerCase() === instructionManagerEmail
}
