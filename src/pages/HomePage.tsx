import { Footer } from '../components/Footer'
import { Header } from '../components/Header'
import { Audience } from '../sections/Audience'
import { Contacts } from '../sections/Contacts'
import { Faq } from '../sections/Faq'
import { Hero } from '../sections/Hero'
import { Process } from '../sections/Process'
import { Reviews } from '../sections/Reviews'
import { Services } from '../sections/Services'
import { Start } from '../sections/Start'
import { Team } from '../sections/Team'
import { useEffect } from 'react'
import { useServices } from '../lib/useServices'

export function HomePage() {
  const { services, loading, error, reload } = useServices()

  useEffect(() => {
    const refresh = () => { if (!document.hidden) reload() }
    const timer = window.setInterval(refresh, 60_000)
    window.addEventListener('focus', refresh)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [reload])

  return (
    <div className="min-h-full w-full bg-[var(--surface)]">
      <Header />
      <main>
        <Hero />
        <Start services={services} loading={loading} error={error} />
        <Services services={services} loading={loading} error={error} />
        <Audience />
        <Process />
        <Team />
        <Reviews />
        <Faq />
        <Contacts />
      </main>
      <Footer />
    </div>
  )
}
