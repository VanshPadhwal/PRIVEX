import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { Login } from './pages/Login';
import { NotFound } from './pages/NotFound';
import { ROUTES, RoutePage } from './routes';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<AppShell />}>
          {ROUTES.map((r) =>
            r.path === '/' ? <Route key={r.path} index element={<RoutePage route={r} />} /> : <Route key={r.path} path={r.path.slice(1)} element={<RoutePage route={r} />} />,
          )}
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
