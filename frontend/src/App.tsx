import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { Layout } from './components/Layout'
import { RouteError } from './components/RouteError'
import { Skeleton } from './components/ui'

// Route-level code splitting: each page (and Recharts, used by a few) loads on demand.
const pages = {
  Overview: lazy(() => import('./pages/Overview').then((m) => ({ default: m.OverviewPage }))),
  Cases: lazy(() => import('./pages/Cases').then((m) => ({ default: m.CasesPage }))),
  CaseDetail: lazy(() => import('./pages/CaseDetail').then((m) => ({ default: m.CaseDetailPage }))),
  SpendAudit: lazy(() => import('./pages/SpendAudit').then((m) => ({ default: m.SpendAuditPage }))),
  SpendVendor: lazy(() => import('./pages/SpendVendor').then((m) => ({ default: m.SpendVendorPage }))),
  Reconciliation: lazy(() => import('./pages/Reconciliation').then((m) => ({ default: m.ReconciliationPage }))),
  Controls: lazy(() => import('./pages/Controls').then((m) => ({ default: m.ControlsPage }))),
  Vendors: lazy(() => import('./pages/Vendors').then((m) => ({ default: m.VendorsPage }))),
  VendorDetail: lazy(() => import('./pages/VendorDetail').then((m) => ({ default: m.VendorDetailPage }))),
  Copilot: lazy(() => import('./pages/Copilot').then((m) => ({ default: m.CopilotPage }))),
  NotFound: lazy(() => import('./pages/NotFound').then((m) => ({ default: m.NotFound }))),
}

function el(Page: LazyExoticComponent<ComponentType>) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Page />
    </Suspense>
  )
}

const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      {
        // Pathless boundary: a page error renders inside the layout, not over it.
        errorElement: <RouteError />,
        children: [
          { path: '/', element: el(pages.Overview) },
          { path: '/cases', element: el(pages.Cases) },
          { path: '/cases/:id', element: el(pages.CaseDetail) },
          { path: '/spend', element: el(pages.SpendAudit) },
          { path: '/spend/vendors/:key', element: el(pages.SpendVendor) },
          { path: '/reconciliation', element: el(pages.Reconciliation) },
          { path: '/controls', element: el(pages.Controls) },
          { path: '/vendors', element: el(pages.Vendors) },
          { path: '/vendors/:id', element: el(pages.VendorDetail) },
          { path: '/copilot', element: el(pages.Copilot) },
          { path: '*', element: el(pages.NotFound) },
        ],
      },
    ],
  },
])

export default function App() {
  return <RouterProvider router={router} />
}
