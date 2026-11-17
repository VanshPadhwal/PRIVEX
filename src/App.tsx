import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard/Dashboard';
import { AccessExplorer } from './pages/AccessExplorer/AccessExplorer';
import { People } from './pages/People/People';
import { Databases } from './pages/Databases/Databases';
import { Requests } from './pages/Requests/Requests';
import { Approvals } from './pages/Approvals/Approvals';
import { TemporaryAccess } from './pages/TemporaryAccess/TemporaryAccess';
import { RiskCenter } from './pages/RiskCenter/RiskCenter';
import { AccessReviews } from './pages/AccessReviews/AccessReviews';
import { EmergencyAccessPage } from './pages/EmergencyAccess/EmergencyAccess';
import { AuditTrail } from './pages/AuditTrail/AuditTrail';
import { Reports } from './pages/Reports/Reports';
import { SettingsPage } from './pages/Settings/Settings';
import { Help } from './pages/Help/Help';
import { Profile } from './pages/Profile/Profile';
import { NotFound } from './pages/NotFound';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<AppShell />}>
          <Route index element={<Dashboard />} />
          <Route path="access-explorer" element={<AccessExplorer />} />
          <Route path="people" element={<People />} />
          <Route path="databases" element={<Databases />} />
          <Route path="access-requests" element={<Requests />} />
          <Route path="approvals" element={<Approvals />} />
          <Route path="temporary-access" element={<TemporaryAccess />} />
          <Route path="risk-center" element={<RiskCenter />} />
          <Route path="access-reviews" element={<AccessReviews />} />
          <Route path="emergency-access" element={<EmergencyAccessPage />} />
          <Route path="audit-trail" element={<AuditTrail />} />
          <Route path="reports" element={<Reports />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="help" element={<Help />} />
          <Route path="profile" element={<Profile />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
