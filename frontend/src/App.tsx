import { lazy, Suspense } from 'react';
import { ExpertPage } from './pages/ExpertPage';
import { useState, useRef } from 'react';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { SecretaryPage } from './pages/SecretaryPage';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { RequestsPage } from './pages/RequestsPage';
import { RequestWizardPage } from './pages/RequestWizardPage';
import { AuthorCertificatePage } from './pages/AuthorCertificatePage';

const AdminPage = lazy(() => import('./pages/AdminPage'));

type Page = 'requests' | 'wizard' | 'certificate';

function Root() {
  const { user, loading } = useAuth();
  const [page, setPage] = useState<Page>('requests');
  const [editFormId, setEditFormId] = useState<number | null>(null);

  const [detail, setDetail] = useState<number | null>(null);
  const savedId = useRef<number | null>(null);
  const [owner, setOwner] = useState<number>();

  if (loading) return <div className="loader">Загрузка…</div>;
  if (!user) return <LoginPage />;

  if (user.role === 'admin') return <Suspense fallback={<div className="loader">Загрузка…</div>}>
    <AdminPage key={user.id} />
  </Suspense>;
  if (user.role === 'expert') return <ExpertPage key={user.id} />;
  if (user.role === 'IECC_secretary') return <SecretaryPage />;
  if (user.role !== 'author') return <div className="requests-page"><DashboardPage />
    <p role="alert">У этой учётной записи нет доступа к кабинету автора.</p></div>;
  const active = owner === user.id ? page : 'requests';

  function openWizard(formId: number | null = null) {
    setOwner(user!.id);
    savedId.current = formId;
    setEditFormId(formId);
    setPage('wizard');
  }

  function backToList(id: number | null = null) {
    setOwner(user!.id);
    savedId.current = null;
    setDetail(id);
    setEditFormId(null);
    setPage('requests');
  }

  return (
    <>
      <DashboardPage items={[
        {label: 'Мои заявки', active: active !== 'certificate', action: () => backToList()},
        {label: 'Авторская справка', active: active === 'certificate', action: () => { backToList(); setPage('certificate'); }},
      ]} onLogout={() => backToList()} />
      {active === 'requests' && (
        <RequestsPage
          key={user.id}
          detail={owner === user.id ? detail : null}
          onSelect={backToList}
          onCreate={() => openWizard(null)}
          onEdit={(id) => openWizard(id)}
        />
      )}
      {active === 'wizard' && (
        <RequestWizardPage
          formId={editFormId ?? savedId.current}
          onSaved={id => { savedId.current = id; }}
          onDone={backToList}
          onCancel={() => backToList()}
        />
      )}
      {active === 'certificate' && (
        <AuthorCertificatePage onBack={() => backToList()} onEdit={openWizard} />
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
