import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import Sidebar from './components/Sidebar'
import Login from './pages/auth/Login'
import Dashboard from './pages/dashboard/Dashboard'
import Farmers from './pages/farmers/Farmers'
import Farms from './pages/farms/Farms'
import FarmOps from './pages/farms/FarmOps'
import Compliance from './pages/compliance/Compliance'
import Certification from './pages/certification/Certification'
import Quality from './pages/quality/Quality'
import Traceability from './pages/traceability/Traceability'
import Packhouse from './pages/traceability/Packhouse'
import ExportDocs from './pages/export_docs/ExportDocs'
import Rejection from './pages/rejection/Rejection'
import FoodSafety from './pages/food_safety/FoodSafety'
import Workers from './pages/workers/Workers'
import Training from './pages/training/Training'
import Logistics from './pages/logistics/Logistics'
import Market from './pages/market/Market'
import Finance from './pages/finance/Finance'
import Analytics from './pages/analytics/Analytics'
import AIAssistant from './pages/ai/AIAssistant'
import ShockRadar from './pages/shock_radar/ShockRadar'
import Admin from './pages/admin/Admin'
import Weather from './pages/weather/Weather'
import ESG from './pages/esg/ESG'
import Agrovet from './pages/agrovet/Agrovet'
import Production from './pages/production/Production'
import OpenAPI from './pages/open_api/OpenAPI'
import Passport from './pages/public/Passport'
import FieldApp from './field/FieldApp'

function Layout() {
  const { user } = useAuth()
  if (!user) return <Navigate to="/login" replace />
  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      <Sidebar />
      <main style={{ flex: 1, padding: '28px 32px', overflowY: 'auto', maxWidth: 'calc(100vw - 220px)' }}>
        <Outlet />
      </main>
    </div>
  )
}

function PublicRoute() {
  const { user } = useAuth()
  if (user) return <Navigate to="/" replace />
  return <Outlet />
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public lot passport: open to everyone, logged in or not */}
          <Route path="/v/:code" element={<Passport />} />
          {/* Field app for shared phones: its own sign-in and layout, works offline */}
          <Route path="/field/*" element={<FieldApp />} />
          <Route element={<PublicRoute />}>
            <Route path="/login" element={<Login />} />
          </Route>
          <Route element={<Layout />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/farmers" element={<Farmers />} />
            <Route path="/farms" element={<Farms />} />
            <Route path="/farm-ops" element={<FarmOps />} />
            <Route path="/compliance" element={<Compliance />} />
            <Route path="/certification" element={<Certification />} />
            <Route path="/quality" element={<Quality />} />
            <Route path="/traceability" element={<Traceability />} />
            <Route path="/packhouse" element={<Packhouse />} />
            <Route path="/export-docs" element={<ExportDocs />} />
            <Route path="/rejection" element={<Rejection />} />
            <Route path="/food-safety" element={<FoodSafety />} />
            <Route path="/workers" element={<Workers />} />
            <Route path="/training" element={<Training />} />
            <Route path="/logistics" element={<Logistics />} />
            <Route path="/market" element={<Market />} />
            <Route path="/finance" element={<Finance />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/ai" element={<AIAssistant />} />
            <Route path="/shock-radar" element={<ShockRadar />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/weather" element={<Weather />} />
            <Route path="/esg" element={<ESG />} />
            <Route path="/agrovet" element={<Agrovet />} />
            <Route path="/production" element={<Production />} />
            <Route path="/open-api" element={<OpenAPI />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
