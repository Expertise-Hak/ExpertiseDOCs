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
  const [editFormId, setEditFormId] = useState<number | null>(null);

  if (loading) return <div className="loader">Загрузка…</div>;
  if (!user) return <LoginPage />;

  function openWizard(formId: number | null = null) {
    setEditFormId(formId);
    setPage('wizard');
  }

  function backToList() {
    setEditFormId(null);
    setPage('requests');
  }

  return (
    <>
      <DashboardPage onNavigate={setPage} currentPage={page} />
      {page === 'requests' && (
        <RequestsPage
          onCreate={() => openWizard(null)}
          onEdit={(id) => openWizard(id)}
        />
      )}
      {page === 'wizard' && (
        <RequestWizardPage
          formId={editFormId}
          onDone={backToList}
          onCancel={backToList}
        />
      )}
      {page === 'certificate' && (
        <AuthorCertificatePage onBack={backToList} />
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