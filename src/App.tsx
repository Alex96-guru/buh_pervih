import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './lib/auth'
import { CATALOG_PATH } from './lib/catalog'
import { CONTACTS_PATH } from './lib/content'
import { AboutPage } from './pages/AboutPage'
import { AdminPage } from './pages/AdminPage'
import { CabinetPage } from './pages/CabinetPage'
import { CatalogPage } from './pages/CatalogPage'
import { CheckoutPage } from './pages/CheckoutPage'
import { ContactsPage } from './pages/ContactsPage'
import { HomePage } from './pages/HomePage'
import { LoginPage } from './pages/LoginPage'
import { OrderPage } from './pages/OrderPage'
import { PaymentResultPage } from './pages/PaymentResultPage'
import { InstructionRecoveryPage } from './pages/InstructionRecoveryPage'
import { PrivacyPage } from './pages/PrivacyPage'
import { RegisterPage } from './pages/RegisterPage'
import { ServicePage } from './pages/ServicePage'
import { VerifyEmailPage } from './pages/VerifyEmailPage'

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path={CATALOG_PATH} element={<CatalogPage />} />
          <Route path={`${CATALOG_PATH}/:slug`} element={<ServicePage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path={CONTACTS_PATH} element={<ContactsPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/checkout/:slug" element={<CheckoutPage />} />
          <Route path="/orders/:id" element={<OrderPage />} />
          <Route path="/payment/success" element={<PaymentResultPage />} />
          <Route path="/payment/fail" element={<PaymentResultPage failed />} />
          <Route path="/instructions/recover" element={<InstructionRecoveryPage />} />
          <Route path="/cabinet" element={<CabinetPage />} />
          <Route path="/admin" element={<AdminPage />} />
          {/* Неизвестный адрес — показываем главную, чтобы не ловить пустой экран. */}
          <Route path="*" element={<HomePage />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  )
}
