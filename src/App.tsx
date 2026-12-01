import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { ForgotPasswordPage, Login, RegisterPage, TokenPasswordPage } from './pages/Login';
import { NotFound } from './pages/NotFound';
import { ROUTES, RoutePage } from './routes';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/activate" element={<TokenPasswordPage mode="activate" />} />
        <Route path="/reset-password" element={<TokenPasswordPage mode="reset" />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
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
