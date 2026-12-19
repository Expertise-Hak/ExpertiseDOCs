import { useState } from 'react';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { RequestsPage } from './pages/RequestsPage';
import { RequestWizardPage } from './pages/RequestWizardPage';
import { AuthorCertificatePage } from './pages/AuthorCertificatePage';

type Page = 'requests' | 'wizard' | 'certificate';

function Root() {
  const { user, loading } = useAuth();
  const [page, setPage] = useState<Page>('requests');

  if (loading) return <div className="loader">Загрузка…</div>;
  if (!user) return <LoginPage />;

  return (
    <>
      <DashboardPage onNavigate={setPage} currentPage={page} />
      {page === 'requests' && <RequestsPage onCreate={() => setPage('wizard')} />}
      {page === 'wizard' && (
        <RequestWizardPage
          onDone={() => setPage('requests')}
          onCancel={() => setPage('requests')}
        />
      )}
      {page === 'certificate' && (
        <AuthorCertificatePage onBack={() => setPage('requests')} />
      )}
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Root />
    </AuthProvider>
  );
}